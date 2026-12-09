import { randomUUID } from 'node:crypto'
import express, { type Request, type Response } from 'express'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { getDatabasePool } from '../db/pool.js'

type CategoryType = 'expense' | 'income' | 'transfer'
type ReviewStatus = 'needs_review' | 'reviewed'
type FinancialType = 'unclassified' | 'expense' | 'income' | 'transfer' | 'refund' | 'mortgage_payment'
type CategoryRow = RowDataPacket & {
  id: string
  name: string
  categoryType: CategoryType
  archivedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

type TransactionRow = RowDataPacket & {
  id: string
  accountId: string
  accountLabel: string
  importBatchId: string
  transactionDate: string | Date
  description: string
  signedAmountMinor: number | string
  currency: string
  categoryId: string | null
  categoryName: string | null
  categoryType: CategoryType | null
  financialType: FinancialType
  allocationCount: number
  transferLinked: number | boolean
  reviewStatus: ReviewStatus
  reviewNote: string | null
  version: number
  updatedByUserId: string | null
  updatedByName: string | null
  updatedAt: Date
}
type CategorizedExample = RowDataPacket & { description: string; categoryId: string; categoryName: string }
type NormalizedCategorizedExample = CategorizedExample & { normalized: string[] }
type CategorySuggestion = { categoryId: string; categoryName: string; score: number; matchedTransactions: number; matchKind: 'exact' | 'similar' }

const router = express.Router()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const categoryTypes: CategoryType[] = ['expense', 'income', 'transfer']
const reviewStatuses: ReviewStatus[] = ['needs_review', 'reviewed']

router.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store')
  response.set('Referrer-Policy', 'no-referrer')
  next()
})

function context(request: Request, response: Response) {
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

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
}

function parseAmountFilter(value: unknown): number | null | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!match) return null
  const minor = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0') || '0')
  const amount = Number(match[1] ? -minor : minor)
  return Number.isSafeInteger(amount) ? amount : null
}

const genericDescriptionWords = new Set([
  'online', 'payment', 'purchase', 'debit', 'credit', 'card', 'pos', 'ach', 'transaction',
  'authorized', 'pending', 'check', 'web', 'mobile', 'transfer', 'withdrawal', 'deposit',
  'visa', 'mastercard', 'autopay', 'bill', 'pay', 'recurring', 'preauthorized',
])

function normalizedMerchantDescription(value: string): string[] {
  return [...new Set(value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b\d+\b/g, ' ')
    .replace(/[^a-z]+/g, ' ')
    .trim().split(/\s+/)
    .filter((word) => word.length >= 3 && !genericDescriptionWords.has(word)))].sort()
}

function descriptionSimilarity(left: string[], right: string[]): number {
  if (!left.length || !right.length) return 0
  const rightSet = new Set(right)
  const sharedWords = left.filter((word) => rightSet.has(word))
  if (!sharedWords.length) return 0
  if (left.join(' ') === right.join(' ')) return 1
  if (sharedWords.length === 1 && sharedWords[0].length < 6) return 0.65
  const intersection = sharedWords.length
  const containment = intersection / Math.min(left.length, right.length)
  const jaccard = intersection / new Set([...left, ...right]).size
  return containment * 0.8 + jaccard * 0.2
}

function suggestCategory(description: string, examples: NormalizedCategorizedExample[]): CategorySuggestion | null {
  const normalized = normalizedMerchantDescription(description)
  if (!normalized.length) return null
  const byCategory = new Map<string, { categoryName: string; score: number; exactCount: number; matchedTransactions: number }>()
  for (const example of examples) {
    const score = descriptionSimilarity(normalized, example.normalized)
    if (score === 0) continue
    const current = byCategory.get(example.categoryId) ?? {
      categoryName: example.categoryName,
      score: 0,
      exactCount: 0,
      matchedTransactions: 0,
    }
    current.score = Math.max(current.score, score)
    if (score >= 0.82) {
      current.exactCount += score === 1 ? 1 : 0
      current.matchedTransactions += 1
    }
    byCategory.set(example.categoryId, current)
  }
  const ranked = [...byCategory.entries()].sort((left, right) => right[1].score - left[1].score)
  const winner = ranked[0]
  const runnerUp = ranked[1]
  if (!winner || winner[1].score < 0.82 || (runnerUp && winner[1].score - runnerUp[1].score < 0.12)) return null
  return {
    categoryId: winner[0],
    categoryName: winner[1].categoryName,
    score: Number(winner[1].score.toFixed(2)),
    matchedTransactions: winner[1].matchedTransactions,
    matchKind: winner[1].exactCount ? 'exact' : 'similar',
  }
}

