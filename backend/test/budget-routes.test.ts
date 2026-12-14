import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { once } from 'node:events'
import express, { type NextFunction, type Request, type Response } from 'express'
import type { Pool } from 'mysql2/promise'
import { getDatabasePool } from '../src/db/pool.ts'
import { householdBudgetRouter } from '../src/households/budget-routes.ts'
import { householdAnalyticsRouter } from '../src/households/analytics-routes.ts'
import { householdReviewRouter } from '../src/households/review-routes.ts'

const householdId = 'household-test'
const categoryId = '11111111-1111-4111-8111-111111111111'
const originalOrigin = process.env.FRONTEND_ORIGIN
const originalDatabaseEnvironment = {
  DB_HOST: process.env.DB_HOST,
  DB_NAME: process.env.DB_NAME,
  DB_USER: process.env.DB_USER,
  DB_PASSWORD: process.env.DB_PASSWORD,
}
process.env.DB_HOST = '127.0.0.1'
process.env.DB_NAME = 'homefinance_test'
process.env.DB_USER = 'homefinance_test'
process.env.DB_PASSWORD = 'not-a-real-password'
const pool = getDatabasePool()
const mutablePool = pool as unknown as {
  execute: (sql: string, values?: unknown[]) => Promise<[unknown, unknown]>
  getConnection: () => Promise<unknown>
}
const originalExecute = mutablePool.execute
const originalGetConnection = mutablePool.getConnection

function createApp() {
  const app = express()
  app.use(express.json())
  app.use('/test/:householdId', (request: Request, _response: Response, next: NextFunction) => {
    request.householdContext = { householdId, userId: 'user-test', role: 'owner' }
    next()
  }, householdBudgetRouter)
  app.use('/test/:householdId', (request: Request, _response: Response, next: NextFunction) => {
    request.householdContext = { householdId, userId: 'user-test', role: 'owner' }
    next()
  }, householdAnalyticsRouter)
  app.use('/test/:householdId', (request: Request, _response: Response, next: NextFunction) => {
    request.householdContext = { householdId, userId: 'user-test', role: 'owner' }
    next()
  }, householdReviewRouter)
  return app
}

async function withServer(action: (baseUrl: string) => Promise<void>) {
  const server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  try { await action(`http://127.0.0.1:${address.port}/test/${householdId}`) }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) }
}

function defaultBudgetExecute(sql: string): unknown[] {
  if (sql.includes('SELECT reporting_currency')) return [{ currency: 'USD' }]
  if (sql.includes('SELECT id, version FROM household_monthly_budgets')) return [{ id: 'budget-test', version: 2 }]
  if (sql.includes('SELECT category_id AS categoryId, target_amount_minor')) return [{ categoryId, targetMinor: '10000' }]
  if (sql.includes('SELECT id, name, archived_at AS archivedAt')) return [
    { id: categoryId, name: 'Food', archivedAt: null },
    { id: 'archived-category', name: 'Archived', archivedAt: '2026-01-01' },
  ]
  if (sql.includes('GROUP BY eligible.category_id')) return [{ categoryId, actualMinor: '8000' }]
  if (sql.includes('GROUP BY rf.category_id')) return [{ categoryId, refundMinor: '1000' }]
  if (sql.includes('SUM(review_status')) return [
    { categoryId, reviewNeededCount: 1, uncategorizedCount: 0 },
    { categoryId: null, reviewNeededCount: 2, uncategorizedCount: 2 },
  ]
  if (sql.includes('COUNT(*) AS total')) return [{ total: 4 }]
  return []
}

before(() => {
  process.env.DB_HOST = '127.0.0.1'
  process.env.DB_NAME = 'homefinance_test'
  process.env.DB_USER = 'homefinance_test'
  process.env.DB_PASSWORD = 'not-a-real-password'
  process.env.FRONTEND_ORIGIN = 'http://frontend.test'
})

