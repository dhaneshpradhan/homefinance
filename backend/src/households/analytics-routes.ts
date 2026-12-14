import express, { type Request, type Response } from 'express'
import type { RowDataPacket } from 'mysql2/promise'
import { getDatabasePool } from '../db/pool.js'
import { buildCategoryTrend, type TrendMovement } from './analytics.js'

type CurrencyRow = RowDataPacket & { currency: string }
type DateRangeRow = RowDataPacket & { fromMonth: string | null; toMonth: string | null }
type CategoryRow = RowDataPacket & { id: string; name: string }
type TrendRow = RowDataPacket & TrendMovement

const router = express.Router()
function householdContext(request: Request, response: Response) {
  const value = request.householdContext
  if (!value) {
    response.status(404).json({ error: 'Household not found' })
    return null
  }
  return value
}

function shiftMonth(month: string, offset: number): string {
  const [year, monthNumber] = month.split('-').map(Number)
  const value = new Date(Date.UTC(year, monthNumber - 1 + offset, 1))
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}`
}

router.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store')
  response.set('Referrer-Policy', 'no-referrer')
  next()
})

router.get('/analytics/category-trends', async (request, response) => {
  const household = householdContext(request, response)
  if (!household) return

  try {
    const [householdRows] = await getDatabasePool().execute<CurrencyRow[]>(
      `SELECT reporting_currency AS currency FROM households WHERE id = ? LIMIT 1`,
      [household.householdId],
    )
    if (!householdRows[0]) return response.status(404).json({ error: 'Household not found' })
    const currency = householdRows[0].currency
    const [rangeRows] = await getDatabasePool().execute<DateRangeRow[]>(
      `SELECT DATE_FORMAT(MIN(transaction_date), '%Y-%m') AS fromMonth,
              DATE_FORMAT(MAX(transaction_date), '%Y-%m') AS toMonth
       FROM household_transactions WHERE household_id = ?`,
      [household.householdId],
    )
    const fromMonth = rangeRows[0]?.fromMonth ?? null
    const toMonth = rangeRows[0]?.toMonth ?? null
    const [categoryRows] = await getDatabasePool().execute<CategoryRow[]>(
      `SELECT id, name FROM household_categories
       WHERE household_id = ? AND category_type = 'expense'
       ORDER BY archived_at IS NOT NULL, name`,
      [household.householdId],
    )
    if (!fromMonth || !toMonth) {
      return response.json({ fromMonth: null, toMonth: null, currency, months: [], totals: [], categories: [] })
    }
    const start = `${fromMonth}-01`
    const end = `${shiftMonth(toMonth, 1)}-01`
    const [trendRows] = await getDatabasePool().execute<TrendRow[]>(
      `SELECT t.transaction_date AS transactionDate, c.id AS categoryId, c.name AS categoryName,
              ABS(t.signed_amount_minor) AS amountMinor, t.currency,
              t.financial_type AS financialType, t.review_status AS reviewStatus,
              'expense' AS movementType
       FROM household_transactions AS t
       INNER JOIN household_categories AS c
         ON c.id = t.category_id AND c.household_id = t.household_id AND c.category_type = 'expense'
       WHERE t.household_id = ? AND t.transaction_date >= ? AND t.transaction_date < ?
         AND t.currency = ? AND t.financial_type = 'expense' AND t.review_status = 'reviewed'
         AND t.category_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM household_transaction_allocations AS al
                         WHERE al.household_id = t.household_id AND al.transaction_id = t.id)
       UNION ALL
       SELECT t.transaction_date AS transactionDate, c.id AS categoryId, c.name AS categoryName,
              ABS(al.signed_amount_minor) AS amountMinor, t.currency,
              t.financial_type AS financialType, t.review_status AS reviewStatus,
              al.allocation_type AS movementType
       FROM household_transaction_allocations AS al
       INNER JOIN household_transactions AS t
         ON t.id = al.transaction_id AND t.household_id = al.household_id
       INNER JOIN household_categories AS c
         ON c.id = al.category_id AND c.household_id = al.household_id AND c.category_type = 'expense'
       WHERE al.household_id = ? AND t.transaction_date >= ? AND t.transaction_date < ?
         AND t.currency = ? AND t.financial_type = 'expense' AND t.review_status = 'reviewed'
         AND al.allocation_type = 'category' AND al.category_id IS NOT NULL
       UNION ALL
       SELECT refund.transaction_date AS transactionDate, c.id AS categoryId, c.name AS categoryName,
              rf.amount_minor AS amountMinor, refund.currency,
              refund.financial_type AS financialType, refund.review_status AS reviewStatus,
              'refund' AS movementType
       FROM household_transaction_refunds AS rf
       INNER JOIN household_transactions AS refund
         ON refund.id = rf.refund_transaction_id AND refund.household_id = rf.household_id
       INNER JOIN household_categories AS c
         ON c.id = rf.category_id AND c.household_id = rf.household_id AND c.category_type = 'expense'
       WHERE rf.household_id = ? AND refund.transaction_date >= ? AND refund.transaction_date < ?
         AND refund.currency = ? AND refund.financial_type = 'refund' AND refund.review_status = 'reviewed'`,
      [household.householdId, start, end, currency,
        household.householdId, start, end, currency,
        household.householdId, start, end, currency],
    )
    return response.json(buildCategoryTrend(fromMonth, toMonth, currency, categoryRows, trendRows))
  } catch (error) {
    if (error instanceof Error && error.message.includes('safe range')) {
      return response.status(422).json({ error: 'A category trend total exceeds the supported amount range' })
    }
    return response.status(503).json({ error: 'Category trends could not be loaded' })
  }
})

export { router as householdAnalyticsRouter }
