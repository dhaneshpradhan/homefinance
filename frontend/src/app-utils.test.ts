import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getCurrentUser, importRowKey, inputAmount, invitationRoute, isIsoDate, monthLabel,
  parseInputAmount, responseError, safeNextRoute, sha256Hex,
} from './app-utils'

afterEach(() => vi.restoreAllMocks())

describe('application utility functions', () => {
  it('formats and parses signed currency amounts as exact minor units', () => {
    expect(inputAmount(null)).toBe('')
    expect(inputAmount(0)).toBe('0.00')
    expect(inputAmount(128)).toBe('1.28')
    expect(inputAmount(-7)).toBe('-0.07')
    expect(parseInputAmount(' 1,234.5 ')).toBe(123450)
    expect(parseInputAmount('-0.01')).toBe(-1)
    expect(parseInputAmount('9.')).toBe(900)
    for (const invalid of ['', 'abc', '.25', '1.234', '--1', '1e3', '- 1']) {
      expect(parseInputAmount(invalid), invalid).toBeNull()
    }
    expect(parseInputAmount('90071992547409.92')).toBeNull()
  })

  it('validates real ISO calendar dates, including leap years', () => {
    expect(isIsoDate('2024-02-29')).toBe(true)
    expect(isIsoDate('2025-02-29')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(isIsoDate('26-01-01')).toBe(false)
    expect(isIsoDate('2026-1-01')).toBe(false)
  })

  it('builds stable import row keys and formats months in UTC', () => {
    expect(importRowKey({ page: 2, rowNumber: 17 })).toBe('p2-r17')
    expect(monthLabel('2026-01')).toMatch(/Jan/)
    expect(monthLabel('2026-01', 'long')).toMatch(/January.*2026/)
  })

  it('allows only the supported local next routes and valid invitation tokens', () => {
    expect(safeNextRoute('/accept-invitation')).toBe('/accept-invitation')
    expect(safeNextRoute('/onboarding/household')).toBe('/onboarding/household')
    for (const unsafe of [null, '/', '//attacker.test', 'https://attacker.test', '/household']) {
      expect(safeNextRoute(unsafe)).toBe('/overview')
    }
    expect(invitationRoute('a'.repeat(43))).toBe('/accept-invitation')
    expect(invitationRoute('a'.repeat(42))).toBeNull()
    expect(invitationRoute(`${'a'.repeat(42)}!`)).toBeNull()
  })

  it('reads response messages from supported error payload shapes and falls back safely', async () => {
    expect(await responseError(Response.json({ message: 'Message' }), 'Fallback')).toBe('Message')
    expect(await responseError(Response.json({ error: 'Error string' }), 'Fallback')).toBe('Error string')
    expect(await responseError(Response.json({ error: { message: 'Nested message' } }), 'Fallback')).toBe('Nested message')
    expect(await responseError(new Response('not json'), 'Fallback')).toBe('Fallback')
  })

  it('returns only available authenticated session data', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ user: { name: 'User', email: 'user@example.test', twoFactorEnabled: true } }))
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({}))
    await expect(getCurrentUser()).resolves.toEqual({ name: 'User', email: 'user@example.test', twoFactorEnabled: true })
    await expect(getCurrentUser()).resolves.toBeNull()
    await expect(getCurrentUser()).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[0][1]).toEqual({ credentials: 'include' })
  })

  it('returns a stable lowercase SHA-256 fingerprint', async () => {
    const bytes = new TextEncoder().encode('abc')
    await expect(sha256Hex(bytes.buffer)).resolves.toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})
