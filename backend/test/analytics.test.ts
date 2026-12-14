import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildCategoryTrend, type TrendMovement } from '../src/households/analytics.ts'

const categories = [
  { id: 'groceries', name: 'Groceries' },
  { id: 'transport', name: 'Transport' },
]

function movement(overrides: Partial<TrendMovement> & Pick<TrendMovement, 'transactionDate' | 'categoryId' | 'amountMinor'>): TrendMovement {
  return {
    transactionDate: overrides.transactionDate,
    categoryId: overrides.categoryId,
    categoryName: overrides.categoryName ?? categories.find((category) => category.id === overrides.categoryId)?.name ?? 'Unknown',
    amountMinor: overrides.amountMinor,
    currency: overrides.currency ?? 'USD',
    financialType: overrides.financialType ?? 'expense',
    reviewStatus: overrides.reviewStatus ?? 'reviewed',
    movementType: overrides.movementType ?? 'expense',
  }
}

describe('buildCategoryTrend', () => {
  it('nets reviewed expenses and linked refunds by posting month and category', () => {
    const movements = [
      movement({ transactionDate: '2026-01-10', categoryId: 'groceries', amountMinor: '-10000' }),
      movement({ transactionDate: '2026-01-12', categoryId: 'groceries', amountMinor: '-2000', movementType: 'category' }),
      movement({ transactionDate: '2026-01-14', categoryId: 'groceries', amountMinor: '-5000', financialType: 'transfer' }),
      movement({ transactionDate: '2026-01-16', categoryId: 'groceries', amountMinor: '-3000', reviewStatus: 'needs_review' }),
      movement({ transactionDate: '2026-01-18', categoryId: 'groceries', amountMinor: '-4000', currency: 'EUR' }),
      movement({ transactionDate: '2026-01-20', categoryId: 'groceries', amountMinor: '-2500', movementType: 'interest' }),
      movement({ transactionDate: '2026-02-02', categoryId: 'groceries', amountMinor: '1500', movementType: 'refund', financialType: 'refund' }),
      movement({ transactionDate: '2026-02-03', categoryId: 'groceries', amountMinor: '500', movementType: 'refund', financialType: 'refund', reviewStatus: 'needs_review' }),
      movement({ transactionDate: '2026-03-04', categoryId: 'transport', amountMinor: '-1000' }),
      movement({ transactionDate: '2026-04-01', categoryId: 'groceries', amountMinor: '-9000' }),
      movement({ transactionDate: '2026-02-05', categoryId: 'other-household-category', amountMinor: '-8000' }),
    ]

    const result = buildCategoryTrend('2026-01', '2026-03', 'USD', categories, movements)

    assert.deepEqual(result.months, ['2026-01', '2026-02', '2026-03'])
    assert.deepEqual(result.categories, [
      { id: 'groceries', name: 'Groceries', amounts: [
        { month: '2026-01', amountMinor: 12000 },
        { month: '2026-02', amountMinor: -1500 },
        { month: '2026-03', amountMinor: 0 },
      ] },
      { id: 'transport', name: 'Transport', amounts: [
        { month: '2026-01', amountMinor: 0 },
        { month: '2026-02', amountMinor: 0 },
        { month: '2026-03', amountMinor: 1000 },
      ] },
    ])
    assert.deepEqual(result.totals, [
      { month: '2026-01', amountMinor: 12000 },
      { month: '2026-02', amountMinor: -1500 },
      { month: '2026-03', amountMinor: 1000 },
    ])
  })

  it('rejects totals that cannot be represented safely in JSON numbers', () => {
    const oversized = movement({ transactionDate: '2026-01-10', categoryId: 'groceries', amountMinor: '9007199254740992' })
    assert.throws(
      () => buildCategoryTrend('2026-01', '2026-01', 'USD', categories, [oversized]),
      /safe range/,
    )
  })

  it('rejects an invalid month range', () => {
    assert.throws(() => buildCategoryTrend('2026-03', '2026-01', 'USD', categories, []), /Invalid category trend month range/)
  })
})
