import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { currencyPattern, hashPattern, normalizedFingerprint, parseRows, validDate, uuidPattern } from '../src/imports/validation.ts'

const validRow = { page: 1, rowNumber: 2, date: '2026-02-28', description: '  Grocery Market  ', amountMinor: -1234 }

describe('statement import validation', () => {
  it('validates dates and identifiers without accepting impossible calendar dates', () => {
    assert.equal(validDate('2024-02-29'), true)
    assert.equal(validDate('2025-02-29'), false)
    assert.equal(validDate('2026-13-01'), false)
    assert.equal(validDate('2026-1-01'), false)
    assert.equal(validDate(null), false)
    assert.equal(uuidPattern.test('11111111-1111-4111-8111-111111111111'), true)
    assert.equal(uuidPattern.test('invalid'), false)
    assert.equal(hashPattern.test('a'.repeat(64)), true)
    assert.equal(hashPattern.test('x'.repeat(64)), false)
    assert.equal(currencyPattern.test('USD'), true)
    assert.equal(currencyPattern.test('US'), false)
  })

  it('normalizes descriptions for stable duplicate fingerprints', () => {
    const first = normalizedFingerprint({ date: '2026-02-28', description: '  Café   #123 ', amountMinor: -1234 })
    const normalized = normalizedFingerprint({ date: '2026-02-28', description: 'CAFE\u0301 #123', amountMinor: -1234 })
    assert.equal(first, normalized)
    assert.notEqual(first, normalizedFingerprint({ date: '2026-02-28', description: 'Cafe', amountMinor: -1234 }))
    assert.match(first, /^[a-f0-9]{64}$/)
  })

  it('parses valid rows, trims descriptions, and defaults category to null', () => {
    assert.deepEqual(parseRows([validRow]), [{
      sourceRowKey: 'p1-r2', page: 1, rowNumber: 2, date: '2026-02-28',
      description: 'Grocery Market', amountMinor: -1234, categoryId: null,
    }])
    assert.equal(parseRows([{ ...validRow, categoryId: '11111111-1111-4111-8111-111111111111' }])?.[0].categoryId,
      '11111111-1111-4111-8111-111111111111')
  })

  it('rejects invalid row collections and malformed row fields', () => {
    for (const invalid of [null, {}, [], Array(1001).fill(validRow), [null],
      [{ ...validRow, page: 0 }], [{ ...validRow, page: 31 }],
      [{ ...validRow, rowNumber: 0 }], [{ ...validRow, rowNumber: 10001 }],
      [{ ...validRow, date: '2026-02-30' }], [{ ...validRow, description: '  ' }],
      [{ ...validRow, description: 'x'.repeat(501) }], [{ ...validRow, description: 'unsafe\u0001text' }],
      [{ ...validRow, amountMinor: 1.1 }], [{ ...validRow, amountMinor: 9_000_000_000_001 }],
      [{ ...validRow, categoryId: 'bad-id' }],
      [validRow, validRow],
    ]) assert.equal(parseRows(invalid), null)
  })
})
