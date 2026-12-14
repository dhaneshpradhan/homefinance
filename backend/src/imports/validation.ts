import { createHash } from 'node:crypto'

export type ImportTransaction = {
  sourceRowKey: string
  page: number
  rowNumber: number
  date: string
  description: string
  amountMinor: number
  categoryId: string | null
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const hashPattern = /^[a-f0-9]{64}$/i
export const currencyPattern = /^[A-Z]{3}$/

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
}

export function normalizedFingerprint(row: Pick<ImportTransaction, 'date' | 'description' | 'amountMinor'>): string {
  const canonical = `${row.date}|${row.description.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()}|${row.amountMinor}`
  return createHash('sha256').update(canonical).digest('hex')
}

export function parseRows(value: unknown): ImportTransaction[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 1000) return null
  const rows: ImportTransaction[] = []
  const keys = new Set<string>()
  for (const valueRow of value) {
    if (!valueRow || typeof valueRow !== 'object') return null
    const row = valueRow as Record<string, unknown>
    const page = row.page
    const rowNumber = row.rowNumber
    const date = row.date
    const description = typeof row.description === 'string' ? row.description.trim() : ''
    const amountMinor = row.amountMinor
    const categoryId = row.categoryId === undefined || row.categoryId === null ? null : row.categoryId
    if (!Number.isSafeInteger(page) || Number(page) < 1 || Number(page) > 30
      || !Number.isSafeInteger(rowNumber) || Number(rowNumber) < 1 || Number(rowNumber) > 10000
      || !validDate(date) || !description || description.length > 500
      || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(description)
      || !Number.isSafeInteger(amountMinor) || Math.abs(Number(amountMinor)) > 9_000_000_000_000) return null
    if (categoryId !== null && (typeof categoryId !== 'string' || !uuidPattern.test(categoryId))) return null
    const sourceRowKey = `p${page}-r${rowNumber}`
    if (keys.has(sourceRowKey)) return null
    keys.add(sourceRowKey)
    rows.push({ sourceRowKey, page: Number(page), rowNumber: Number(rowNumber), date, description, amountMinor: Number(amountMinor), categoryId })
  }
  return rows
}
