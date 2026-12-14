import assert from 'node:assert/strict'
import { after, beforeEach } from 'node:test'
import { describe, it } from 'node:test'
import { once } from 'node:events'
import express from 'express'

process.env.DB_HOST = '127.0.0.1'
process.env.DB_NAME = 'homefinance_test'
process.env.DB_USER = 'homefinance_test'
process.env.DB_PASSWORD = 'test-only-not-a-real-password'
process.env.BETTER_AUTH_SECRET = 'test-only-secret-that-is-long-enough-for-better-auth'
process.env.FRONTEND_ORIGIN = 'http://frontend.test'

const { auth } = await import('../src/auth/auth.ts')
const { householdApiRouter } = await import('../src/households/routes.ts')
const { getDatabasePool } = await import('../src/db/pool.ts')
const mutableAuth = auth as unknown as { api: { getSession: (...args: unknown[]) => Promise<unknown> } }
type ConnectionMock = {
  beginTransaction: () => Promise<void>
  execute: (sql: string, values?: unknown[]) => Promise<[unknown, unknown]>
  commit: () => Promise<void>
  rollback: () => Promise<void>
  release: () => void
}
const mutablePool = getDatabasePool() as unknown as {
  execute: (sql: string, values?: unknown[]) => Promise<[unknown, unknown]>
  getConnection: () => Promise<ConnectionMock>
}
const originalGetSession = mutableAuth.api.getSession
const originalExecute = mutablePool.execute
const originalGetConnection = mutablePool.getConnection
const householdId = '33333333-3333-4333-8333-333333333333'
const ownerId = '11111111-1111-4111-8111-111111111111'
const memberId = '22222222-2222-4222-8222-222222222222'
const ownerSession = { user: { id: ownerId, email: 'owner@example.test', emailVerified: true, twoFactorEnabled: true } }

function connectionMock(run: (sql: string, values?: unknown[]) => Promise<[unknown, unknown]>) {
  const calls: { sql: string; values?: unknown[] }[] = []
  let commits = 0
  let rollbacks = 0
  let releases = 0
  const connection: ConnectionMock = {
    beginTransaction: async () => {},
    execute: async (sql, values) => { calls.push({ sql, values }); return run(sql, values) },
    commit: async () => { commits += 1 },
    rollback: async () => { rollbacks += 1 },
    release: () => { releases += 1 },
  }
  return { connection, calls, get commits() { return commits }, get rollbacks() { return rollbacks }, get releases() { return releases } }
}

async function withServer(action: (baseUrl: string) => Promise<void>) {
  const app = express()
  app.use(express.json())
  app.use('/api', householdApiRouter)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  try { await action(`http://127.0.0.1:${address.port}/api/households/${householdId}/members`) }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) }
}

beforeEach(() => { mutableAuth.api.getSession = async () => ownerSession })

