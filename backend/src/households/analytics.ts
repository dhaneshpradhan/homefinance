export type TrendCategory = { id: string; name: string }

export type TrendMovement = {
  transactionDate: Date | string
  categoryId: string
  categoryName: string
  amountMinor: string | number | bigint
  currency: string
  financialType: string
  reviewStatus: string
  movementType: string
}

export type CategoryTrendResult = {
  fromMonth: string
  toMonth: string
  currency: string
  months: string[]
  totals: { month: string; amountMinor: number }[]
  categories: { id: string; name: string; amounts: { month: string; amountMinor: number }[] }[]
}

function shiftMonth(month: string, offset: number): string {
  const [year, monthNumber] = month.split('-').map(Number)
  const value = new Date(Date.UTC(year, monthNumber - 1 + offset, 1))
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}`
}

function dateMonth(value: Date | string): string {
  const date = typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)
  return date.slice(0, 7)
}

function safeMinor(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Trend amount exceeds the supported safe range')
  }
  return Number(value)
}

export function buildCategoryTrend(
  fromMonth: string,
  toMonth: string,
  currency: string,
  categories: TrendCategory[],
  movements: TrendMovement[],
): CategoryTrendResult {
  const [fromYear, fromNumber] = fromMonth.split('-').map(Number)
  const [toYear, toNumber] = toMonth.split('-').map(Number)
  const monthCount = (toYear - fromYear) * 12 + toNumber - fromNumber + 1
  if (!Number.isInteger(monthCount) || monthCount < 1) throw new Error('Invalid category trend month range')
  const months = Array.from({ length: monthCount }, (_, index) => shiftMonth(fromMonth, index))
  const monthTotals = new Map(months.map((month) => [month, 0n]))
  const categoryTotals = new Map<string, Map<string, bigint>>()
  const categoryIds = new Set(categories.map((category) => category.id))

  for (const movement of movements) {
    if (!categoryIds.has(movement.categoryId) || movement.currency !== currency || movement.reviewStatus !== 'reviewed') continue
    const month = dateMonth(movement.transactionDate)
    if (!monthTotals.has(month)) continue

    let amount: bigint
    if (movement.movementType === 'expense' || movement.movementType === 'category') {
      if (movement.financialType !== 'expense') continue
      const signedAmount = BigInt(movement.amountMinor)
      amount = signedAmount < 0n ? -signedAmount : signedAmount
    } else if (movement.movementType === 'refund') {
      if (movement.financialType !== 'refund') continue
      const signedAmount = BigInt(movement.amountMinor)
      amount = -(signedAmount < 0n ? -signedAmount : signedAmount)
    } else {
      continue
    }

    const byMonth = categoryTotals.get(movement.categoryId) ?? new Map<string, bigint>()
    byMonth.set(month, (byMonth.get(month) ?? 0n) + amount)
    categoryTotals.set(movement.categoryId, byMonth)
    monthTotals.set(month, (monthTotals.get(month) ?? 0n) + amount)
  }

  return {
    fromMonth,
    toMonth,
    currency,
    months,
    totals: months.map((month) => ({ month, amountMinor: safeMinor(monthTotals.get(month) ?? 0n) })),
    categories: categories.map((category) => ({
      id: category.id,
      name: category.name,
      amounts: months.map((month) => ({
        month,
        amountMinor: safeMinor(categoryTotals.get(category.id)?.get(month) ?? 0n),
      })),
    })),
  }
}
