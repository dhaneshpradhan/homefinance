import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { once } from 'node:events'
import express from 'express'
import { safeRequestErrorHandler } from '../src/request-error-handler.ts'

async function requestError(error: unknown) {
  const app = express()
  app.get('/', (_request, _response, next) => next(error))
  app.use(safeRequestErrorHandler)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/`)
    return { status: response.status, body: await response.json() }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((closeError) => closeError ? reject(closeError) : resolve()))
  }
}

describe('safe API error responses', () => {
  it('does not expose internal exception messages or stack details', async () => {
    assert.deepEqual(await requestError(new Error('database password and SQL detail')), {
      status: 500, body: { error: 'Internal server error' },
    })
  })

  it('returns bounded client errors including the request body size limit', async () => {
    assert.deepEqual(await requestError(Object.assign(new Error('private body parser detail'), { status: 413 })), {
      status: 413, body: { error: 'Request payload is too large' },
    })
    assert.deepEqual(await requestError(Object.assign(new Error('private parse detail'), { status: 400 })), {
      status: 400, body: { error: 'Request could not be processed' },
    })
  })
})
