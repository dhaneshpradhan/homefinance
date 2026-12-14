import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { normalizeExamples, normalizedMerchantDescription, suggestCategory, type CategorizedExample } from '../src/households/category-similarity.ts'

const examples: CategorizedExample[] = [
  { description: 'Whole Foods Market', categoryId: 'food', categoryName: 'Groceries' },
  { description: 'Whole Foods Market', categoryId: 'food', categoryName: 'Groceries' },
  { description: 'North Harbor Market Groceries', categoryId: 'other', categoryName: 'Other' },
]

describe('merchant description category suggestions', () => {
  it('normalizes accents, punctuation, numbers, generic bank terms, and repeated words', () => {
    assert.deepEqual(normalizedMerchantDescription('CAFÉ #123 Café — Payment ACH 99'), ['cafe'])
    assert.deepEqual(normalizedMerchantDescription('ONLINE CARD PAYMENT 123'), [])
    assert.deepEqual(normalizedMerchantDescription('T&T #555 Grocery Store'), ['grocery', 'store'])
  })

  it('filters empty examples and returns an exact suggestion with supporting match count', () => {
    const normalized = normalizeExamples([
      ...examples,
      { description: 'POS payment 123', categoryId: 'empty', categoryName: 'Empty example' },
    ])
    assert.equal(normalized.length, 3)
    assert.deepEqual(suggestCategory('Whole Foods Market', normalized), {
      categoryId: 'food', categoryName: 'Groceries', score: 1, matchedTransactions: 2, matchKind: 'exact',
    })
  })

  it('suggests a strong similar description while rejecting weak or unrelated matches', () => {
    const normalized = normalizeExamples([{ description: 'Whole Foods', categoryId: 'food', categoryName: 'Groceries' }])
    assert.deepEqual(suggestCategory('Whole Foods Market', normalized), {
      categoryId: 'food', categoryName: 'Groceries', score: 0.93, matchedTransactions: 1, matchKind: 'similar',
    })
    assert.equal(suggestCategory('Joe', normalized), null)
    assert.equal(suggestCategory('Monthly payment', normalized), null)
    assert.equal(suggestCategory('Different merchant', normalized), null)
    assert.equal(suggestCategory('', normalized), null)
    assert.equal(suggestCategory('Whole Foods Market', []), null)
  })

  it('does not guess when two categories have near-equal similarity', () => {
    const ambiguous = normalizeExamples([
      { description: 'North Harbor Market Groceries', categoryId: 'north', categoryName: 'North' },
      { description: 'South Harbor Market Groceries', categoryId: 'south', categoryName: 'South' },
    ])
    assert.equal(suggestCategory('Harbor Market Groceries', ambiguous), null)
  })

  it('does not guess from a short generic token match', () => {
    const shortMatch = normalizeExamples([{ description: 'Best Buy', categoryId: 'shopping', categoryName: 'Shopping' }])
    assert.equal(suggestCategory('Best Foods', shortMatch), null)
  })
})
