import { randomUUID } from 'node:crypto'
import express, { type Request, type Response } from 'express'
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { getDatabasePool } from '../db/pool.js'

type FinancialType = 'unclassified' | 'expense' | 'income' | 'transfer' | 'refund' | 'mortgage_payment'
type AllocationType = 'category' | 'principal' | 'interest' | 'escrow' | 'fee' | 'unallocated'
type TxRow = RowDataPacket & {
  id: string; householdId: string; accountId: string; accountLabel: string; accountType: string
  date: string | Date; description: string; amountMinor: string | number; currency: string
  financialType: FinancialType; categoryId: string | null; categoryType: 'expense' | 'income' | 'transfer' | null
  version: number; reviewStatus: 'needs_review' | 'reviewed'
}
type AllocationInput = { type: AllocationType; categoryId: string | null; signedAmountMinor: number }

const router = express.Router()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const allocationTypes: AllocationType[] = ['category', 'principal', 'interest', 'escrow', 'fee', 'unallocated']

router.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store')
  response.set('Referrer-Policy', 'no-referrer')
  next()
})

function householdContext(request: Request, response: Response) {
  const value = request.householdContext
  if (!value) {
    response.status(404).json({ error: 'Household not found' })
    return null
  }
  return value
}

function originAllowed(request: Request): boolean {
  return request.get('origin') === (process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')
}

function asDate(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)
}

function dateDifferenceDays(left: string | Date, right: string | Date): number {
  const leftTime = Date.parse(`${asDate(left)}T00:00:00Z`)
  const rightTime = Date.parse(`${asDate(right)}T00:00:00Z`)
  return Math.abs(leftTime - rightTime) / 86_400_000
}

function isCardPaymentDescription(value: string): boolean {
  return /\b(?:payment|pymt|thank\s+you|autopay)\b/i.test(value)
}

function isSameSignPaymentPair(left: TxRow, right: TxRow): boolean {
  return isCardPaymentDescription(left.description)
    && isCardPaymentDescription(right.description)
}

async function loadPair(connection: PoolConnection, householdId: string, transactionIds: [string, string]) {
  const [rows] = await connection.execute<TxRow[]>(
    `SELECT t.id, t.household_id AS householdId, t.account_id AS accountId,
            a.label AS accountLabel, a.account_type AS accountType, t.transaction_date AS date, t.description,
            t.signed_amount_minor AS amountMinor, t.currency, t.financial_type AS financialType,
            t.category_id AS categoryId, c.category_type AS categoryType,
            t.version, t.review_status AS reviewStatus
     FROM household_transactions AS t
     INNER JOIN household_accounts AS a ON a.id = t.account_id AND a.household_id = t.household_id
     LEFT JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
     WHERE t.household_id = ? AND t.id IN (?, ?)
     FOR UPDATE`,
    [householdId, ...transactionIds],
  )
  return rows
}

async function hasAllocationOrRelationship(
  connection: Pool | PoolConnection,
  householdId: string,
  transactionId: string,
): Promise<boolean> {
  const [rows] = await connection.execute<(RowDataPacket & { blocked: number })[]>(
    `SELECT (
       EXISTS(SELECT 1 FROM household_transaction_allocations WHERE household_id = ? AND transaction_id = ?)
       OR EXISTS(SELECT 1 FROM household_transaction_transfers WHERE household_id = ? AND (outgoing_transaction_id = ? OR incoming_transaction_id = ?))
       OR EXISTS(SELECT 1 FROM household_transaction_refunds WHERE household_id = ? AND (refund_transaction_id = ? OR original_transaction_id = ?))
     ) AS blocked`,
    [householdId, transactionId, householdId, transactionId, transactionId, householdId, transactionId, transactionId],
  )
  return Boolean(rows[0]?.blocked)
}