function normalizeExamples(examples: CategorizedExample[]): NormalizedCategorizedExample[] {
  return examples.map((example) => ({
    ...example,
    normalized: normalizedMerchantDescription(example.description),
  })).filter((example) => example.normalized.length > 0)
}

function transactionPayload(row: TransactionRow) {
  const date = typeof row.transactionDate === 'string'
    ? row.transactionDate.slice(0, 10)
    : row.transactionDate.toISOString().slice(0, 10)
  return {
    id: row.id,
    accountId: row.accountId,
    accountLabel: row.accountLabel,
    importBatchId: row.importBatchId,
    date,
    description: row.description,
    amountMinor: Number(row.signedAmountMinor),
    currency: row.currency,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    categoryType: row.categoryType,
    financialType: row.financialType,
    allocationCount: Number(row.allocationCount),
    transferLinked: Boolean(row.transferLinked),
    status: row.reviewStatus,
    reviewNote: row.reviewNote,
    version: Number(row.version),
    updatedByUserId: row.updatedByUserId,
    updatedByName: row.updatedByName,
    updatedAt: row.updatedAt,
  }
}

router.get('/categories', async (request, response) => {
  const household = context(request, response)
  if (!household) return
  const includeArchived = request.query.includeArchived === 'true'
  try {
    const [rows] = await getDatabasePool().execute<CategoryRow[]>(
      `SELECT id, name, category_type AS categoryType, archived_at AS archivedAt,
              created_at AS createdAt, updated_at AS updatedAt
       FROM household_categories
       WHERE household_id = ? ${includeArchived ? '' : 'AND archived_at IS NULL'}
       ORDER BY category_type, archived_at IS NOT NULL, name`,
      [household.householdId],
    )
    return response.json({ categories: rows })
  } catch {
    return response.status(503).json({ error: 'Categories could not be loaded' })
  }
})

router.post('/categories', async (request, response) => {
  const household = context(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const name = typeof request.body?.name === 'string' ? request.body.name.trim() : ''
  const categoryType = request.body?.categoryType
  if (!name || name.length > 80 || !categoryTypes.includes(categoryType)) {
    return response.status(400).json({ error: 'Provide a category name and choose expense, income, or transfer' })
  }
  const id = randomUUID()
  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    await connection.execute(
      `INSERT INTO household_categories (id, household_id, name, category_type, created_by_user_id)
       VALUES (?, ?, ?, ?, ?)`,
      [id, household.householdId, name, categoryType, household.userId],
    )
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'category.created', 'category', ?, JSON_OBJECT('name', ?, 'categoryType', ?))`,
      [household.householdId, household.userId, id, name, categoryType],
    )
    await connection.commit()
    return response.status(201).json({ category: { id, name, categoryType, archivedAt: null } })
  } catch (error) {
    await connection.rollback()
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      return response.status(409).json({ error: 'A category with this name and type already exists' })
    }
    return response.status(503).json({ error: 'Category could not be created' })
  } finally {
    connection.release()
  }
})

router.patch('/categories/:categoryId', async (request, response) => {
  const household = context(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const categoryId = request.params.categoryId
  const archived = request.body?.archived
  if (!uuidPattern.test(categoryId) || typeof archived !== 'boolean') {
    return response.status(400).json({ error: 'Provide a valid category and archive choice' })
  }
  const pool = getDatabasePool()
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    const [rows] = await connection.execute<CategoryRow[]>(
      `SELECT id, name, category_type AS categoryType, archived_at AS archivedAt,
              created_at AS createdAt, updated_at AS updatedAt
       FROM household_categories WHERE id = ? AND household_id = ? FOR UPDATE`,
      [categoryId, household.householdId],
    )
    const category = rows[0]
    if (!category) {
      await connection.rollback()
      return response.status(404).json({ error: 'Category not found' })
    }
    const archivedAt = archived ? category.archivedAt ?? new Date() : null
    await connection.execute(
      `UPDATE household_categories SET archived_at = ? WHERE id = ? AND household_id = ?`,
      [archivedAt, categoryId, household.householdId],
    )
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, ?, 'category', ?, JSON_OBJECT('name', ?, 'archived', ?))`,
      [household.householdId, household.userId, archived ? 'category.archived' : 'category.restored', categoryId, category.name, archived],
    )
    await connection.commit()
    return response.json({ category: { id: category.id, name: category.name, categoryType: category.categoryType, archivedAt } })
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Category could not be updated' })
  } finally {
    connection.release()
  }
})

