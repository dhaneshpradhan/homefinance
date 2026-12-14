import { randomUUID } from 'node:crypto'
import express, { type Request, type Response } from 'express'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { getDatabasePool } from '../db/pool.js'

type BudgetRow = RowDataPacket & { id: string; version: number }
type AllocationRow = RowDataPacket & { categoryId: string; targetMinor: string | number }
type CategoryRow = RowDataPacket & { id: string; name: string; archivedAt: Date | string | null }
type TotalRow = RowDataPacket & { total: string | number }
type ActualRow = RowDataPacket & { categoryId: string; actualMinor: string | number }
type RefundRow = RowDataPacket & { categoryId: string; refundMinor: string | number }
type ReviewRow = RowDataPacket & { categoryId: string | null; reviewNeededCount: string | number; uncategorizedCount: string | number }
type InputAllocation = { categoryId: string; targetAmountMinor: number }

const router = express.Router()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/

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

function monthBounds(month: string): { start: string; end: string } {
  const [year, monthNumber] = month.split('-').map(Number)
  const nextYear = monthNumber === 12 ? year + 1 : year
  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1
  return { start: `${month}-01`, end: `${nextYear}-${String(nextMonth).padStart(2, '0')}-01` }
}

function safeMinor(value: string | number | bigint | null | undefined): number {
  const minor = BigInt(value ?? 0)
  if (minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Monthly amount exceeds the supported safe range')
  }
  return Number(minor)
}

function dateValue(value: Date | string | null): string | null {
  if (!value) return null
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)
}

router.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store')
  response.set('Referrer-Policy', 'no-referrer')
  next()
})

