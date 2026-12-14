import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { once } from 'node:events'
import express, { type NextFunction, type Request, type Response } from 'express'
import { getDatabasePool } from '../src/db/pool.ts'
import { householdFinancialRouter } from '../src/households/financial-routes.ts'

const householdId = 'household-test'
const validId = '11111111-1111-4111-8111-111111111111'
process.env.DB_HOST = '127.0.0.1'
process.env.DB_NAME = 'homefinance_test'
process.env.DB_USER = 'homefinance_test'
process.env.DB_PASSWORD = 'not-a-real-password'
const mutablePool = getDatabasePool() as unknown as { execute: (...args: unknown[]) => Promise<[unknown, unknown]>; getConnection: () => Promise<unknown> }
const originalExecute = mutablePool.execute
const originalGetConnection = mutablePool.getConnection

function createApp(includeHousehold = true) {
  const app = express()
  app.use(express.json())
  app.use('/test/:householdId', (request: Request, _response: Response, next: NextFunction) => {
    if (includeHousehold) request.householdContext = { householdId, userId: 'user-test', role: 'owner' }
    next()
  }, householdFinancialRouter)
  return app
}

async function withServer(action: (baseUrl: string) => Promise<void>, includeHousehold = true) {
  const server = createApp(includeHousehold).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  try { await action(`http://127.0.0.1:${address.port}/test/${householdId}`) }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) }
}

before(() => { process.env.FRONTEND_ORIGIN = 'http://frontend.test' })

describe('household financial relationship routes', () => {
  it('applies private response headers and rejects missing household context', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/transactions/transfers/dismiss`, { method: 'POST' })
      assert.equal(response.status, 404)
      assert.deepEqual(await response.json(), { error: 'Household not found' })
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    }, false)
  })

  it('rejects untrusted origins and malformed transaction identifiers without database access', async () => {
    mutablePool.execute = async () => { throw new Error('database should not be called') }
    mutablePool.getConnection = async () => { throw new Error('connection should not be opened') }
    await withServer(async (baseUrl) => {
      const denied = await fetch(`${baseUrl}/transactions/${validId}/transfer-candidates`, {
        method: 'POST', headers: { origin: 'https://untrusted.test' },
      })
      assert.equal(denied.status, 403)
      const malformed = await fetch(`${baseUrl}/transactions/not-a-uuid/refund-candidates`, {
        method: 'POST', headers: { origin: 'http://frontend.test' },
      })
      assert.equal(malformed.status, 404)
      const invalidPair = await fetch(`${baseUrl}/transactions/transfers/dismiss`, {
        method: 'POST', headers: { origin: 'http://frontend.test', 'content-type': 'application/json' },
        body: JSON.stringify({ firstTransactionId: validId, secondTransactionId: validId }),
      })
      assert.equal(invalidPair.status, 400)
      assert.deepEqual(await invalidPair.json(), { error: 'Choose two valid, different transactions' })
    })
  })

  it('validates transfer, refund, and allocation payloads before opening a connection', async () => {
    mutablePool.getConnection = async () => { throw new Error('connection should not be opened') }
    await withServer(async (baseUrl) => {
      const headers = { origin: 'http://frontend.test', 'content-type': 'application/json' }
      const transfer = await fetch(`${baseUrl}/transactions/transfers`, {
        method: 'POST', headers, body: JSON.stringify({ firstTransactionId: 'bad', secondTransactionId: validId }),
      })
      assert.equal(transfer.status, 400)
      const refund = await fetch(`${baseUrl}/transactions/refunds`, {
        method: 'POST', headers, body: JSON.stringify({ refundTransactionId: validId, originalTransactionId: validId }),
      })
      assert.equal(refund.status, 400)
      const allocations = await fetch(`${baseUrl}/transactions/${validId}/allocations`, {
        method: 'PUT', headers, body: JSON.stringify({ version: 1, financialType: 'expense', allocations: [] }),
      })
      assert.equal(allocations.status, 400)
      assert.deepEqual(await allocations.json(), {
        error: 'Provide a transaction version, classification, and valid allocation lines',
      })
    })
  })

  it('rejects malformed refund candidate and allocation identifiers safely', async () => {
    mutablePool.execute = async () => { throw new Error('database should not be called') }
    mutablePool.getConnection = async () => { throw new Error('connection should not be opened') }
    await withServer(async (baseUrl) => {
      const headers = { origin: 'http://frontend.test', 'content-type': 'application/json' }
      const candidates = await fetch(`${baseUrl}/transactions/not-a-uuid/transfer-candidates`, { method: 'POST', headers })
      assert.equal(candidates.status, 404)
      const allocations = await fetch(`${baseUrl}/transactions/not-a-uuid/allocations`, { method: 'GET' })
      assert.equal(allocations.status, 404)
    })
  })
})

after(() => {
  mutablePool.execute = originalExecute
  mutablePool.getConnection = originalGetConnection
})