router.post('/transactions/:transactionId/transfer-candidates', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const transactionId = request.params.transactionId
  if (!uuidPattern.test(transactionId)) return response.status(404).json({ error: 'Transaction not found' })
  try {
    const [sources] = await getDatabasePool().execute<TxRow[]>(
      `SELECT t.id, t.household_id AS householdId, t.account_id AS accountId,
              a.label AS accountLabel, a.account_type AS accountType, t.transaction_date AS date, t.description,
              t.signed_amount_minor AS amountMinor, t.currency, t.financial_type AS financialType,
              t.category_id AS categoryId, c.category_type AS categoryType,
              t.version, t.review_status AS reviewStatus
       FROM household_transactions AS t
       INNER JOIN household_accounts AS a ON a.id = t.account_id AND a.household_id = t.household_id
       LEFT JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
       WHERE t.id = ? AND t.household_id = ? LIMIT 1`,
      [transactionId, household.householdId],
    )
    const source = sources[0]
    if (!source) return response.status(404).json({ error: 'Transaction not found' })
    const sourceAmount = BigInt(source.amountMinor)
    if (sourceAmount === 0n || source.financialType !== 'transfer' || source.categoryType !== 'transfer'
      || await hasAllocationOrRelationship(getDatabasePool(), household.householdId, source.id)) {
      return response.json({ candidates: [], reason: 'Assign a Transfer category first, and make sure this transaction is not already linked or allocated.' })
    }
    const [rows] = await getDatabasePool().execute<TxRow[]>(
      `SELECT t.id, t.household_id AS householdId, t.account_id AS accountId,
              a.label AS accountLabel, a.account_type AS accountType, t.transaction_date AS date, t.description,
              t.signed_amount_minor AS amountMinor, t.currency, t.financial_type AS financialType,
              t.category_id AS categoryId, c.category_type AS categoryType,
              t.version, t.review_status AS reviewStatus
       FROM household_transactions AS t
       INNER JOIN household_accounts AS a ON a.id = t.account_id AND a.household_id = t.household_id
       LEFT JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
       WHERE t.household_id = ? AND t.account_id <> ? AND t.currency = ?
         AND ABS(t.signed_amount_minor) = ABS(?)
         AND t.transaction_date BETWEEN DATE_SUB(?, INTERVAL 5 DAY) AND DATE_ADD(?, INTERVAL 5 DAY)
         AND t.financial_type = 'transfer' AND c.category_type = 'transfer'
         AND NOT EXISTS (SELECT 1 FROM household_transaction_allocations al WHERE al.household_id = t.household_id AND al.transaction_id = t.id)
         AND NOT EXISTS (SELECT 1 FROM household_transaction_transfers tr WHERE tr.household_id = t.household_id AND (tr.outgoing_transaction_id = t.id OR tr.incoming_transaction_id = t.id))
         AND NOT EXISTS (SELECT 1 FROM household_transaction_refunds rf WHERE rf.household_id = t.household_id AND (rf.refund_transaction_id = t.id OR rf.original_transaction_id = t.id))
         AND NOT EXISTS (
           SELECT 1 FROM household_transfer_dismissals d
           WHERE d.household_id = t.household_id
             AND d.transaction_id_low = LEAST(t.id, ?) AND d.transaction_id_high = GREATEST(t.id, ?)
         )
       ORDER BY ABS(DATEDIFF(t.transaction_date, ?)), t.id
       LIMIT 50`,
      [household.householdId, source.accountId, source.currency, sourceAmount.toString(), asDate(source.date), asDate(source.date), source.id, source.id, asDate(source.date)],
    )
    return response.json({
      source: { id: source.id, accountId: source.accountId, accountLabel: source.accountLabel, date: asDate(source.date), description: source.description, amountMinor: Number(sourceAmount), currency: source.currency },
      candidates: rows.filter((row) => {
        const candidateAmount = BigInt(row.amountMinor)
        return candidateAmount !== 0n && (candidateAmount === -sourceAmount || candidateAmount === sourceAmount)
      }).map((row) => ({ ...row, date: asDate(row.date), amountMinor: Number(row.amountMinor), version: Number(row.version) })),
    })
  } catch {
    return response.status(503).json({ error: 'Transfer candidates could not be loaded' })
  }
})