describe('category-trend API route', () => {
  it('loads household trends across month boundaries and scopes every query', async () => {
    const calls: { sql: string; values?: unknown[] }[] = []
    mutablePool.execute = async (sql, values) => {
      calls.push({ sql, values })
      if (sql.includes('SELECT reporting_currency')) return [[{ currency: 'USD' }], []]
      if (sql.includes('DATE_FORMAT(MIN')) return [[{ fromMonth: '2025-12', toMonth: '2026-01' }], []]
      if (sql.includes('SELECT id, name FROM household_categories')) return [[{ id: 'food', name: 'Food' }], []]
      return [[{
        transactionDate: '2026-01-05', categoryId: 'food', categoryName: 'Food', amountMinor: 1234,
        currency: 'USD', financialType: 'expense', reviewStatus: 'reviewed', movementType: 'expense',
      }], []]
    }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/analytics/category-trends`)
      assert.equal(response.status, 200)
      const body = await response.json() as { months: string[]; categories: { id: string; amounts: { month: string; amountMinor: number }[] }[] }
      assert.deepEqual(body.months, ['2025-12', '2026-01'])
      assert.deepEqual(body.categories[0], { id: 'food', name: 'Food', amounts: [
        { month: '2025-12', amountMinor: 0 }, { month: '2026-01', amountMinor: 1234 },
      ] })
      assert.equal(calls.length, 4)
      assert.ok(calls.every(({ values }) => values?.[0] === householdId))
      assert.ok(calls[3].values?.includes('2026-02-01'))
      assert.equal(response.headers.get('cache-control'), 'no-store')
    })
  })

  it('returns empty trend data when the household has no imported months', async () => {
    mutablePool.execute = async (sql) => {
      if (sql.includes('SELECT reporting_currency')) return [[{ currency: 'USD' }], []]
      if (sql.includes('DATE_FORMAT(MIN')) return [[{ fromMonth: null, toMonth: null }], []]
      if (sql.includes('SELECT id, name FROM household_categories')) return [[{ id: 'food', name: 'Food' }], []]
      throw new Error('trend query must not run for an empty ledger')
    }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/analytics/category-trends`)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { fromMonth: null, toMonth: null, currency: 'USD', months: [], totals: [], categories: [] })
    })
  })

  it('returns a safe validation response for oversized totals and hides database errors', async () => {
    mutablePool.execute = async (sql) => {
      if (sql.includes('SELECT reporting_currency')) return [[{ currency: 'USD' }], []]
      if (sql.includes('DATE_FORMAT(MIN')) return [[{ fromMonth: '2026-01', toMonth: '2026-01' }], []]
      if (sql.includes('SELECT id, name FROM household_categories')) return [[{ id: 'food', name: 'Food' }], []]
      return [[{
        transactionDate: '2026-01-05', categoryId: 'food', categoryName: 'Food', amountMinor: '9007199254740992',
        currency: 'USD', financialType: 'expense', reviewStatus: 'reviewed', movementType: 'expense',
      }], []]
    }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/analytics/category-trends`)
      assert.equal(response.status, 422)
      assert.deepEqual(await response.json(), { error: 'A category trend total exceeds the supported amount range' })
    })
    mutablePool.execute = async () => { throw new Error('private database details') }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/analytics/category-trends`)
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), { error: 'Category trends could not be loaded' })
    })
  })
})

