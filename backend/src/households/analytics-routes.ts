import express, { type Request, type Response } from 'express'
import type { RowDataPacket } from 'mysql2/promise'
import { getDatabasePool } from '../db/pool.js'

type CurrencyRow = RowDataPacket & { currency: string }
type DateRangeRow = RowDataPacket & { fromMonth: string | null; toMonth: string | null }
type CategoryRow = RowDataPacket & { id: string; name: string }
type TrendRow = RowDataPacket & { month: string; categoryId: string; categoryName: string; amountMinor: string | number }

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

function monthDistance(fromMonth: string, toMonth: string): number {
  const [fromYear, fromNumber] = fromMonth.split('-').map(Number)
  const [toYear, toNumber] = toMonth.split('-').map(Number)
  return (toYear - fromYear) * 12 + toNumber - fromNumber
}

function safeMinor(value: string | number | bigint): number {
  const amount = BigInt(value)
  if (amount > BigInt(Number.MAX_SAFE_INTEGER) || amount < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Trend amount exceeds the supported safe range')
  }
  return Number(amount)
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
    const monthCount = monthDistance(fromMonth, toMonth) + 1
    const start = `${fromMonth}-01`
    const end = `${shiftMonth(toMonth, 1)}-01`
    const [trendRows] = await getDatabasePool().execute<TrendRow[]>(
      `SELECT eligible.month, eligible.categoryId, eligible.categoryName, SUM(eligible.amountMinor) AS amountMinor
       FROM (
         SELECT DATE_FORMAT(t.transaction_date, '%Y-%m') AS month,
                c.id AS categoryId, c.name AS categoryName, ABS(t.signed_amount_minor) AS amountMinor
         FROM household_transactions AS t
         INNER JOIN household_categories AS c
           ON c.id = t.category_id AND c.household_id = t.household_id AND c.category_type = 'expense'
         WHERE t.household_id = ? AND t.transaction_date >= ? AND t.transaction_date < ?
           AND t.currency = ? AND t.financial_type = 'expense' AND t.review_status = 'reviewed'
           AND t.category_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM household_transaction_allocations AS al
                           WHERE al.household_id = t.household_id AND al.transaction_id = t.id)
         UNION ALL
         SELECT DATE_FORMAT(t.transaction_date, '%Y-%m') AS month,
                c.id AS categoryId, c.name AS categoryName, ABS(al.signed_amount_minor) AS amountMinor
         FROM household_transaction_allocations AS al
         INNER JOIN household_transactions AS t
           ON t.id = al.transaction_id AND t.household_id = al.household_id
         INNER JOIN household_categories AS c
           ON c.id = al.category_id AND c.household_id = al.household_id AND c.category_type = 'expense'
         WHERE al.household_id = ? AND t.transaction_date >= ? AND t.transaction_date < ?
           AND t.currency = ? AND t.financial_type = 'expense' AND t.review_status = 'reviewed'
           AND al.allocation_type = 'category' AND al.category_id IS NOT NULL
         UNION ALL
         SELECT DATE_FORMAT(refund.transaction_date, '%Y-%m') AS month,
                c.id AS categoryId, c.name AS categoryName, -rf.amount_minor AS amountMinor
         FROM household_transaction_refunds AS rf
         INNER JOIN household_transactions AS refund
           ON refund.id = rf.refund_transaction_id AND refund.household_id = rf.household_id
         INNER JOIN household_categories AS c
           ON c.id = rf.category_id AND c.household_id = rf.household_id AND c.category_type = 'expense'
         WHERE rf.household_id = ? AND refund.transaction_date >= ? AND refund.transaction_date < ?
           AND refund.currency = ? AND refund.financial_type = 'refund' AND refund.review_status = 'reviewed'
       ) AS eligible
       GROUP BY eligible.month, eligible.categoryId, eligible.categoryName
       ORDER BY eligible.month, eligible.categoryName`,
      [household.householdId, start, end, currency,
        household.householdId, start, end, currency,
        household.householdId, start, end, currency],
    )

    const monthKeys = Array.from({ length: monthCount }, (_, index) => shiftMonth(fromMonth, index))
    const valuesByCategory = new Map<string, Map<string, bigint>>()
    const totalsByMonth = new Map(monthKeys.map((month) => [month, 0n]))
    for (const row of trendRows) {
      const month = typeof row.month === 'string' ? row.month.slice(0, 7) : String(row.month).slice(0, 7)
      if (!totalsByMonth.has(month)) continue
      const amount = BigInt(row.amountMinor)
      const byMonth = valuesByCategory.get(row.categoryId) ?? new Map<string, bigint>()
      byMonth.set(month, amount)
      valuesByCategory.set(row.categoryId, byMonth)
      totalsByMonth.set(month, (totalsByMonth.get(month) ?? 0n) + amount)
    }

    return response.json({
      fromMonth,
      toMonth,
      currency,
      months: monthKeys,
      totals: monthKeys.map((month) => ({ month, amountMinor: safeMinor(totalsByMonth.get(month) ?? 0n) })),
      categories: categoryRows.map((category) => ({
        id: category.id,
        name: category.name,
        amounts: monthKeys.map((month) => ({ month, amountMinor: safeMinor(valuesByCategory.get(category.id)?.get(month) ?? 0n) })),
      })),
    })
  } catch (error) {
    if (error instanceof Error && error.message.includes('safe range')) {
      return response.status(422).json({ error: 'A category trend total exceeds the supported amount range' })
    }
    return response.status(503).json({ error: 'Category trends could not be loaded' })
  }
})

export { router as householdAnalyticsRouter }
