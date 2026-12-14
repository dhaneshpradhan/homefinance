import { afterEach, describe, expect, it, vi } from 'vitest'

const pdfMock = vi.hoisted(() => ({ getDocument: vi.fn(), workerOptions: { workerSrc: '' } }))
vi.mock('pdfjs-dist', () => ({ getDocument: pdfMock.getDocument, GlobalWorkerOptions: pdfMock.workerOptions }))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/mock-pdf-worker.mjs' }))

import { parseStatementPdf } from './pdf'

function pdfBytes(): ArrayBuffer {
  const bytes = new Uint8Array(12)
  bytes.set(new TextEncoder().encode('%PDF-'))
  return bytes.buffer
}

function text(str: string, x: number, y: number) {
  return { str, width: Math.max(str.length * 4, 10), transform: [1, 0, 0, 1, x, y] }
}

function setDocument(items: unknown[], numPages = 1) {
  const page = { getTextContent: vi.fn().mockResolvedValue({ items }), cleanup: vi.fn() }
  const pdf = { numPages, getPage: vi.fn().mockResolvedValue(page) }
  const destroy = vi.fn().mockResolvedValue(undefined)
  pdfMock.getDocument.mockReturnValue({ promise: Promise.resolve(pdf), destroy })
  return { page, pdf, destroy }
}

afterEach(() => vi.clearAllMocks())

describe('parseStatementPdf', () => {
  it('rejects undersized, oversized, and non-PDF input before parsing', async () => {
    await expect(parseStatementPdf(new ArrayBuffer(5))).rejects.toThrow(/smaller than 10 MB/)
    const invalid = new Uint8Array(12)
    await expect(parseStatementPdf(invalid.buffer)).rejects.toThrow(/not a valid PDF/)
    expect(pdfMock.getDocument).not.toHaveBeenCalled()
  })

  it('extracts a row, period end, signed cents and totals, then destroys the PDF task', async () => {
    const { page, destroy } = setDocument([
      text('Opening / Closing Date 10/01/2026 - 10/31/2026', 10, 800),
      text('DATE', 10, 700), text('DESCRIPTION', 100, 700), text('AMOUNT', 400, 700),
      text('10/14', 10, 680), text('GROCERY STORE', 100, 680), text('-12.79', 400, 680),
      text('10/15', 10, 660), text('COFFEE SHOP', 100, 660), text('4.50', 400, 660),
    ])

    const result = await parseStatementPdf(pdfBytes())

    expect(result.periodEndDate).toBe('2026-10-31')
    expect(result.rows.map((row) => [row.date, row.description, row.amountMinor, row.issue])).toEqual([
      ['2026-10-14', 'GROCERY STORE', -1279, null],
      ['2026-10-15', 'COFFEE SHOP', 450, null],
    ])
    expect(result.signedTotalMinor).toBe(-829)
    expect(result.validCount).toBe(2)
    expect(page.cleanup).toHaveBeenCalledOnce()
    expect(destroy).toHaveBeenCalledOnce()
  })

  it('uses fallback period date, flags repeated rows and warns when the statement period is missing', async () => {
    setDocument([
      text('DATE', 10, 700), text('DESCRIPTION', 100, 700), text('AMOUNT', 400, 700),
      text('12/29', 10, 680), text('MARKET', 100, 680), text('(1.00)', 400, 680),
      text('12/29', 10, 660), text('MARKET', 100, 660), text('(1.00)', 400, 660),
    ])

    const result = await parseStatementPdf(pdfBytes(), '2026-01-03')

    expect(result.rows.map((row) => row.date)).toEqual(['2025-12-29', '2025-12-29'])
    expect(result.repeatedCount).toBe(1)
    expect(result.rows[1].repeatedInFile).toBe(true)
    expect(result.warnings).toEqual([])
  })

  it('warns when the statement period is missing and transaction dates need a year', async () => {
    setDocument([
      text('DATE', 10, 700), text('DESCRIPTION', 100, 700), text('AMOUNT', 400, 700),
      text('12/29', 10, 680), text('MARKET', 100, 680), text('-1.00', 400, 680),
    ])
    const result = await parseStatementPdf(pdfBytes())
    expect(result.rows[0].date).toBeNull()
    expect(result.warnings[0]).toMatch(/period was not detected/)
  })

  it('reports unsupported scanned PDFs and PDFs without transaction tables', async () => {
    setDocument([])
    await expect(parseStatementPdf(pdfBytes())).rejects.toThrow(/no selectable text/)

    setDocument([text('A text-based statement, but no table', 20, 700)])
    await expect(parseStatementPdf(pdfBytes())).rejects.toThrow(/transaction table was not found/)
  })

  it('rejects a statement with more than 30 pages', async () => {
    setDocument([text('DATE DESCRIPTION AMOUNT', 20, 700)], 31)
    await expect(parseStatementPdf(pdfBytes())).rejects.toThrow(/more than 30 pages/)
  })
})