router.post('/transactions/transfers/dismiss', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const firstId = request.body?.firstTransactionId
  const secondId = request.body?.secondTransactionId
  if (typeof firstId !== 'string' || typeof secondId !== 'string' || !uuidPattern.test(firstId)
    || !uuidPattern.test(secondId) || firstId === secondId) {
    return response.status(400).json({ error: 'Choose two valid, different transactions' })
  }
  const [low, high] = [firstId, secondId].sort()
  try {
    const [rows] = await getDatabasePool().execute<RowDataPacket[]>(
      `SELECT id FROM household_transactions WHERE household_id = ? AND id IN (?, ?)`,
      [household.householdId, firstId, secondId],
    )
    if (rows.length !== 2) return response.status(404).json({ error: 'Transaction not found' })
    await getDatabasePool().execute(
      `INSERT INTO household_transfer_dismissals
         (id, household_id, transaction_id_low, transaction_id_high, dismissed_by_user_id)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE dismissed_by_user_id = VALUES(dismissed_by_user_id)`,
      [randomUUID(), household.householdId, low, high, household.userId],
    )
    await getDatabasePool().execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'transaction.transfer_match_dismissed', 'transaction', ?, JSON_OBJECT('otherTransactionId', ?))`,
      [household.householdId, household.userId, firstId, secondId],
    )
    return response.status(204).end()
  } catch {
    return response.status(503).json({ error: 'Transfer suggestion could not be dismissed' })
  }
})

router.post('/transactions/transfers', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const firstId = request.body?.firstTransactionId
  const secondId = request.body?.secondTransactionId
  if (typeof firstId !== 'string' || typeof secondId !== 'string' || !uuidPattern.test(firstId)
    || !uuidPattern.test(secondId) || firstId === secondId) {
    return response.status(400).json({ error: 'Choose two valid, different transactions' })
  }
  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const ids = [firstId, secondId].sort() as [string, string]
    const rows = await loadPair(connection, household.householdId, ids)
    if (rows.length !== 2) {
      await connection.rollback()
      return response.status(404).json({ error: 'Transaction not found' })
    }
    const byId = new Map(rows.map((row) => [row.id, row]))
    const first = byId.get(firstId)!
    const second = byId.get(secondId)!
    const firstAmount = BigInt(first.amountMinor)
    const secondAmount = BigInt(second.amountMinor)
    const sameSignPayment = firstAmount === secondAmount
    const amountsMatch = firstAmount === -secondAmount || sameSignPayment
    if (first.accountId === second.accountId || first.currency !== second.currency || firstAmount === 0n
      || !amountsMatch
      || dateDifferenceDays(first.date, second.date) > 5) {
      await connection.rollback()
      return response.status(400).json({ error: 'Transfer pair needs different accounts, the same currency and amount, and dates within five days' })
    }
    if ([first, second].some((row) => row.financialType !== 'transfer' || row.categoryType !== 'transfer')) {
      await connection.rollback()
      return response.status(409).json({ error: 'One transaction is already part of a financial classification' })
    }
    for (const row of [first, second]) {
      if (await hasAllocationOrRelationship(connection, household.householdId, row.id)) {
        await connection.rollback()
        return response.status(409).json({ error: 'One transaction is already allocated or linked' })
      }
    }
    const outgoing = sameSignPayment
      ? first.accountType === 'credit_card' ? second : first
      : firstAmount < 0n ? first : second
    const incoming = sameSignPayment
      ? first.accountType === 'credit_card' ? first : second
      : firstAmount > 0n ? first : second
    const transferId = randomUUID()
    const amountMinor = (firstAmount < 0n ? -firstAmount : firstAmount).toString()
    await connection.execute(
      `INSERT INTO household_transaction_transfers
         (id, household_id, outgoing_transaction_id, incoming_transaction_id, amount_minor, linked_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [transferId, household.householdId, outgoing.id, incoming.id, amountMinor, household.userId],
    )
    for (const row of [outgoing, incoming]) {
      const [updated] = await connection.execute<ResultSetHeader>(
        `UPDATE household_transactions
         SET financial_type = 'transfer', review_status = 'reviewed',
             version = version + 1, updated_by_user_id = ?
         WHERE id = ? AND household_id = ? AND version = ?`,
        [household.userId, row.id, household.householdId, row.version],
      )
      if (updated.affectedRows !== 1) throw new Error('A transfer transaction changed while it was being linked')
    }
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'transaction.transfer_linked', 'transfer', ?, JSON_OBJECT('outgoingTransactionId', ?, 'incomingTransactionId', ?, 'amountMinor', ?))`,
      [household.householdId, household.userId, transferId, outgoing.id, incoming.id, amountMinor],
    )
    await connection.commit()
    return response.status(201).json({ transfer: { id: transferId, outgoingTransactionId: outgoing.id, incomingTransactionId: incoming.id, amountMinor: Number(amountMinor), currency: first.currency } })
  } catch (error) {
    await connection.rollback()
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      return response.status(409).json({ error: 'One of these transactions is already linked to another transfer' })
    }
    return response.status(503).json({ error: 'Transfer pair could not be saved' })
  } finally {
    connection.release()
  }
})

router.delete('/transactions/:transactionId/transfer', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const transactionId = request.params.transactionId
  if (!uuidPattern.test(transactionId)) return response.status(404).json({ error: 'Transfer not found' })
  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [links] = await connection.execute<(RowDataPacket & { id: string; outgoingId: string; incomingId: string })[]>(
      `SELECT id, outgoing_transaction_id AS outgoingId, incoming_transaction_id AS incomingId
       FROM household_transaction_transfers
       WHERE household_id = ? AND (outgoing_transaction_id = ? OR incoming_transaction_id = ?) LIMIT 1 FOR UPDATE`,
      [household.householdId, transactionId, transactionId],
    )
    const link = links[0]
    if (!link) { await connection.rollback(); return response.status(404).json({ error: 'Transfer not found' }) }
    await connection.execute(`DELETE FROM household_transaction_transfers WHERE id = ? AND household_id = ?`, [link.id, household.householdId])
    for (const id of [link.outgoingId, link.incomingId]) {
      await connection.execute(
        `UPDATE household_transactions AS t
         LEFT JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
         SET t.financial_type = CASE WHEN c.category_type = 'transfer' THEN 'transfer' ELSE 'unclassified' END,
             t.review_status = 'needs_review', t.version = t.version + 1, t.updated_by_user_id = ?
         WHERE t.id = ? AND t.household_id = ? AND t.financial_type = 'transfer'`,
        [household.userId, id, household.householdId],
      )
    }
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'transaction.transfer_unlinked', 'transfer', ?, JSON_OBJECT('outgoingTransactionId', ?, 'incomingTransactionId', ?))`,
      [household.householdId, household.userId, link.id, link.outgoingId, link.incomingId],
    )
    await connection.commit()
    return response.status(204).end()
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Transfer could not be unlinked' })
  } finally { connection.release() }
})