describe('owner household-member removal', () => {
  it('removes an active member in one transaction and records a minimal audit event', async () => {
    const membershipQueries: unknown[][] = []
    mutablePool.execute = async (sql, values) => {
      assert.match(sql, /membership_status = 'active'/)
      membershipQueries.push(values ?? [])
      return [[{ householdId, role: 'owner' }], []]
    }
    const mock = connectionMock(async (sql) => {
      if (sql.includes('SELECT owner_user_id')) return [[{ ownerUserId: ownerId }], []]
      if (sql.includes('SELECT membership_status')) return [[{ membershipStatus: 'active' }], []]
      return [{ affectedRows: 1 }, []]
    })
    mutablePool.getConnection = async () => mock.connection
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${memberId}`, {
        method: 'DELETE', headers: { origin: 'http://frontend.test' },
      })
      assert.equal(response.status, 204)
      assert.equal(await response.text(), '')
      assert.deepEqual(membershipQueries[0], [householdId, ownerId])
      const update = mock.calls.find(({ sql }) => sql.includes("SET membership_status = 'removed'"))
      assert.ok(update)
      assert.deepEqual(update.values, [householdId, memberId])
      const audit = mock.calls.find(({ sql }) => sql.includes("'household.member.removed'"))
      assert.deepEqual(audit?.values, [householdId, ownerId, memberId])
      assert.equal(mock.commits, 1)
      assert.equal(mock.rollbacks, 0)
      assert.equal(mock.releases, 1)

      // The removed user's current login remains valid for other households,
      // but the active-membership guard must deny this household immediately.
      mutableAuth.api.getSession = async () => ({
        user: { id: memberId, email: 'member@example.test', emailVerified: true, twoFactorEnabled: true },
      })
      mutablePool.execute = async (sql) => {
        assert.match(sql, /membership_status = 'active'/)
        return [[], []]
      }
      const denied = await fetch(baseUrl)
      assert.equal(denied.status, 404)
      assert.deepEqual(await denied.json(), { error: 'Household not found' })
    })
  })

  it('denies member roles and cross-origin removal before opening a write connection', async () => {
    mutablePool.getConnection = async () => { throw new Error('connection must not be opened') }
    mutablePool.execute = async () => [[{ householdId, role: 'member' }], []]
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${memberId}`, {
        method: 'DELETE', headers: { origin: 'http://frontend.test' },
      })
      assert.equal(response.status, 403)
      assert.deepEqual(await response.json(), { error: 'Household owner access is required' })
    })

    mutablePool.execute = async () => [[{ householdId, role: 'owner' }], []]
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${memberId}`, {
        method: 'DELETE', headers: { origin: 'https://untrusted.test' },
      })
      assert.equal(response.status, 403)
      assert.deepEqual(await response.json(), { error: 'Request origin is not allowed' })
    })
  })

  it('prevents removing the owner and hides absent or already-removed members', async () => {
    mutablePool.execute = async () => [[{ householdId, role: 'owner' }], []]
    const ownerAttempt = connectionMock(async (sql) => {
      if (sql.includes('SELECT owner_user_id')) return [[{ ownerUserId: ownerId }], []]
      throw new Error('owner must not be looked up as a removable member')
    })
    mutablePool.getConnection = async () => ownerAttempt.connection
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${ownerId}`, { method: 'DELETE', headers: { origin: 'http://frontend.test' } })
      assert.equal(response.status, 409)
      assert.match((await response.json()).error, /ownership transfer is not available/i)
      assert.equal(ownerAttempt.rollbacks, 1)
      assert.equal(ownerAttempt.commits, 0)
    })

    const inactiveAttempt = connectionMock(async (sql) => {
      if (sql.includes('SELECT owner_user_id')) return [[{ ownerUserId: ownerId }], []]
      if (sql.includes('SELECT membership_status')) return [[{ membershipStatus: 'removed' }], []]
      throw new Error('inactive membership must not be updated')
    })
    mutablePool.getConnection = async () => inactiveAttempt.connection
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${memberId}`, { method: 'DELETE', headers: { origin: 'http://frontend.test' } })
      assert.equal(response.status, 404)
      assert.deepEqual(await response.json(), { error: 'Active household member not found' })
      assert.equal(inactiveAttempt.rollbacks, 1)
      assert.equal(inactiveAttempt.commits, 0)
    })
  })

  it('rolls back on database errors and returns a generic response', async () => {
    mutablePool.execute = async () => [[{ householdId, role: 'owner' }], []]
    const failed = connectionMock(async () => { throw new Error('private SQL error') })
    mutablePool.getConnection = async () => failed.connection
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${memberId}`, { method: 'DELETE', headers: { origin: 'http://frontend.test' } })
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), { error: 'Household member could not be removed' })
      assert.equal(failed.rollbacks, 1)
      assert.equal(failed.commits, 0)
      assert.equal(failed.releases, 1)
    })
  })
})

after(() => {
  mutableAuth.api.getSession = originalGetSession
  mutablePool.execute = originalExecute
  mutablePool.getConnection = originalGetConnection
})