router.get('/budget', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  const month = typeof request.query.month === 'string' ? request.query.month : ''
  if (!monthPattern.test(month)) return response.status(400).json({ error: 'Choose a valid budget month' })
  const { start, end } = monthBounds(month)

  try {
    const [householdRows] = await getDatabasePool().execute<(RowDataPacket & { currency: string })[]>(
      `SELECT reporting_currency AS currency FROM households WHERE id = ? LIMIT 1`,
      [household.householdId],
    )
    if (!householdRows[0]) return response.status(404).json({ error: 'Household not found' })
    const currency = householdRows[0].currency
    const [budgetRows] = await getDatabasePool().execute<BudgetRow[]>(
      `SELECT id, version FROM household_monthly_budgets WHERE household_id = ? AND budget_month = ? LIMIT 1`,
      [household.householdId, start],
    )
    const budget = budgetRows[0] ?? null
    const allocations = new Map<string, number>()
    if (budget) {
      const [allocationRows] = await getDatabasePool().execute<AllocationRow[]>(
        `SELECT category_id AS categoryId, target_amount_minor AS targetMinor
         FROM household_budget_allocations WHERE household_id = ? AND budget_id = ?`,
        [household.householdId, budget.id],
      )
      for (const allocation of allocationRows) allocations.set(allocation.categoryId, safeMinor(allocation.targetMinor))
    }

    const [categoryRows] = await getDatabasePool().execute<CategoryRow[]>(
      `SELECT id, name, archived_at AS archivedAt FROM household_categories
       WHERE household_id = ? AND category_type = 'expense'
       ORDER BY archived_at IS NOT NULL, name`,
      [household.householdId],
    )
    const [actualRows] = await getDatabasePool().execute<ActualRow[]>(
      `SELECT eligible.category_id AS categoryId, SUM(eligible.amount_minor) AS actualMinor
       FROM (
         SELECT t.category_id, ABS(t.signed_amount_minor) AS amount_minor
         FROM household_transactions AS t
         INNER JOIN household_categories AS c
           ON c.id = t.category_id AND c.household_id = t.household_id AND c.category_type = 'expense'
         WHERE t.household_id = ? AND t.transaction_date >= ? AND t.transaction_date < ?
           AND t.currency = ? AND t.financial_type = 'expense' AND t.review_status = 'reviewed'
           AND t.category_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM household_transaction_allocations AS al
                           WHERE al.household_id = t.household_id AND al.transaction_id = t.id)
         UNION ALL
         SELECT al.category_id, ABS(al.signed_amount_minor) AS amount_minor
         FROM household_transaction_allocations AS al
         INNER JOIN household_transactions AS t
           ON t.id = al.transaction_id AND t.household_id = al.household_id
         INNER JOIN household_categories AS c
           ON c.id = al.category_id AND c.household_id = al.household_id AND c.category_type = 'expense'
         WHERE al.household_id = ? AND t.transaction_date >= ? AND t.transaction_date < ?
           AND t.currency = ? AND t.financial_type = 'expense' AND t.review_status = 'reviewed'
           AND al.allocation_type = 'category' AND al.category_id IS NOT NULL
       ) AS eligible
       GROUP BY eligible.category_id`,
      [household.householdId, start, end, currency, household.householdId, start, end, currency],
    )
    const expenseByCategory = new Map(actualRows.map((row) => [row.categoryId, BigInt(row.actualMinor)]))
    const [refundRows] = await getDatabasePool().execute<RefundRow[]>(
      `SELECT rf.category_id AS categoryId, SUM(rf.amount_minor) AS refundMinor
       FROM household_transaction_refunds AS rf
       INNER JOIN household_transactions AS refund
         ON refund.id = rf.refund_transaction_id AND refund.household_id = rf.household_id
       INNER JOIN household_categories AS c
         ON c.id = rf.category_id AND c.household_id = rf.household_id AND c.category_type = 'expense'
       WHERE rf.household_id = ? AND refund.transaction_date >= ? AND refund.transaction_date < ?
         AND refund.currency = ? AND refund.financial_type = 'refund' AND refund.review_status = 'reviewed'
       GROUP BY rf.category_id`,
      [household.householdId, start, end, currency],
    )
    const refundsByCategory = new Map(refundRows.map((row) => [row.categoryId, BigInt(row.refundMinor)]))
    const [reviewRows] = await getDatabasePool().execute<ReviewRow[]>(
      `SELECT category_id AS categoryId,
              SUM(review_status = 'needs_review') AS reviewNeededCount,
              SUM(category_id IS NULL AND financial_type = 'unclassified') AS uncategorizedCount
       FROM household_transactions
       WHERE household_id = ? AND transaction_date >= ? AND transaction_date < ?
       GROUP BY category_id`,
      [household.householdId, start, end],
    )
    const reviewByCategory = new Map(reviewRows.filter((row) => row.categoryId !== null)
      .map((row) => [row.categoryId!, Number(row.reviewNeededCount)]))
    const reviewNeededCount = reviewRows.reduce((sum, row) => sum + Number(row.reviewNeededCount), 0)
    const uncategorizedCount = reviewRows.reduce((sum, row) => sum + Number(row.uncategorizedCount), 0)
    const [countRows] = await getDatabasePool().execute<TotalRow[]>(
      `SELECT COUNT(*) AS total FROM household_transactions
       WHERE household_id = ? AND transaction_date >= ? AND transaction_date < ?`,
      [household.householdId, start, end],
    )
    const transactionCount = Number(countRows[0]?.total ?? 0)
    const [currencyRows] = await getDatabasePool().execute<TotalRow[]>(
      `SELECT COUNT(*) AS total FROM household_transactions
       WHERE household_id = ? AND transaction_date >= ? AND transaction_date < ? AND currency <> ?`,
      [household.householdId, start, end, currency],
    )
    const unsupportedCurrencyCount = Number(currencyRows[0]?.total ?? 0)

    const categories = categoryRows.map((category) => {
      const actualMinor = (expenseByCategory.get(category.id) ?? 0n) - (refundsByCategory.get(category.id) ?? 0n)
      const targetMinor = allocations.has(category.id) ? allocations.get(category.id)! : null
      const actual = safeMinor(actualMinor)
      return {
        id: category.id,
        name: category.name,
        archivedAt: dateValue(category.archivedAt),
        editable: category.archivedAt === null,
        budgetMinor: targetMinor,
        actualMinor: actual,
        remainingMinor: targetMinor === null ? null : safeMinor(BigInt(targetMinor) - BigInt(actual)),
        reviewNeededCount: reviewByCategory.get(category.id) ?? 0,
      }
    })
    const totalBudget = [...allocations.values()].reduce((sum, amount) => sum + BigInt(amount), 0n)
    const totalActual = categories.reduce((sum, category) => sum + BigInt(category.actualMinor), 0n)
    const totalBudgetMinor = budget ? safeMinor(totalBudget) : null
    const totalActualMinor = safeMinor(totalActual)
    return response.json({
      month,
      currency,
      budgetExists: Boolean(budget),
      version: Number(budget?.version ?? 0),
      hasTransactions: transactionCount > 0,
      transactionCount,
      unsupportedCurrencyCount,
      totals: {
        budgetMinor: totalBudgetMinor,
        actualMinor: totalActualMinor,
        remainingMinor: totalBudgetMinor === null ? null : safeMinor(BigInt(totalBudgetMinor) - BigInt(totalActualMinor)),
        reviewNeededCount,
        uncategorizedCount,
      },
      categories,
    })
  } catch (error) {
    if (error instanceof Error && error.message.includes('safe range')) {
      return response.status(422).json({ error: 'A monthly total exceeds the supported amount range' })
    }
    return response.status(503).json({ error: 'Monthly budget data could not be loaded' })
  }
})