router.post('/transactions/:transactionId/refund-candidates', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const transactionId = request.params.transactionId
  if (!uuidPattern.test(transactionId)) return response.status(404).json({ error: 'Transaction not found' })
  try {
    const [refundRows] = await getDatabasePool().execute<TxRow[]>(
      `SELECT t.id, t.household_id AS householdId, t.account_id AS accountId,
              a.label AS accountLabel, a.account_type AS accountType, t.transaction_date AS date, t.description,
              t.signed_amount_minor AS amountMinor, t.currency, t.financial_type AS financialType,
              t.category_id AS categoryId, c.category_type AS categoryType,
              t.version, t.review_status AS reviewStatus
       FROM household_transactions AS t
       INNER JOIN household_accounts AS a ON a.id = t.account_id AND a.household_id = t.household_id
       LEFT JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
       WHERE t.id = ? AND t.household_id = ? LIMIT 1`,
      [transactionId, household.householdId],
    )
    const refund = refundRows[0]
    if (!refund) return response.status(404).json({ error: 'Transaction not found' })
    const refundAmount = BigInt(refund.amountMinor)
    if (refundAmount === 0n || ['transfer', 'refund', 'mortgage_payment'].includes(refund.financialType)
      || await hasAllocationOrRelationship(getDatabasePool(), household.householdId, refund.id)) {
      return response.json({ candidates: [], reason: 'This transaction is already classified or allocated.' })
    }
    const [rows] = await getDatabasePool().execute<TxRow[]>(
      `SELECT t.id, t.household_id AS householdId, t.account_id AS accountId,
              a.label AS accountLabel, a.account_type AS accountType, t.transaction_date AS date, t.description,
              t.signed_amount_minor AS amountMinor, t.currency, t.financial_type AS financialType,
              t.category_id AS categoryId, c.category_type AS categoryType,
              t.version, t.review_status AS reviewStatus
       FROM household_transactions AS t
       INNER JOIN household_accounts AS a ON a.id = t.account_id AND a.household_id = t.household_id
       LEFT JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
       WHERE t.household_id = ? AND t.id <> ? AND t.currency = ?
         AND t.financial_type = 'expense' AND SIGN(t.signed_amount_minor) <> SIGN(?)
         AND ABS(t.signed_amount_minor) >= ABS(?)
         AND t.transaction_date <= ? AND t.transaction_date >= DATE_SUB(?, INTERVAL 365 DAY)
         AND NOT EXISTS (SELECT 1 FROM household_transaction_transfers tr WHERE tr.household_id = t.household_id AND (tr.outgoing_transaction_id = t.id OR tr.incoming_transaction_id = t.id))
       ORDER BY ABS(DATEDIFF(t.transaction_date, ?)), t.id
       LIMIT 100`,
      [household.householdId, refund.id, refund.currency, String(refundAmount), String(refundAmount), asDate(refund.date), asDate(refund.date), asDate(refund.date)],
    )
    const candidates = []
    for (const original of rows) {
      const [directCategories] = await getDatabasePool().execute<(RowDataPacket & { categoryId: string; categoryName: string; amountMinor: number | string })[]>(
        `SELECT t.category_id AS categoryId, c.name AS categoryName,
                ABS(t.signed_amount_minor) AS amountMinor
         FROM household_transactions AS t
         INNER JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
         WHERE t.id = ? AND t.household_id = ? AND c.category_type = 'expense'
         UNION ALL
         SELECT al.category_id AS categoryId, c.name AS categoryName,
                ABS(al.signed_amount_minor) AS amountMinor
         FROM household_transaction_allocations AS al
         INNER JOIN household_categories AS c ON c.id = al.category_id AND c.household_id = al.household_id
         WHERE al.transaction_id = ? AND al.household_id = ? AND al.allocation_type = 'category' AND c.category_type = 'expense'`,
        [original.id, household.householdId, original.id, household.householdId],
      )
      const eligibleCategories = []
      for (const category of directCategories) {
        const [usedRows] = await getDatabasePool().execute<(RowDataPacket & { amountMinor: number | string })[]>(
          `SELECT COALESCE(SUM(amount_minor), 0) AS amountMinor
           FROM household_transaction_refunds
           WHERE household_id = ? AND original_transaction_id = ? AND category_id = ?`,
          [household.householdId, original.id, category.categoryId],
        )
        const remainingMinor = BigInt(category.amountMinor) - BigInt(usedRows[0]?.amountMinor ?? 0)
        if (remainingMinor >= (refundAmount < 0n ? -refundAmount : refundAmount)) {
          eligibleCategories.push({ id: category.categoryId, name: category.categoryName, remainingMinor: Number(remainingMinor) })
        }
      }
      if (eligibleCategories.length) candidates.push({
        id: original.id, accountId: original.accountId, accountLabel: original.accountLabel,
        date: asDate(original.date), description: original.description,
        amountMinor: Number(original.amountMinor), currency: original.currency,
        version: Number(original.version), categories: eligibleCategories,
      })
    }
    return response.json({ refund: { id: refund.id, description: refund.description, date: asDate(refund.date), amountMinor: Number(refundAmount), currency: refund.currency }, candidates })
  } catch {
    return response.status(503).json({ error: 'Refund candidates could not be loaded' })
  }
})

