import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { once } from 'node:events'
import express from 'express'

process.env.DB_HOST = '127.0.0.1'
process.env.DB_NAME = 'homefinance_test'
process.env.DB_USER = 'homefinance_test'
process.env.DB_PASSWORD = 'test-only-not-a-real-password'
process.env.BETTER_AUTH_SECRET = 'test-only-secret-that-is-long-enough-for-better-auth'
process.env.FRONTEND_ORIGIN = 'http://frontend.test'

const { auth } = await import('../src/auth/auth.ts')
const { requireAuthenticated, requireHouseholdMembership } = await import('../src/auth/middleware.ts')
const { getDatabasePool } = await import('../src/db/pool.ts')
const mutableAuth = auth as unknown as { api: { getSession: (...args: unknown[]) => Promise<unknown> } }
const mutablePool = getDatabasePool() as unknown as { execute: (...args: unknown[]) => Promise<[unknown, unknown]> }
const originalGetSession = mutableAuth.api.getSession
const originalExecute = mutablePool.execute

const session = {
  user: { id: 'member-1', email: 'member@example.test', emailVerified: true, twoFactorEnabled: true },
}

async function withServer(action: (baseUrl: string) => Promise<void>) {
  const app = express()
  app.use('/test/:householdId', requireAuthenticated, requireHouseholdMembership, (request, response) => {
    response.json({ context: request.householdContext })
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  try { await action(`http://127.0.0.1:${address.port}`) }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) }
}

describe('authentication and household membership guards', () => {
  it('requires a verified email and enabled second factor before database access', async () => {
    mutablePool.execute = async () => { throw new Error('database must not be queried') }
    for (const value of [null, { user: { ...session.user, emailVerified: false } }]) {
      mutableAuth.api.getSession = async () => value
      await withServer(async (baseUrl) => {
        const response = await fetch(`${baseUrl}/test/household-1`)
        assert.equal(response.status, 401)
        assert.deepEqual(await response.json(), { error: 'Authentication required' })
      })
    }

    mutableAuth.api.getSession = async () => ({ user: { ...session.user, twoFactorEnabled: false } })
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/test/household-1`)
      assert.equal(response.status, 403)
      assert.deepEqual(await response.json(), {
        error: 'Authenticator setup and verification are required', code: 'MFA_REQUIRED',
      })
    })
  })

  it('checks requested household membership for the authenticated user and attaches only the verified scope', async () => {
    mutableAuth.api.getSession = async () => session
    const calls: { sql: string; values?: unknown[] }[] = []
    mutablePool.execute = async (sql, values) => {
      calls.push({ sql: String(sql), values: values as unknown[] })
      return [[{ householdId: 'household-1', role: 'member' }], []]
    }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/test/household-1`)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), {
        context: { householdId: 'household-1', userId: 'member-1', role: 'member' },
      })
      assert.equal(calls.length, 1)
      assert.match(calls[0].sql, /membership_status = 'active'/)
      assert.deepEqual(calls[0].values, ['household-1', 'member-1'])
    })
  })

  it('returns the same not-found response for nonmembers and unknown households', async () => {
    mutableAuth.api.getSession = async () => session
    mutablePool.execute = async () => [[], []]
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/test/guessed-household`)
      assert.equal(response.status, 404)
      assert.deepEqual(await response.json(), { error: 'Household not found' })
    })
  })

  it('fails closed when session or membership services are unavailable', async () => {
    mutableAuth.api.getSession = async () => { throw new Error('private session-store detail') }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/test/household-1`)
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), { error: 'Authentication service unavailable' })
    })

    mutableAuth.api.getSession = async () => session
    mutablePool.execute = async () => { throw new Error('private database detail') }
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/test/household-1`)
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), { error: 'Household access service unavailable' })
    })
  })
})

before(() => {
  mutableAuth.api.getSession = async () => session
})

after(() => {
  mutableAuth.api.getSession = originalGetSession
  mutablePool.execute = originalExecute
})
