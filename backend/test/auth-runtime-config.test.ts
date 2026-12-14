import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getAuthRuntimeConfig } from '../src/auth/runtime-config.ts'

describe('authentication production configuration', () => {
  it('keeps localhost defaults for development without enabling secure-cookie production mode', () => {
    assert.deepEqual(getAuthRuntimeConfig({ NODE_ENV: 'development' }), {
      baseURL: 'http://localhost:3001',
      frontendOrigin: 'http://localhost:5173',
      useSecureCookies: false,
    })
  })

  it('requires HTTPS URLs and secure cookies in production', () => {
    assert.deepEqual(getAuthRuntimeConfig({
      NODE_ENV: 'production',
      BETTER_AUTH_URL: 'https://finance.dhanesh.org',
      FRONTEND_ORIGIN: 'https://finance.dhanesh.org',
    }), {
      baseURL: 'https://finance.dhanesh.org',
      frontendOrigin: 'https://finance.dhanesh.org',
      useSecureCookies: true,
    })
    assert.throws(() => getAuthRuntimeConfig({ NODE_ENV: 'production' }), /BETTER_AUTH_URL must use HTTPS/)
    assert.throws(() => getAuthRuntimeConfig({
      NODE_ENV: 'production', BETTER_AUTH_URL: 'https://finance.dhanesh.org',
    }), /FRONTEND_ORIGIN must use HTTPS/)
    assert.throws(() => getAuthRuntimeConfig({
      NODE_ENV: 'production', BETTER_AUTH_URL: 'http://finance.dhanesh.org',
      FRONTEND_ORIGIN: 'https://finance.dhanesh.org',
    }), /BETTER_AUTH_URL must use HTTPS/)
  })
})