router.post('/transactions/refunds', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const refundId = request.body?.refundTransactionId
  const originalId = request.body?.originalTransactionId
  const categoryId = request.body?.categoryId
  if (typeof refundId !== 'string' || typeof originalId !== 'string' || !uuidPattern.test(refundId)
    || !uuidPattern.test(originalId) || refundId === originalId
    || (categoryId !== null && categoryId !== undefined && (typeof categoryId !== 'string' || !uuidPattern.test(categoryId)))) {
    return response.status(400).json({ error: 'Choose a valid refund, original purchase, and category' })
  }
  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const pair = await loadPair(connection, household.householdId, [refundId, originalId])
    if (pair.length !== 2) {
      await connection.rollback()
      return response.status(404).json({ error: 'Transaction not found' })
    }
    const rowsById = new Map(pair.map((row) => [row.id, row]))
    const refund = rowsById.get(refundId)!
    const original = rowsById.get(originalId)!
    const refundAmount = BigInt(refund.amountMinor)
    const originalAmount = BigInt(original.amountMinor)
    if (refund.financialType === 'transfer' || refund.financialType === 'refund' || refund.financialType === 'mortgage_payment'
      || original.financialType !== 'expense' || !refundAmount || !originalAmount
      || refund.currency !== original.currency || refundAmount * originalAmount >= 0n
      || dateDifferenceDays(refund.date, original.date) > 365 || Date.parse(`${asDate(refund.date)}T00:00:00Z`) < Date.parse(`${asDate(original.date)}T00:00:00Z`)) {
      await connection.rollback()
      return response.status(400).json({ error: 'A refund must be opposite-signed, same-currency, later than the original expense, and within one year' })
    }
    if (await hasAllocationOrRelationship(connection, household.householdId, refund.id)) {
      await connection.rollback()
      return response.status(409).json({ error: 'This refund transaction is already allocated or linked' })
    }
    const refundCategoryId = typeof categoryId === 'string' ? categoryId : null
    if (!refundCategoryId) {
      await connection.rollback()
      return response.status(400).json({ error: 'Choose the original expense category to apply the refund against' })
    }
    const [originalCategories] = await connection.execute<(RowDataPacket & { categoryId: string; amountMinor: number | string })[]>(
      `SELECT t.category_id AS categoryId, ABS(t.signed_amount_minor) AS amountMinor
       FROM household_transactions t WHERE t.id = ? AND t.household_id = ? AND t.category_id = ?
       UNION ALL
       SELECT al.category_id AS categoryId, ABS(al.signed_amount_minor) AS amountMinor
       FROM household_transaction_allocations al
       WHERE al.transaction_id = ? AND al.household_id = ? AND al.category_id = ? AND al.allocation_type = 'category'`,
      [original.id, household.householdId, refundCategoryId, original.id, household.householdId, refundCategoryId],
    )
    if (!originalCategories.length) {
      await connection.rollback()
      return response.status(400).json({ error: 'Choose a category used by the original expense' })
    }
    const originalCategoryAmount = originalCategories.reduce((sum, item) => sum + BigInt(item.amountMinor), 0n)
    const [usedRows] = await connection.execute<(RowDataPacket & { amountMinor: number | string })[]>(
      `SELECT COALESCE(SUM(amount_minor), 0) AS amountMinor FROM household_transaction_refunds
       WHERE household_id = ? AND original_transaction_id = ? AND category_id = ?`,
      [household.householdId, original.id, refundCategoryId],
    )
    const absoluteRefund = refundAmount < 0n ? -refundAmount : refundAmount
    if (BigInt(usedRows[0]?.amountMinor ?? 0) + absoluteRefund > originalCategoryAmount) {
      await connection.rollback()
      return response.status(400).json({ error: 'Linked refunds cannot exceed the original amount allocated to this category' })
    }
    const refundLinkId = randomUUID()
    await connection.execute(
      `INSERT INTO household_transaction_refunds
         (id, household_id, refund_transaction_id, original_transaction_id, category_id, amount_minor, linked_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [refundLinkId, household.householdId, refund.id, original.id, refundCategoryId, absoluteRefund.toString(), household.userId],
    )
    await connection.execute(
      `INSERT INTO household_transaction_allocations
         (id, household_id, transaction_id, allocation_type, category_id, signed_amount_minor, created_by_user_id)
       VALUES (?, ?, ?, 'category', ?, ?, ?)`,
      [randomUUID(), household.householdId, refund.id, refundCategoryId, refundAmount.toString(), household.userId],
    )
    const [refundUpdate] = await connection.execute<ResultSetHeader>(
      `UPDATE household_transactions SET financial_type = 'refund', category_id = NULL,
         review_status = 'reviewed', version = version + 1, updated_by_user_id = ?
       WHERE id = ? AND household_id = ? AND version = ?`,
      [household.userId, refund.id, household.householdId, refund.version],
    )
    const [originalUpdate] = await connection.execute<ResultSetHeader>(
      `UPDATE household_transactions SET version = version + 1, updated_by_user_id = ?
       WHERE id = ? AND household_id = ? AND version = ?`,
      [household.userId, original.id, household.householdId, original.version],
    )
    if (refundUpdate.affectedRows !== 1 || originalUpdate.affectedRows !== 1) throw new Error('A linked refund transaction changed before the link was committed')
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'transaction.refund_linked', 'refund', ?, JSON_OBJECT('originalTransactionId', ?, 'categoryId', ?, 'amountMinor', ?))`,
      [household.householdId, household.userId, refundLinkId, original.id, refundCategoryId, absoluteRefund.toString()],
    )
    await connection.commit()
    return response.status(201).json({ refund: { id: refundLinkId, refundTransactionId: refund.id, originalTransactionId: original.id, categoryId: refundCategoryId, amountMinor: Number(absoluteRefund) } })
  } catch (error) {
    await connection.rollback()
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      return response.status(409).json({ error: 'This refund transaction is already linked' })
    }
    return response.status(503).json({ error: 'Refund link could not be saved' })
  } finally {
    connection.release()
  }
})

