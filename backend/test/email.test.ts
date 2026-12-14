import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { EmailDeliveryError, isEmailDeliveryConfigured, sendHouseholdInvitation, sendVerificationEmail } from '../src/email/brevo.ts'

const originalFetch = globalThis.fetch
const originalEnv = {
  BREVO_API_KEY: process.env.BREVO_API_KEY,
  EMAIL_FROM_ADDRESS: process.env.EMAIL_FROM_ADDRESS,
  EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME,
}

function configureEmail() {
  process.env.BREVO_API_KEY = 'test-api-key'
  process.env.EMAIL_FROM_ADDRESS = 'homefinance@example.test'
  process.env.EMAIL_FROM_NAME = 'Home Finance'
}

afterEach(() => {
  globalThis.fetch = originalFetch
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('Brevo email delivery', () => {
  it('reports configuration only when API key and sender are both present', () => {
    delete process.env.BREVO_API_KEY
    delete process.env.EMAIL_FROM_ADDRESS
    assert.equal(isEmailDeliveryConfigured(), false)
    process.env.BREVO_API_KEY = 'key'
    assert.equal(isEmailDeliveryConfigured(), false)
    process.env.EMAIL_FROM_ADDRESS = 'sender@example.test'
    assert.equal(isEmailDeliveryConfigured(), true)
  })

  it('sends a household invitation with escaped HTML and plain text', async () => {
    configureEmail()
    let request: RequestInit | undefined
    globalThis.fetch = (async (_input: URL | RequestInfo, init?: RequestInit) => {
      request = init
      return new Response(null, { status: 201 })
    }) as typeof fetch

    await sendHouseholdInvitation('person@example.test', '<Home & Family>', 'https://example.test/invite?a=1&b=2')

    assert.equal(request?.method, 'POST')
    assert.equal((request?.headers as Record<string, string>)['api-key'], 'test-api-key')
    const body = JSON.parse(String(request?.body))
    assert.equal(body.to[0].email, 'person@example.test')
    assert.match(body.htmlContent, /&lt;Home &amp; Family&gt;/)
    assert.match(body.htmlContent, /a=1&amp;b=2/)
    assert.match(body.textContent, /<Home & Family>/)
  })

  it('sends a verification link in the email body', async () => {
    configureEmail()
    let body = ''
    globalThis.fetch = (async (_input: URL | RequestInfo, init?: RequestInit) => {
      body = String(init?.body)
      return new Response(null, { status: 201 })
    }) as typeof fetch
    await sendVerificationEmail('person@example.test', 'https://example.test/verify?token=abc')
    assert.match(body, /Verify your HomeFinance email/)
    assert.match(body, /token=abc/)
  })

  it('fails with a generic error when configuration is missing or Brevo rejects the request', async () => {
    delete process.env.BREVO_API_KEY
    delete process.env.EMAIL_FROM_ADDRESS
    await assert.rejects(sendVerificationEmail('person@example.test', 'https://example.test/verify'), EmailDeliveryError)

    configureEmail()
    globalThis.fetch = (async () => new Response('private provider detail', { status: 401 })) as typeof fetch
    await assert.rejects(sendVerificationEmail('person@example.test', 'https://example.test/verify'), EmailDeliveryError)
  })

  it('does not expose transport failures or recipient data', async () => {
    configureEmail()
    globalThis.fetch = (async () => { throw new Error('private transport detail') }) as typeof fetch
    await assert.rejects(sendVerificationEmail('sensitive@example.test', 'https://example.test/secret'), (error: Error) => {
      assert.ok(error instanceof EmailDeliveryError)
      assert.equal(error.message.includes('sensitive@example.test'), false)
      return true
    })
  })
})