router.put('/budget', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const month = request.body?.month
  const expectedVersion = request.body?.expectedVersion
  const rows = request.body?.allocations
  if (typeof month !== 'string' || !monthPattern.test(month)
    || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0
    || !Array.isArray(rows) || rows.length > 250) {
    return response.status(400).json({ error: 'Provide a month, current budget version, and up to 250 category targets' })
  }
  const allocations: InputAllocation[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row || typeof row !== 'object' || typeof row.categoryId !== 'string' || !uuidPattern.test(row.categoryId)
      || !Number.isSafeInteger(row.targetAmountMinor) || row.targetAmountMinor < 0 || seen.has(row.categoryId)) {
      return response.status(400).json({ error: 'Category targets must use unique household expense categories and non-negative whole minor units' })
    }
    seen.add(row.categoryId)
    allocations.push({ categoryId: row.categoryId, targetAmountMinor: row.targetAmountMinor })
  }
  const { start } = monthBounds(month)
  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [budgetRows] = await connection.execute<BudgetRow[]>(
      `SELECT id, version FROM household_monthly_budgets
       WHERE household_id = ? AND budget_month = ? LIMIT 1 FOR UPDATE`,
      [household.householdId, start],
    )
    const current = budgetRows[0] ?? null
    if (!current && allocations.length === 0) {
      await connection.rollback()
      return response.status(400).json({ error: 'Set at least one category target when creating a budget; zero is a valid target' })
    }
    if ((current && Number(current.version) !== expectedVersion) || (!current && expectedVersion !== 0)) {
      await connection.rollback()
      return response.status(409).json({ error: 'This month’s budget changed since you opened it. Reload before saving.', code: 'budget_version_conflict' })
    }
    if (allocations.length) {
      const placeholders = allocations.map(() => '?').join(',')
      const [categoryRows] = await connection.execute<(RowDataPacket & {
        id: string; categoryType: string; archivedAt: Date | string | null; previousTargetMinor: string | number | null
      })[]>(
        `SELECT c.id, c.category_type AS categoryType, c.archived_at AS archivedAt,
                ba.target_amount_minor AS previousTargetMinor
         FROM household_categories AS c
         LEFT JOIN household_budget_allocations AS ba
           ON ba.category_id = c.id AND ba.household_id = c.household_id AND ba.budget_id = ?
         WHERE c.household_id = ? AND c.id IN (${placeholders})`,
        [current?.id ?? '', household.householdId, ...allocations.map((allocation) => allocation.categoryId)],
      )
      const categoriesById = new Map(categoryRows.map((category) => [category.id, category]))
      const invalidAllocation = allocations.some((allocation) => {
        const category = categoriesById.get(allocation.categoryId)
        if (!category || category.categoryType !== 'expense') return true
        if (category.archivedAt === null) return false
        return !current || category.previousTargetMinor === null
          || BigInt(category.previousTargetMinor) !== BigInt(allocation.targetAmountMinor)
      })
      if (categoryRows.length !== allocations.length || invalidAllocation) {
        await connection.rollback()
        return response.status(400).json({ error: 'Choose active expense categories; unchanged targets on archived categories are retained' })
      }
    }
    const budgetId = current?.id ?? randomUUID()
    const nextVersion = current ? Number(current.version) + 1 : 1
    if (current) {
      await connection.execute<ResultSetHeader>(
        `UPDATE household_monthly_budgets SET version = version + 1, updated_by_user_id = ?
         WHERE id = ? AND household_id = ? AND version = ?`,
        [household.userId, current.id, household.householdId, expectedVersion],
      )
    } else {
      await connection.execute(
        `INSERT INTO household_monthly_budgets
           (id, household_id, budget_month, version, created_by_user_id, updated_by_user_id)
         VALUES (?, ?, ?, 1, ?, ?)`,
        [budgetId, household.householdId, start, household.userId, household.userId],
      )
    }
    await connection.execute(
      `DELETE FROM household_budget_allocations WHERE household_id = ? AND budget_id = ?`,
      [household.householdId, budgetId],
    )
    for (const allocation of allocations) {
      await connection.execute(
        `INSERT INTO household_budget_allocations
           (id, household_id, budget_id, category_id, target_amount_minor)
         VALUES (?, ?, ?, ?, ?)`,
        [randomUUID(), household.householdId, budgetId, allocation.categoryId, String(allocation.targetAmountMinor)],
      )
    }
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'budget.monthly_saved', 'monthly_budget', ?, JSON_OBJECT('month', ?, 'allocationCount', ?, 'version', ?))`,
      [household.householdId, household.userId, budgetId, month, allocations.length, nextVersion],
    )
    await connection.commit()
    return response.json({ budget: { id: budgetId, month, version: nextVersion } })
  } catch (error) {
    await connection.rollback()
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      return response.status(409).json({ error: 'This month’s budget was saved by another household member. Reload before saving.', code: 'budget_version_conflict' })
    }
    return response.status(503).json({ error: 'Monthly budget could not be saved' })
  } finally {
    connection.release()
  }
})

export { router as householdBudgetRouter }
