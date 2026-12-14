type AuthErrorResponse = { message?: string; error?: string | { message?: string } }

export async function responseError(response: Response, fallback: string): Promise<string> {
  const data = await response.json().catch(() => null) as AuthErrorResponse | null
  return data?.message ?? (typeof data?.error === 'string' ? data.error : data?.error?.message) ?? fallback
}

export async function getCurrentUser(): Promise<{ twoFactorEnabled?: boolean; email?: string; name?: string } | null> {
  const response = await fetch('/api/auth/get-session', { credentials: 'include' })
  if (!response.ok) return null
  const data = await response.json().catch(() => null) as { user?: { twoFactorEnabled?: boolean; email?: string; name?: string } } | null
  return data?.user ?? null
}

export function invitationRoute(token: string): string | null {
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? '/accept-invitation' : null
}

export function safeNextRoute(value: string | null): string {
  return value === '/onboarding/household' || value === '/accept-invitation' ? value : '/overview'
}

export function inputAmount(amountMinor: number | null): string {
  if (amountMinor === null) return ''
  const absolute = Math.abs(amountMinor)
  return `${amountMinor < 0 ? '-' : ''}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`
}

export function parseInputAmount(value: string): number | null {
  const normalized = value.trim().replace(/,/g, '')
  const match = /^(-?)(\d+)(?:\.(\d{0,2}))?$/.exec(normalized)
  if (!match) return null
  const minor = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0') || '0')
  const signed = match[1] ? -minor : minor
  const number = Number(signed)
  return Number.isSafeInteger(number) ? number : null
}

export function importRowKey(row: { page: number; rowNumber: number }): string {
  return `p${row.page}-r${row.rowNumber}`
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function monthLabel(month: string, style: 'short' | 'long' = 'short'): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return new Intl.DateTimeFormat(undefined, { month: style, ...(style === 'short' ? {} : { year: 'numeric' }), timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, monthNumber - 1, 1)))
}