router.post('/transactions/category-suggestions', async (request, response) => {
  const household = context(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const descriptions = request.body?.descriptions
  if (!Array.isArray(descriptions) || descriptions.length > 1000
    || descriptions.some((value: unknown) => typeof value !== 'string' || value.length > 500)) {
    return response.status(400).json({ error: 'Provide up to 1,000 transaction descriptions' })
  }
  try {
    const [examples] = await getDatabasePool().execute<CategorizedExample[]>(
      `SELECT t.description, c.id AS categoryId, c.name AS categoryName
       FROM household_transactions AS t
       INNER JOIN household_categories AS c
         ON c.id = t.category_id AND c.household_id = t.household_id
       WHERE t.household_id = ? AND c.archived_at IS NULL
         AND c.category_type IN ('expense', 'income')
       ORDER BY t.updated_at DESC, t.created_at DESC
       LIMIT 5000`,
      [household.householdId],
    )
    const normalizedExamples = normalizeExamples(examples)
    const suggestions = descriptions.map((description: string) => suggestCategory(description, normalizedExamples))
    return response.json({ suggestions })
  } catch {
    return response.status(503).json({ error: 'Category suggestions could not be calculated' })
  }
})

router.post('/transactions/:transactionId/similar-uncategorized', async (request, response) => {
  const household = context(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  if (!uuidPattern.test(request.params.transactionId)) return response.status(404).json({ error: 'Transaction not found' })
  try {
    const [sourceRows] = await getDatabasePool().execute<(RowDataPacket & { categoryId: string | null; categoryName: string | null })[]>(
      `SELECT t.category_id AS categoryId, c.name AS categoryName
       FROM household_transactions AS t
       LEFT JOIN household_categories AS c
         ON c.id = t.category_id AND c.household_id = t.household_id AND c.archived_at IS NULL
       WHERE t.id = ? AND t.household_id = ? LIMIT 1`,
      [request.params.transactionId, household.householdId],
    )
    const source = sourceRows[0]
    if (!source) return response.status(404).json({ error: 'Transaction not found' })
    if (!source.categoryId || !source.categoryName) return response.status(400).json({ error: 'Assign an active category to this transaction first' })

    const [candidateRows] = await getDatabasePool().execute<(RowDataPacket & {
      id: string; accountId: string; accountLabel: string; date: string | Date
      description: string; amountMinor: number | string; currency: string; version: number
    })[]>(
      `SELECT t.id, t.account_id AS accountId, a.label AS accountLabel,
              t.transaction_date AS date, t.description,
              t.signed_amount_minor AS amountMinor, t.currency, t.version
       FROM household_transactions AS t
       INNER JOIN household_accounts AS a
         ON a.id = t.account_id AND a.household_id = t.household_id
       WHERE t.household_id = ? AND t.category_id IS NULL
       ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC`,
      [household.householdId],
    )
    const [examples] = await getDatabasePool().execute<CategorizedExample[]>(
      `SELECT t.description, c.id AS categoryId, c.name AS categoryName
       FROM household_transactions AS t
       INNER JOIN household_categories AS c
         ON c.id = t.category_id AND c.household_id = t.household_id
       WHERE t.household_id = ? AND c.archived_at IS NULL
       ORDER BY t.updated_at DESC, t.created_at DESC
       LIMIT 5000`,
      [household.householdId],
    )
    const normalizedExamples = normalizeExamples(examples)
    const candidates = candidateRows.flatMap((row) => {
      const suggestion = suggestCategory(row.description, normalizedExamples)
      if (!suggestion || suggestion.categoryId !== source.categoryId) return []
      return [{
        id: row.id,
        accountId: row.accountId,
        accountLabel: row.accountLabel,
        date: typeof row.date === 'string' ? row.date.slice(0, 10) : row.date.toISOString().slice(0, 10),
        description: row.description,
        amountMinor: Number(row.amountMinor),
        currency: row.currency,
        version: Number(row.version),
        score: suggestion.score,
        matchKind: suggestion.matchKind,
        matchedTransactions: suggestion.matchedTransactions,
      }]
    })
    return response.json({ category: { id: source.categoryId, name: source.categoryName }, candidates })
  } catch {
    return response.status(503).json({ error: 'Similar uncategorized transactions could not be found' })
  }
})

router.post('/transactions/category-assignments', async (request, response) => {
  const household = context(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const sourceTransactionId = request.body?.sourceTransactionId
  const assignments = request.body?.transactions
  if (typeof sourceTransactionId !== 'string' || !uuidPattern.test(sourceTransactionId)
    || !Array.isArray(assignments) || assignments.length < 1 || assignments.length > 100) {
    return response.status(400).json({ error: 'Select between 1 and 100 suggested transactions to categorize' })
  }
  const targets: { id: string; version: number }[] = []
  const seenIds = new Set<string>()
  for (const item of assignments) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !uuidPattern.test(item.id)
      || !Number.isSafeInteger(item.version) || item.version < 1 || seenIds.has(item.id)) {
      return response.status(400).json({ error: 'One or more selected transactions are invalid' })
    }
    seenIds.add(item.id)
    targets.push({ id: item.id, version: item.version })
  }

  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [sources] = await connection.execute<(RowDataPacket & { categoryId: string; categoryName: string; categoryType: CategoryType })[]>(
      `SELECT t.category_id AS categoryId, c.name AS categoryName, c.category_type AS categoryType
       FROM household_transactions AS t
       INNER JOIN household_categories AS c
         ON c.id = t.category_id AND c.household_id = t.household_id
       WHERE t.id = ? AND t.household_id = ? AND c.archived_at IS NULL
       LIMIT 1 FOR UPDATE`,
      [sourceTransactionId, household.householdId],
    )
    const source = sources[0]
    if (!source) {
      await connection.rollback()
      return response.status(404).json({ error: 'Categorized source transaction not found' })
    }
    const placeholders = targets.map(() => '?').join(',')
    const [existing] = await connection.execute<(RowDataPacket & { id: string; categoryId: string | null; version: number })[]>(
      `SELECT id, category_id AS categoryId, version
       FROM household_transactions
       WHERE household_id = ? AND id IN (${placeholders})
       FOR UPDATE`,
      [household.householdId, ...targets.map((target) => target.id)],
    )
    const byId = new Map(existing.map((row) => [row.id, row]))
    const stale = targets.some((target) => {
      const row = byId.get(target.id)
      return !row || row.categoryId !== null || Number(row.version) !== target.version
    })
    if (stale) {
      await connection.rollback()
      return response.status(409).json({ error: 'Some selected transactions changed or were categorized already. Refresh suggestions before applying them.', code: 'stale_suggestions' })
    }

    for (const target of targets) {
      const [update] = await connection.execute<ResultSetHeader>(
        `UPDATE household_transactions
         SET category_id = ?, financial_type = ?, version = version + 1, updated_by_user_id = ?
         WHERE id = ? AND household_id = ? AND category_id IS NULL AND version = ?`,
        [source.categoryId, source.categoryType, household.userId, target.id, household.householdId, target.version],
      )
      if (update.affectedRows !== 1) throw new Error('A selected transaction changed during category assignment')
      await connection.execute(
        `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
         VALUES (?, ?, 'transaction.category_assigned_from_match', 'transaction', ?, ?)`,
        [household.householdId, household.userId, target.id, JSON.stringify({ sourceTransactionId, categoryId: source.categoryId, categoryName: source.categoryName })],
      )
    }
    await connection.commit()
    return response.json({ category: { id: source.categoryId, name: source.categoryName }, assignedCount: targets.length })
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Selected transactions could not be categorized. No partial changes were saved.' })
  } finally {
    connection.release()
  }
})