router.get('/transactions/:transactionId/allocations', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!uuidPattern.test(request.params.transactionId)) return response.status(404).json({ error: 'Transaction not found' })
  try {
    const [transactions] = await getDatabasePool().execute<(RowDataPacket & { amountMinor: number | string; financialType: FinancialType; version: number })[]>(
      `SELECT signed_amount_minor AS amountMinor, financial_type AS financialType, version
       FROM household_transactions WHERE id = ? AND household_id = ? LIMIT 1`,
      [request.params.transactionId, household.householdId],
    )
    const transaction = transactions[0]
    if (!transaction) return response.status(404).json({ error: 'Transaction not found' })
    const [allocations] = await getDatabasePool().execute<(RowDataPacket & { id: string; type: AllocationType; categoryId: string | null; categoryName: string | null; signedAmountMinor: number | string })[]>(
      `SELECT al.id, al.allocation_type AS type, al.category_id AS categoryId,
              c.name AS categoryName, al.signed_amount_minor AS signedAmountMinor
       FROM household_transaction_allocations al
       LEFT JOIN household_categories c ON c.id = al.category_id AND c.household_id = al.household_id
       WHERE al.household_id = ? AND al.transaction_id = ? ORDER BY al.created_at, al.id`,
      [household.householdId, request.params.transactionId],
    )
    return response.json({ amountMinor: Number(transaction.amountMinor), financialType: transaction.financialType, version: Number(transaction.version), allocations: allocations.map((allocation) => ({ ...allocation, signedAmountMinor: Number(allocation.signedAmountMinor) })) })
  } catch {
    return response.status(503).json({ error: 'Transaction allocations could not be loaded' })
  }
})

