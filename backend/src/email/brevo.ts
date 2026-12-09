const BREVO_EMAIL_ENDPOINT = 'https://api.brevo.com/v3/smtp/email'

export class EmailDeliveryError extends Error {
  constructor() {
    super('Email could not be sent')
    this.name = 'EmailDeliveryError'
  }
}

export function isEmailDeliveryConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY?.trim() && process.env.EMAIL_FROM_ADDRESS?.trim())
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character)
}

async function sendEmail(to: string, subject: string, htmlContent: string, textContent: string): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY?.trim()
  const senderAddress = process.env.EMAIL_FROM_ADDRESS?.trim()
  if (!apiKey || !senderAddress) {
    console.warn('HomeFinance email not sent: email configuration is incomplete', {
      apiKeyConfigured: Boolean(apiKey),
      senderConfigured: Boolean(senderAddress),
    })
    throw new EmailDeliveryError()
  }
  try {
    const response = await fetch(BREVO_EMAIL_ENDPOINT, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: process.env.EMAIL_FROM_NAME?.trim() || 'HomeFinance', email: senderAddress },
        to: [{ email: to }], subject, htmlContent, textContent,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      // Status code is useful for setup debugging; never log request or provider response content.
      console.warn(`HomeFinance Brevo request was rejected (HTTP ${response.status})`)
      throw new EmailDeliveryError()
    }
  } catch (error) {
    if (!(error instanceof EmailDeliveryError)) {
      console.warn('HomeFinance Brevo request failed before acceptance', {
        errorType: error instanceof Error ? error.name : 'unknown',
      })
    }
    // Do not expose provider responses, recipient addresses, API keys, or bearer links.
    throw new EmailDeliveryError()
  }
}

export async function sendVerificationEmail(to: string, url: string): Promise<void> {
  const safeUrl = escapeHtml(url)
  await sendEmail(to, 'Verify your HomeFinance email',
    `<p>Verify your email address to finish setting up HomeFinance.</p><p><a href="${safeUrl}">Verify email</a></p><p>If you did not request this, you can ignore this message.</p>`,
    `Verify your HomeFinance email using this link: ${url}\n\nIf you did not request this, you can ignore this message.`)
}

export async function sendHouseholdInvitation(to: string, householdName: string, url: string): Promise<void> {
  const safeName = escapeHtml(householdName)
  const safeUrl = escapeHtml(url)
  await sendEmail(to, 'You are invited to join a HomeFinance household',
    `<p>You have been invited to join <strong>${safeName}</strong> on HomeFinance.</p><p><a href="${safeUrl}">Review and accept the invitation</a></p><p>This one-time link expires in seven days and is intended only for you. If you were not expecting it, you can ignore this message.</p>`,
    `You have been invited to join ${householdName} on HomeFinance.\n\nReview and accept the invitation: ${url}\n\nThis one-time link expires in seven days and is intended only for you. If you were not expecting it, you can ignore this message.`)
}