router.get('/transactions', async (request, response) => {
  const household = context(request, response)
  if (!household) return
  const month = typeof request.query.month === 'string' ? request.query.month : ''
  const accountId = typeof request.query.accountId === 'string' ? request.query.accountId : ''
  const categoryId = typeof request.query.categoryId === 'string' ? request.query.categoryId : ''
  const status = typeof request.query.status === 'string' ? request.query.status : ''
  const financialType = typeof request.query.financialType === 'string' ? request.query.financialType : ''
  const search = typeof request.query.search === 'string' ? request.query.search.trim().slice(0, 100) : ''
  const minimumAmount = parseAmountFilter(request.query.minAmount)
  const maximumAmount = parseAmountFilter(request.query.maxAmount)
  const limit = Math.max(1, Math.min(100, Number(request.query.limit) || 50))
  const offset = Math.max(0, Math.min(10000, Number(request.query.offset) || 0))
  if ((month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    || (accountId && !uuidPattern.test(accountId))
    || (categoryId && categoryId !== 'uncategorized' && !uuidPattern.test(categoryId))
    || (status && !reviewStatuses.includes(status as ReviewStatus))
    || (financialType && !['unclassified', 'expense', 'income', 'transfer', 'refund', 'mortgage_payment'].includes(financialType))
    || minimumAmount === null || maximumAmount === null
    || (minimumAmount !== undefined && maximumAmount !== undefined && minimumAmount > maximumAmount)) {
    return response.status(400).json({ error: 'One or more transaction filters are invalid' })
  }

  const conditions = ['t.household_id = ?']
  const values: (string | number)[] = [household.householdId]
  if (month) {
    conditions.push("t.transaction_date >= CONCAT(?, '-01') AND t.transaction_date < DATE_ADD(CONCAT(?, '-01'), INTERVAL 1 MONTH)")
    values.push(month, month)
  }
  if (accountId) { conditions.push('t.account_id = ?'); values.push(accountId) }
  if (categoryId === 'uncategorized') conditions.push("t.category_id IS NULL AND t.financial_type = 'unclassified'")
  else if (categoryId) { conditions.push('t.category_id = ?'); values.push(categoryId) }
  if (status) { conditions.push('t.review_status = ?'); values.push(status) }
  if (financialType) { conditions.push('t.financial_type = ?'); values.push(financialType) }
  if (minimumAmount !== undefined) { conditions.push('t.signed_amount_minor >= ?'); values.push(minimumAmount) }
  if (maximumAmount !== undefined) { conditions.push('t.signed_amount_minor <= ?'); values.push(maximumAmount) }
  if (search) {
    conditions.push("t.description LIKE ? ESCAPE '!'")
    values.push(`%${search.replace(/[!%_]/g, '!$&')}%`)
  }
  const where = conditions.join(' AND ')
  try {
    const [countRows] = await getDatabasePool().execute<(RowDataPacket & { total: number })[]>(
      `SELECT COUNT(*) AS total FROM household_transactions AS t WHERE ${where}`,
      values,
    )
    const [rows] = await getDatabasePool().execute<TransactionRow[]>(
      `SELECT t.id, t.account_id AS accountId, a.label AS accountLabel,
              t.import_batch_id AS importBatchId,
              t.transaction_date AS transactionDate, t.description,
              t.signed_amount_minor AS signedAmountMinor, t.currency,
              t.category_id AS categoryId, c.name AS categoryName, c.category_type AS categoryType,
              t.financial_type AS financialType,
              (SELECT COUNT(*) FROM household_transaction_allocations AS al
               WHERE al.transaction_id = t.id AND al.household_id = t.household_id) AS allocationCount,
              EXISTS(SELECT 1 FROM household_transaction_transfers tr WHERE tr.household_id = t.household_id
                AND (tr.outgoing_transaction_id = t.id OR tr.incoming_transaction_id = t.id)) AS transferLinked,
              t.review_status AS reviewStatus, t.review_note AS reviewNote,
              t.version, t.updated_by_user_id AS updatedByUserId,
              COALESCE(NULLIF(u.display_name, ''), u.email) AS updatedByName,
              t.updated_at AS updatedAt
       FROM household_transactions AS t
       INNER JOIN household_accounts AS a
         ON a.id = t.account_id AND a.household_id = t.household_id
       LEFT JOIN household_categories AS c
         ON c.id = t.category_id AND c.household_id = t.household_id
       LEFT JOIN app_users AS u ON u.id = t.updated_by_user_id
       WHERE ${where}
       ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC
       LIMIT ? OFFSET ?`,
      [...values, limit, offset],
    )
    response.set('Cache-Control', 'no-store')
    return response.json({ transactions: rows.map(transactionPayload), total: Number(countRows[0]?.total ?? 0), limit, offset })
  } catch {
    return response.status(503).json({ error: 'Transactions could not be loaded' })
  }
})

router.patch('/transactions/:transactionId', async (request, response) => {
  const household = context(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const transactionId = request.params.transactionId
  const body = request.body ?? {}
  const { version } = body
  if (!uuidPattern.test(transactionId) || !Number.isSafeInteger(version) || version < 1) {
    return response.status(400).json({ error: 'Provide a valid transaction and version' })
  }
  const hasDate = Object.hasOwn(body, 'date')
  const hasDescription = Object.hasOwn(body, 'description')
  const hasCategory = Object.hasOwn(body, 'categoryId')
  const hasStatus = Object.hasOwn(body, 'status')
  const hasNote = Object.hasOwn(body, 'reviewNote')
  if (!hasDate && !hasDescription && !hasCategory && !hasStatus && !hasNote) {
    return response.status(400).json({ error: 'Provide at least one transaction change' })
  }
  const date = body.date
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  const categoryId = body.categoryId
  const status = body.status
  const reviewNote = body.reviewNote === null ? null : typeof body.reviewNote === 'string' ? body.reviewNote.trim() : undefined
  if ((hasDate && !validDate(date))
    || (hasDescription && (!description || description.length > 500 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(description)))
    || (hasCategory && categoryId !== null && (typeof categoryId !== 'string' || !uuidPattern.test(categoryId)))
    || (hasStatus && !reviewStatuses.includes(status))
    || (hasNote && reviewNote !== null && (reviewNote === undefined || reviewNote.length > 1000))) {
    return response.status(400).json({ error: 'One or more transaction fields are invalid' })
  }

  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [rows] = await connection.execute<TransactionRow[]>(
      `SELECT t.id, t.account_id AS accountId, a.label AS accountLabel,
              t.import_batch_id AS importBatchId, t.transaction_date AS transactionDate,
              t.description, t.signed_amount_minor AS signedAmountMinor, t.currency,
              t.category_id AS categoryId, c.name AS categoryName, c.category_type AS categoryType,
              t.financial_type AS financialType,
              (SELECT COUNT(*) FROM household_transaction_allocations AS al
               WHERE al.transaction_id = t.id AND al.household_id = t.household_id) AS allocationCount,
              EXISTS(SELECT 1 FROM household_transaction_transfers tr WHERE tr.household_id = t.household_id
                AND (tr.outgoing_transaction_id = t.id OR tr.incoming_transaction_id = t.id)) AS transferLinked,
              t.review_status AS reviewStatus, t.review_note AS reviewNote, t.version,
              t.updated_by_user_id AS updatedByUserId,
              COALESCE(NULLIF(u.display_name, ''), u.email) AS updatedByName,
              t.updated_at AS updatedAt
       FROM household_transactions AS t
       INNER JOIN household_accounts AS a ON a.id = t.account_id AND a.household_id = t.household_id
       LEFT JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
       LEFT JOIN app_users AS u ON u.id = t.updated_by_user_id
       WHERE t.id = ? AND t.household_id = ? LIMIT 1 FOR UPDATE`,
      [transactionId, household.householdId],
    )
    const current = rows[0]
    if (!current) {
      await connection.rollback()
      return response.status(404).json({ error: 'Transaction not found' })
    }
    if (Number(current.version) !== version) {
      await connection.rollback()
      return response.status(409).json({ error: 'This transaction changed since you opened it. Reload it before saving.', code: 'version_conflict', currentVersion: Number(current.version) })
    }
    const categoryWillChange = hasCategory && categoryId !== current.categoryId
    if (categoryWillChange && (current.transferLinked || ['refund', 'mortgage_payment'].includes(current.financialType))) {
      await connection.rollback()
      return response.status(409).json({ error: 'Unlink this financial classification before changing its category', code: 'classification_locked' })
    }
    if (categoryWillChange) {
      const [allocationRows] = await connection.execute<(RowDataPacket & { allocationCount: number })[]>(
        `SELECT COUNT(*) AS allocationCount FROM household_transaction_allocations
         WHERE household_id = ? AND transaction_id = ?`,
        [household.householdId, transactionId],
      )
      if (Number(allocationRows[0]?.allocationCount ?? 0) > 0) {
        await connection.rollback()
        return response.status(409).json({ error: 'Replace or remove this transaction’s allocations before changing its category', code: 'allocations_exist' })
      }
    }
    let nextCategory: CategoryRow | null = null
    if (hasCategory && categoryId !== null) {
      const [categoryRows] = await connection.execute<CategoryRow[]>(
        `SELECT id, name, category_type AS categoryType, archived_at AS archivedAt,
                created_at AS createdAt, updated_at AS updatedAt
         FROM household_categories WHERE id = ? AND household_id = ?
           AND (archived_at IS NULL OR id = ?) LIMIT 1`,
        [categoryId, household.householdId, current.categoryId],
      )
      if (!categoryRows[0]) {
        await connection.rollback()
        return response.status(400).json({ error: 'Choose an active category from this household' })
      }
      nextCategory = categoryRows[0]
    }

    const next = {
      date: hasDate ? date as string : (typeof current.transactionDate === 'string' ? current.transactionDate.slice(0, 10) : current.transactionDate.toISOString().slice(0, 10)),
      description: hasDescription ? description : current.description,
      categoryId: hasCategory ? categoryId as string | null : current.categoryId,
      categoryName: hasCategory ? nextCategory?.name ?? null : current.categoryName,
      categoryType: hasCategory ? nextCategory?.categoryType ?? null : current.categoryType,
      status: hasStatus ? status as ReviewStatus : current.reviewStatus,
      reviewNote: hasNote ? reviewNote as string | null : current.reviewNote,
      financialType: categoryWillChange
        ? nextCategory?.categoryType === 'expense' || nextCategory?.categoryType === 'income' || nextCategory?.categoryType === 'transfer' ? nextCategory.categoryType : 'unclassified'
        : current.financialType,
    }
    const before = {
      date: typeof current.transactionDate === 'string' ? current.transactionDate.slice(0, 10) : current.transactionDate.toISOString().slice(0, 10),
      description: current.description,
      categoryId: current.categoryId,
      categoryName: current.categoryName,
      status: current.reviewStatus,
      reviewNote: current.reviewNote,
      financialType: current.financialType,
    }
    const changed: Record<string, { before: unknown; after: unknown }> = {}
    for (const key of Object.keys(before) as (keyof typeof before)[]) {
      if (before[key] !== next[key === 'status' ? 'status' : key]) changed[key] = { before: before[key], after: next[key === 'status' ? 'status' : key] }
    }
    if (!Object.keys(changed).length) {
      await connection.rollback()
      return response.json({ transaction: transactionPayload(current), unchanged: true })
    }
    const [update] = await connection.execute<ResultSetHeader>(
      `UPDATE household_transactions
       SET transaction_date = ?, description = ?, category_id = ?, review_status = ?,
           review_note = ?, financial_type = ?, version = version + 1, updated_by_user_id = ?
       WHERE id = ? AND household_id = ? AND version = ?`,
      [next.date, next.description, next.categoryId, next.status, next.reviewNote, next.financialType, household.userId, transactionId, household.householdId, version],
    )
    if (update.affectedRows !== 1) {
      await connection.rollback()
      return response.status(409).json({ error: 'This transaction changed since you opened it. Reload it before saving.', code: 'version_conflict' })
    }
    const safeChanges = {
      changedFields: Object.keys(changed),
      before: {
        ...(changed.categoryId ? { categoryId: changed.categoryId.before } : {}),
        ...(changed.categoryName ? { categoryName: changed.categoryName.before } : {}),
        ...(changed.status ? { status: changed.status.before } : {}),
        ...(changed.financialType ? { financialType: changed.financialType.before } : {}),
      },
      after: {
        ...(changed.categoryId ? { categoryId: changed.categoryId.after } : {}),
        ...(changed.categoryName ? { categoryName: changed.categoryName.after } : {}),
        ...(changed.status ? { status: changed.status.after } : {}),
        ...(changed.financialType ? { financialType: changed.financialType.after } : {}),
      },
    }
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'transaction.updated', 'transaction', ?, ?)`,
      [household.householdId, household.userId, transactionId, JSON.stringify(safeChanges)],
    )
    const [updatedRows] = await connection.execute<TransactionRow[]>(
      `SELECT t.id, t.account_id AS accountId, a.label AS accountLabel,
              t.import_batch_id AS importBatchId, t.transaction_date AS transactionDate,
              t.description, t.signed_amount_minor AS signedAmountMinor, t.currency,
              t.category_id AS categoryId, c.name AS categoryName, c.category_type AS categoryType,
              t.financial_type AS financialType,
              (SELECT COUNT(*) FROM household_transaction_allocations AS al
               WHERE al.transaction_id = t.id AND al.household_id = t.household_id) AS allocationCount,
              EXISTS(SELECT 1 FROM household_transaction_transfers tr WHERE tr.household_id = t.household_id
                AND (tr.outgoing_transaction_id = t.id OR tr.incoming_transaction_id = t.id)) AS transferLinked,
              t.review_status AS reviewStatus, t.review_note AS reviewNote, t.version,
              t.updated_by_user_id AS updatedByUserId,
              COALESCE(NULLIF(u.display_name, ''), u.email) AS updatedByName,
              t.updated_at AS updatedAt
       FROM household_transactions AS t
       INNER JOIN household_accounts AS a ON a.id = t.account_id AND a.household_id = t.household_id
       LEFT JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
       LEFT JOIN app_users AS u ON u.id = t.updated_by_user_id
       WHERE t.id = ? AND t.household_id = ? LIMIT 1`,
      [transactionId, household.householdId],
    )
    await connection.commit()
    return response.json({ transaction: transactionPayload(updatedRows[0]) })
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Transaction could not be updated' })
  } finally {
    connection.release()
  }
})

export const householdReviewRouter = router