after(() => {
  mutablePool.execute = originalExecute
  mutablePool.getConnection = originalGetConnection
  if (originalOrigin === undefined) delete process.env.FRONTEND_ORIGIN
  else process.env.FRONTEND_ORIGIN = originalOrigin
  for (const [key, value] of Object.entries(originalDatabaseEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('monthly budget API routes', () => {
  it('rejects invalid month filters without querying the database', async () => {
    mutablePool.execute = async () => { throw new Error('database should not be called') }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/budget?month=2026-13`)
      assert.equal(response.status, 400)
      assert.deepEqual(await response.json(), { error: 'Choose a valid budget month' })
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    })
  })

  it('nets linked refunds and calculates monthly budget values with safe cents', async () => {
    const calls: { sql: string; values?: unknown[] }[] = []
    mutablePool.execute = async (sql, values) => {
      calls.push({ sql, values })
      return [defaultBudgetExecute(sql), []]
    }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/budget?month=2026-02`)
      assert.equal(response.status, 200)
      const body = await response.json() as {
        totals: { budgetMinor: number; actualMinor: number; remainingMinor: number; reviewNeededCount: number; uncategorizedCount: number }
        categories: { id: string; actualMinor: number; remainingMinor: number | null; archivedAt: string | null; editable: boolean }[]
        hasTransactions: boolean; unsupportedCurrencyCount: number; transactionCount: number
      }
      assert.deepEqual(body.totals, { budgetMinor: 10000, actualMinor: 7000, remainingMinor: 3000, reviewNeededCount: 3, uncategorizedCount: 2 })
      assert.deepEqual(body.categories[0], { id: categoryId, name: 'Food', archivedAt: null, editable: true, budgetMinor: 10000, actualMinor: 7000, remainingMinor: 3000, reviewNeededCount: 1 })
      assert.equal(body.categories[1].editable, false)
      assert.equal(body.categories[1].actualMinor, 0)
      assert.equal(body.hasTransactions, true)
      assert.equal(body.transactionCount, 4)
      assert.equal(body.unsupportedCurrencyCount, 4)
      assert.ok(calls.some(({ values }) => Array.isArray(values) && values.includes('2026-02-01') && values.includes('2026-03-01')))
    })
  })

  it('reports absent households and unexpected database errors safely', async () => {
    mutablePool.execute = async (sql) => [sql.includes('SELECT reporting_currency') ? [] : [], []]
    await withServer(async (baseUrl) => {
      const missing = await fetch(`${baseUrl}/budget?month=2026-01`)
      assert.equal(missing.status, 404)
      assert.deepEqual(await missing.json(), { error: 'Household not found' })
    })
    mutablePool.execute = async () => { throw new Error('internal database details') }
    await withServer(async (baseUrl) => {
      const failed = await fetch(`${baseUrl}/budget?month=2026-01`)
      assert.equal(failed.status, 503)
      assert.deepEqual(await failed.json(), { error: 'Monthly budget data could not be loaded' })
    })
  })

  it('rejects cross-origin or malformed budget updates before opening a connection', async () => {
    mutablePool.getConnection = async () => { throw new Error('connection should not open') }
    await withServer(async (baseUrl) => {
      const denied = await fetch(`${baseUrl}/budget`, {
        method: 'PUT', headers: { origin: 'https://untrusted.test', 'content-type': 'application/json' },
        body: JSON.stringify({ month: '2026-01', expectedVersion: 0, allocations: [{ categoryId, targetAmountMinor: 100 }] }),
      })
      assert.equal(denied.status, 403)
      const invalid = await fetch(`${baseUrl}/budget`, {
        method: 'PUT', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ month: '2026-13', expectedVersion: 0, allocations: [] }),
      })
      assert.equal(invalid.status, 400)
      const duplicate = await fetch(`${baseUrl}/budget`, {
        method: 'PUT', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ month: '2026-01', expectedVersion: 0, allocations: [
          { categoryId, targetAmountMinor: 100 }, { categoryId, targetAmountMinor: 200 },
        ] }),
      })
      assert.equal(duplicate.status, 400)
    })
  })

  it('creates a versioned household budget in one transaction', async () => {
    const statements: string[] = []
    const connection = {
      beginTransaction: async () => { statements.push('BEGIN') },
      rollback: async () => { statements.push('ROLLBACK') },
      commit: async () => { statements.push('COMMIT') },
      release: () => { statements.push('RELEASE') },
      execute: async (sql: string) => {
        statements.push(sql)
        if (sql.includes('SELECT id, version FROM household_monthly_budgets')) return [[], []]
        if (sql.includes('SELECT c.id, c.category_type')) return [[{ id: categoryId, categoryType: 'expense', archivedAt: null, previousTargetMinor: null }], []]
        return [{ affectedRows: 1 }, []]
      },
    }
    mutablePool.getConnection = async () => connection
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/budget`, {
        method: 'PUT', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ month: '2026-12', expectedVersion: 0, allocations: [{ categoryId, targetAmountMinor: 35000 }] }),
      })
      assert.equal(response.status, 200)
      const body = await response.json() as { budget: { month: string; version: number } }
      assert.equal(body.budget.month, '2026-12')
      assert.equal(body.budget.version, 1)
      assert.ok(statements[0] === 'BEGIN')
      assert.ok(statements.includes('COMMIT'))
      assert.ok(statements.includes('RELEASE'))
      assert.ok(statements.some((sql) => sql.includes('budget.monthly_saved')))
    })
  })

  it('rejects an empty new budget and rolls back the transaction', async () => {
    const statements: string[] = []
    const connection = {
      beginTransaction: async () => { statements.push('BEGIN') },
      rollback: async () => { statements.push('ROLLBACK') },
      commit: async () => { statements.push('COMMIT') },
      release: () => { statements.push('RELEASE') },
      execute: async () => [[], []],
    }
    mutablePool.getConnection = async () => connection
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/budget`, {
        method: 'PUT', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ month: '2026-01', expectedVersion: 0, allocations: [] }),
      })
      assert.equal(response.status, 400)
      assert.deepEqual(await response.json(), { error: 'Set at least one category target when creating a budget; zero is a valid target' })
      assert.ok(statements.includes('ROLLBACK'))
      assert.ok(!statements.includes('COMMIT'))
    })
  })
})

