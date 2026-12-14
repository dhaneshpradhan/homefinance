import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { once } from 'node:events'
import express from 'express'
import { securityHeaders } from '../src/security-headers.ts'

const originalNodeEnv = process.env.NODE_ENV

async function requestHeaders() {
  const app = express()
  app.use(securityHeaders)
  app.get('/', (_request, response) => response.json({ status: 'ok' }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  try { return await fetch(`http://127.0.0.1:${address.port}/`) }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) }
}

describe('API security headers', () => {
  it('sets restrictive browser headers and omits HSTS in local development', async () => {
    process.env.NODE_ENV = 'development'
    const response = await requestHeaders()
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(response.headers.get('x-frame-options'), 'DENY')
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(response.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()')
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin')
    assert.equal(response.headers.get('strict-transport-security'), null)
  })

  it('sets HSTS in production without applying it to sibling subdomains', async () => {
    process.env.NODE_ENV = 'production'
    const response = await requestHeaders()
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000')
    assert.equal(response.headers.get('strict-transport-security')?.includes('includeSubDomains'), false)
  })
})

after(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = originalNodeEnv
})