router.put('/transactions/:transactionId/allocations', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const transactionId = request.params.transactionId
  const expectedVersion = request.body?.version
  const financialType = request.body?.financialType
  const rawAllocations = request.body?.allocations
  if (!uuidPattern.test(transactionId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1
    || !['expense', 'income', 'mortgage_payment'].includes(financialType)
    || !Array.isArray(rawAllocations) || rawAllocations.length < (financialType === 'mortgage_payment' ? 1 : 2) || rawAllocations.length > 20) {
    return response.status(400).json({ error: 'Provide a transaction version, classification, and valid allocation lines' })
  }
  const allocations: AllocationInput[] = []
  let sum = 0n
  for (const raw of rawAllocations) {
    const type = raw?.type
    const categoryId = raw?.categoryId === undefined || raw?.categoryId === null || raw?.categoryId === '' ? null : raw.categoryId
    const signedAmountMinor = raw?.signedAmountMinor
    if (!allocationTypes.includes(type) || !Number.isSafeInteger(signedAmountMinor) || signedAmountMinor === 0
      || (type === 'category' && (typeof categoryId !== 'string' || !uuidPattern.test(categoryId)))
      || (type !== 'category' && categoryId !== null)
      || (financialType !== 'mortgage_payment' && type !== 'category')
      || (financialType === 'mortgage_payment' && type === 'category')) {
      return response.status(400).json({ error: 'Allocation lines must use valid component types and signed integer amounts' })
    }
    allocations.push({ type, categoryId, signedAmountMinor })
    sum += BigInt(signedAmountMinor)
  }
  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [transactions] = await connection.execute<(RowDataPacket & { amountMinor: string | number; financialType: FinancialType; categoryId: string | null; version: number })[]>(
      `SELECT signed_amount_minor AS amountMinor, financial_type AS financialType, category_id AS categoryId, version
       FROM household_transactions WHERE id = ? AND household_id = ? LIMIT 1 FOR UPDATE`,
      [transactionId, household.householdId],
    )
    const transaction = transactions[0]
    if (!transaction) {
      await connection.rollback()
      return response.status(404).json({ error: 'Transaction not found' })
    }
    if (Number(transaction.version) !== expectedVersion) {
      await connection.rollback()
      return response.status(409).json({ error: 'This transaction changed since you opened it. Reload before saving allocations.', code: 'version_conflict' })
    }
    if (['transfer', 'refund', 'mortgage_payment'].includes(transaction.financialType) && financialType !== 'mortgage_payment') {
      await connection.rollback()
      return response.status(409).json({ error: 'This transaction is already classified or linked and cannot be split this way' })
    }
    if (await hasAllocationOrRelationship(connection, household.householdId, transactionId)) {
      const [existingRefunds] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM household_transaction_refunds WHERE household_id = ? AND refund_transaction_id = ?`,
        [household.householdId, transactionId],
      )
      const [existingTransfers] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM household_transaction_transfers WHERE household_id = ? AND (outgoing_transaction_id = ? OR incoming_transaction_id = ?)`,
        [household.householdId, transactionId, transactionId],
      )
      const [refundAsOriginal] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM household_transaction_refunds WHERE household_id = ? AND original_transaction_id = ? LIMIT 1`,
        [household.householdId, transactionId],
      )
      if (existingRefunds.length || existingTransfers.length || refundAsOriginal.length) {
        await connection.rollback()
        return response.status(409).json({ error: 'Unlink a transfer or refund before editing allocations' })
      }
    }
    if (sum !== BigInt(transaction.amountMinor)) {
      await connection.rollback()
      return response.status(400).json({ error: 'Allocation amounts must add exactly to the transaction amount in minor units' })
    }
    const categoryIds = [...new Set(allocations.map((allocation) => allocation.categoryId).filter((id): id is string => Boolean(id)))]
    if (categoryIds.length) {
      const [categories] = await connection.execute<(RowDataPacket & { id: string; categoryType: string })[]>(
        `SELECT id, category_type AS categoryType FROM household_categories
         WHERE household_id = ? AND archived_at IS NULL AND id IN (${categoryIds.map(() => '?').join(',')})`,
        [household.householdId, ...categoryIds],
      )
      const expectedCategoryType = financialType === 'income' ? 'income' : 'expense'
      if (categories.length !== categoryIds.length || categories.some((category) => category.categoryType !== expectedCategoryType)) {
        await connection.rollback()
        return response.status(400).json({ error: `Choose active ${expectedCategoryType} categories from this household` })
      }
    }
    const [previous] = await connection.execute<(RowDataPacket & { type: AllocationType; categoryId: string | null; signedAmountMinor: number | string })[]>(
      `SELECT allocation_type AS type, category_id AS categoryId, signed_amount_minor AS signedAmountMinor
       FROM household_transaction_allocations WHERE household_id = ? AND transaction_id = ?`,
      [household.householdId, transactionId],
    )
    await connection.execute(`DELETE FROM household_transaction_allocations WHERE household_id = ? AND transaction_id = ?`, [household.householdId, transactionId])
    for (const allocation of allocations) {
      await connection.execute(
        `INSERT INTO household_transaction_allocations
           (id, household_id, transaction_id, allocation_type, category_id, signed_amount_minor, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [randomUUID(), household.householdId, transactionId, allocation.type, allocation.categoryId, allocation.signedAmountMinor, household.userId],
      )
    }
    const [updated] = await connection.execute<ResultSetHeader>(
      `UPDATE household_transactions SET category_id = NULL, financial_type = ?,
         version = version + 1, updated_by_user_id = ?
       WHERE id = ? AND household_id = ? AND version = ?`,
      [financialType, household.userId, transactionId, household.householdId, expectedVersion],
    )
    if (updated.affectedRows !== 1) throw new Error('Transaction changed while allocations were being saved')
    const auditAllocations = allocations.map(({ type, categoryId, signedAmountMinor }) => ({ type, categoryId, signedAmountMinor }))
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'transaction.allocations_replaced', 'transaction', ?, ?)`,
      [household.householdId, household.userId, transactionId, JSON.stringify({ before: previous.map((item) => ({ type: item.type, categoryId: item.categoryId, signedAmountMinor: Number(item.signedAmountMinor) })), after: auditAllocations })],
    )
    await connection.commit()
    return response.json({ financialType, allocations: auditAllocations, version: expectedVersion + 1 })
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Transaction allocations could not be saved. No partial changes were kept.' })
  } finally {
    connection.release()
  }
})

export const householdFinancialRouter = router