describe('household review API routes', () => {
  it('rejects invalid category payloads and cross-origin writes before database access', async () => {
    mutablePool.getConnection = async () => { throw new Error('connection should not open') }
    await withServer(async (baseUrl) => {
      const invalid = await fetch(`${baseUrl}/categories`, {
        method: 'POST', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ name: '   ', categoryType: 'expense' }),
      })
      assert.equal(invalid.status, 400)
      const denied = await fetch(`${baseUrl}/categories`, {
        method: 'POST', headers: { origin: 'https://untrusted.test', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Food', categoryType: 'expense' }),
      })
      assert.equal(denied.status, 403)
    })
  })

  it('lists categories and applies household-only description suggestions', async () => {
    const queries: { sql: string; values?: unknown[] }[] = []
    mutablePool.execute = async (sql, values) => {
      queries.push({ sql, values })
      if (sql.includes('FROM household_categories')) return [[{ id: 'food', name: 'Groceries', categoryType: 'expense', archivedAt: null, createdAt: new Date(), updatedAt: new Date() }], []]
      return [[
        { description: 'Whole Foods Market', categoryId: 'food', categoryName: 'Groceries' },
        { description: 'Whole Foods Market', categoryId: 'food', categoryName: 'Groceries' },
      ], []]
    }
    await withServer(async (baseUrl) => {
      const categories = await fetch(`${baseUrl}/categories`)
      assert.equal(categories.status, 200)
      assert.equal(categories.headers.get('cache-control'), 'no-store')
      assert.equal((await categories.json() as { categories: unknown[] }).categories.length, 1)

      const response = await fetch(`${baseUrl}/transactions/category-suggestions`, {
        method: 'POST', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ descriptions: ['Whole Foods Market', 'Whole Foods Market Store', 'Card payment'] }),
      })
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { suggestions: [
        { categoryId: 'food', categoryName: 'Groceries', score: 1, matchedTransactions: 2, matchKind: 'exact' },
        { categoryId: 'food', categoryName: 'Groceries', score: 0.95, matchedTransactions: 2, matchKind: 'similar' },
        null,
      ] })
      assert.ok(queries.every(({ values }) => values?.[0] === householdId))
      assert.ok(queries.some(({ sql }) => sql.includes('c.archived_at IS NULL') && sql.includes('t.household_id = ?')))
    })
  })

  it('validates description suggestion requests and hides database failures', async () => {
    mutablePool.execute = async () => { throw new Error('private database error') }
    await withServer(async (baseUrl) => {
      const invalid = await fetch(`${baseUrl}/transactions/category-suggestions`, {
        method: 'POST', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ descriptions: ['valid', 5] }),
      })
      assert.equal(invalid.status, 400)
      const failure = await fetch(`${baseUrl}/transactions/category-suggestions`, {
        method: 'POST', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ descriptions: ['valid'] }),
      })
      assert.equal(failure.status, 503)
      assert.deepEqual(await failure.json(), { error: 'Category suggestions could not be calculated' })
    })
  })

  it('rejects invalid ledger filters and builds a fully scoped filtered query', async () => {
    mutablePool.execute = async () => { throw new Error('database should not be called for invalid filters') }
    await withServer(async (baseUrl) => {
      const invalid = await fetch(`${baseUrl}/transactions?month=2026-13&minAmount=not-money`)
      assert.equal(invalid.status, 400)
      assert.deepEqual(await invalid.json(), { error: 'One or more transaction filters are invalid' })
    })
    const calls: { sql: string; values?: unknown[] }[] = []
    mutablePool.execute = async (sql, values) => {
      calls.push({ sql, values })
      if (sql.startsWith('SELECT COUNT(*) AS total FROM household_transactions')) return [[{ total: 7 }], []]
      return [[{
        id: 'transaction-1', accountId: 'account-1', accountLabel: 'Checking', importBatchId: 'batch-1',
        transactionDate: '2026-02-14', description: 'Coffee shop', signedAmountMinor: '-1234', currency: 'USD',
        categoryId: null, categoryName: null, categoryType: null, financialType: 'unclassified', allocationCount: 0,
        transferLinked: 0, reviewStatus: 'needs_review', reviewNote: null, version: 1, updatedByUserId: null,
        updatedByName: null, updatedAt: new Date('2026-02-14T12:00:00.000Z'),
      }], []]
    }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/transactions?month=2026-02&accountId=${categoryId}&categoryId=uncategorized&status=needs_review&financialType=unclassified&minAmount=-12.34&maxAmount=0&search=Coffee!%25_&limit=5&offset=10`)
      const responseText = await response.text()
      assert.equal(response.status, 200, `${responseText} calls=${JSON.stringify(calls)}`)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      const body = JSON.parse(responseText) as { total: number; limit: number; offset: number; transactions: { amountMinor: number; date: string; transferLinked: boolean }[] }
      assert.equal(body.total, 7)
      assert.equal(body.limit, 5)
      assert.equal(body.offset, 10)
      assert.deepEqual(body.transactions[0], {
        id: 'transaction-1', accountId: 'account-1', accountLabel: 'Checking', importBatchId: 'batch-1',
        date: '2026-02-14', description: 'Coffee shop', amountMinor: -1234, currency: 'USD', categoryId: null,
        categoryName: null, categoryType: null, financialType: 'unclassified', allocationCount: 0, transferLinked: false,
        status: 'needs_review', reviewNote: null, version: 1, updatedByUserId: null, updatedByName: null,
        updatedAt: '2026-02-14T12:00:00.000Z',
      })
      assert.equal(calls.length, 2)
      assert.ok(calls.every(({ values }) => values?.[0] === householdId))
      assert.ok(calls.every(({ sql }) => sql.includes('t.household_id = ?') && sql.includes('transaction_date >= CONCAT(?, \'-01\')')))
      assert.ok(calls[0].values?.includes(categoryId))
      assert.ok(calls[0].values?.includes(-1234))
      assert.ok(calls[0].values?.some((value) => typeof value === 'string' && value.startsWith('%Coffee')))
    })
  })

  it('rejects malformed transaction edits before opening a database connection', async () => {
    mutablePool.getConnection = async () => { throw new Error('connection should not open') }
    await withServer(async (baseUrl) => {
      const noFields = await fetch(`${baseUrl}/transactions/${categoryId}`, {
        method: 'PATCH', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ version: 1 }),
      })
      assert.equal(noFields.status, 400)
      const invalidDate = await fetch(`${baseUrl}/transactions/${categoryId}`, {
        method: 'PATCH', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ version: 1, date: '2026-02-30' }),
      })
      assert.equal(invalidDate.status, 400)
      const invalidVersion = await fetch(`${baseUrl}/transactions/not-a-uuid`, {
        method: 'PATCH', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ version: 0, description: 'Valid' }),
      })
      assert.equal(invalidVersion.status, 400)
    })
  })

  it('saves a validated transaction edit and records only safe change metadata', async () => {
    const statements: string[] = []
    const current = {
      id: categoryId, accountId: 'account-1', accountLabel: 'Checking', importBatchId: 'batch-1', transactionDate: '2026-02-14',
      description: 'Old merchant', signedAmountMinor: '-1234', currency: 'USD', categoryId: null, categoryName: null,
      categoryType: null, financialType: 'unclassified', allocationCount: 0, transferLinked: 0,
      reviewStatus: 'needs_review', reviewNote: null, version: 1, updatedByUserId: null, updatedByName: null,
      updatedAt: new Date('2026-02-14T12:00:00.000Z'),
    }
    let updated = current
    const connection = {
      beginTransaction: async () => { statements.push('BEGIN') },
      rollback: async () => { statements.push('ROLLBACK') },
      commit: async () => { statements.push('COMMIT') },
      release: () => { statements.push('RELEASE') },
      execute: async (sql: string, values?: unknown[]) => {
        statements.push(sql)
        if (sql.includes('FROM household_transactions AS t') && sql.includes('FOR UPDATE')) return [[current], []]
        if (sql.includes('FROM household_categories WHERE id = ?')) return [[{
          id: categoryId, name: 'Groceries', categoryType: 'expense', archivedAt: null, createdAt: new Date(), updatedAt: new Date(),
        }], []]
        if (sql.includes('UPDATE household_transactions')) {
          updated = { ...current, transactionDate: values?.[0] as string, description: values?.[1] as string,
            categoryId: values?.[2] as string, categoryName: 'Groceries', categoryType: 'expense',
            reviewStatus: values?.[3] as string, reviewNote: values?.[4] as string,
            financialType: values?.[5] as string, version: 2, updatedByUserId: 'user-test', updatedByName: 'Owner' }
          return [{ affectedRows: 1 }, []]
        }
        if (sql.includes('FROM household_transactions AS t')) return [[updated], []]
        return [{ affectedRows: 1 }, []]
      },
    }
    mutablePool.getConnection = async () => connection
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/transactions/${categoryId}`, {
        method: 'PATCH', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ version: 1, date: '2026-02-15', description: ' Grocery store ', categoryId, status: 'reviewed', reviewNote: '  reviewed together  ' }),
      })
      assert.equal(response.status, 200)
      const body = await response.json() as { transaction: { date: string; description: string; categoryName: string; financialType: string; status: string; reviewNote: string; amountMinor: number } }
      assert.deepEqual(body.transaction, {
        id: categoryId, accountId: 'account-1', accountLabel: 'Checking', importBatchId: 'batch-1', date: '2026-02-15',
        description: 'Grocery store', amountMinor: -1234, currency: 'USD', categoryId, categoryName: 'Groceries',
        categoryType: 'expense', financialType: 'expense', allocationCount: 0, transferLinked: false,
        status: 'reviewed', reviewNote: 'reviewed together', version: 2, updatedByUserId: 'user-test', updatedByName: 'Owner',
        updatedAt: '2026-02-14T12:00:00.000Z',
      })
      assert.ok(statements.includes('COMMIT'))
      assert.ok(statements.some((sql) => sql.includes('transaction.updated')))
      const audit = statements.find((sql) => sql.includes('transaction.updated'))
      assert.ok(audit)
    })
  })

  it('detects optimistic edit conflicts and locked transfer classifications', async () => {
    for (const scenario of ['version', 'transfer'] as const) {
      const statements: string[] = []
      const transaction = {
        id: categoryId, accountId: 'account-1', accountLabel: 'Checking', importBatchId: 'batch-1', transactionDate: '2026-02-14',
        description: 'Payment', signedAmountMinor: '-1000', currency: 'USD', categoryId: 'old-category', categoryName: 'Payment',
        categoryType: 'transfer', financialType: 'transfer', allocationCount: 0, transferLinked: scenario === 'transfer',
        reviewStatus: 'needs_review', reviewNote: null, version: scenario === 'version' ? 2 : 1, updatedByUserId: null,
        updatedByName: null, updatedAt: new Date('2026-02-14T12:00:00.000Z'),
      }
      const connection = {
        beginTransaction: async () => { statements.push('BEGIN') },
        rollback: async () => { statements.push('ROLLBACK') },
        commit: async () => { statements.push('COMMIT') },
        release: () => { statements.push('RELEASE') },
        execute: async (sql: string) => {
          statements.push(sql)
          return sql.includes('FOR UPDATE') ? [[transaction], []] : [[], []]
        },
      }
      mutablePool.getConnection = async () => connection
      await withServer(async (baseUrl) => {
        const response = await fetch(`${baseUrl}/transactions/${categoryId}`, {
          method: 'PATCH', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
          body: JSON.stringify({ version: 1, categoryId, description: 'Payment' }),
        })
        assert.equal(response.status, 409)
        assert.ok(statements.includes('ROLLBACK'))
        assert.ok(!statements.includes('COMMIT'))
        const body = await response.json() as { code: string }
        assert.equal(body.code, scenario === 'version' ? 'version_conflict' : 'classification_locked')
      })
    }
  })
})
