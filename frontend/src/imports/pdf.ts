import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = pdfWorkerUrl

export type ExtractedStatementRow = {
  page: number
  rowNumber: number
  date: string | null
  description: string
  amountMinor: number | null
  repeatedInFile: boolean
  issue: string | null
}

export type StatementPreview = {
  periodEndDate: string | null
  currency: string | null
  rows: ExtractedStatementRow[]
  rowCount: number
  validCount: number
  issueCount: number
  repeatedCount: number
  skippedCount: number
  signedTotalMinor: number
  warnings: string[]
}

type PositionedText = { text: string; x: number; y: number; width: number }
type TextLine = { y: number; items: PositionedText[] }
type TextItemLike = { str: string; transform: ArrayLike<number>; width: number }

function isTextItem(item: unknown): item is TextItemLike {
  return typeof item === 'object' && item !== null && 'str' in item && typeof item.str === 'string' && 'transform' in item && Array.isArray(item.transform)
}

function makeLines(items: unknown[]): TextLine[] {
  const positioned = items.filter(isTextItem).map((item) => ({
    text: item.str,
    x: item.transform[4],
    y: item.transform[5],
    width: item.width,
  })).filter((item) => item.text.trim())
  positioned.sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: TextLine[] = []
  for (const item of positioned) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.25)
    if (!line) {
      line = { y: item.y, items: [] }
      lines.push(line)
    }
    line.items.push(item)
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x)
  return lines.sort((a, b) => b.y - a.y)
}

function lineText(line: TextLine): string {
  return line.items.map((item) => item.text.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

function monthNumber(value: string): number {
  return ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
    .indexOf(value.slice(0, 3).toLowerCase()) + 1
}

function validIso(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function findPeriodEndDate(text: string): string | null {
  const parseFullDate = (value: string): string | null => {
    const numeric = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|20\d{2})$/.exec(value.trim())
    if (numeric) {
      const rawYear = Number(numeric[3])
      return validIso(rawYear < 100 ? 2000 + rawYear : rawYear, Number(numeric[1]), Number(numeric[2]))
    }
    const named = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(20\d{2})$/i.exec(value.trim())
    return named ? validIso(Number(named[3]), monthNumber(named[1]), Number(named[2])) : null
  }
  const statementRange = /(?:opening\s*\/\s*closing|open\s+to\s+close)\s+date\s*:?\s*((?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+20\d{2})\s*(?:-|–|to)\s*((?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+20\d{2})/i.exec(text)
  if (statementRange) {
    const start = parseFullDate(statementRange[1])
    const end = parseFullDate(statementRange[2])
    if (start && end) return end >= start ? end : start
  }
  const dates: string[] = []
  const named = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}),?\s+(20\d{2})\b/gi
  for (const match of text.matchAll(named)) {
    const date = validIso(Number(match[3]), monthNumber(match[1]), Number(match[2]))
    if (date) dates.push(date)
  }
  const numeric = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2}|20\d{2})\b/g
  for (const match of text.matchAll(numeric)) {
    const rawYear = Number(match[3])
    const date = validIso(rawYear < 100 ? 2000 + rawYear : rawYear, Number(match[1]), Number(match[2]))
    if (date) dates.push(date)
  }
  return dates.sort().at(-1) ?? null
}

function transactionDate(raw: string, periodEndDate: string | null): string | null {
  const text = raw.trim().replace(/\s+/g, ' ')
  const namedFull = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(20\d{2})$/i.exec(text)
  if (namedFull) return validIso(Number(namedFull[3]), monthNumber(namedFull[1]), Number(namedFull[2]))
  const numericFull = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|20\d{2})$/.exec(text)
  if (numericFull) {
    const rawYear = Number(numericFull[3])
    const year = rawYear < 100 ? 2000 + rawYear : rawYear
    return validIso(year, Number(numericFull[1]), Number(numericFull[2]))
  }
  if (!periodEndDate) return null
  const endYear = Number(periodEndDate.slice(0, 4))
  const endMonth = Number(periodEndDate.slice(5, 7))
  const namedShort = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})$/i.exec(text)
  if (namedShort) {
    const month = monthNumber(namedShort[1])
    return validIso(month > endMonth ? endYear - 1 : endYear, month, Number(namedShort[2]))
  }
  const numericShort = /^(\d{1,2})[/-](\d{1,2})$/.exec(text)
  if (numericShort) {
    const month = Number(numericShort[1])
    return validIso(month > endMonth ? endYear - 1 : endYear, month, Number(numericShort[2]))
  }
  return null
}

function amountMinor(raw: string): number | null {
  let text = raw.trim().replace(/[,$€£¥₹\s]/g, '').replace(/−/g, '-')
  if (!text) return null
  let negative = false
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true
    text = text.slice(1, -1)
  }
  if (text.startsWith('-')) {
    negative = true
    text = text.slice(1)
  } else if (text.startsWith('+')) text = text.slice(1)
  const match = /^(\d+)?(?:\.(\d{1,2}))?$/.exec(text)
  if (!match || (!match[1] && !match[2])) return null
  const cents = BigInt(match[1] || '0') * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0')
  const amount = Number(negative ? -cents : cents)
  return Number.isSafeInteger(amount) ? amount : null
}

function findColumn(line: TextLine, pattern: RegExp): PositionedText | null {
  return line.items.find((item) => pattern.test(item.text.trim().replace(/\s+/g, ' '))) ?? null
}

function parsePageRows(lines: TextLine[], page: number, periodEndDate: string | null): {
  rows: ExtractedStatementRow[]
  skippedCount: number
  foundTable: boolean
} {
  const singleLineHeaderIndex = lines.findIndex((line) => {
    const text = lineText(line).toUpperCase()
    return /\bDATE\b/.test(text)
      && /DESCRIPTION|TRANSACTION|PURCHASES|PAYMENTS\s+AND\s+CREDITS/.test(text)
      && /\bAMOUNT\b/.test(text)
  })
  const splitHeaderIndex = lines.findIndex((line, index) => {
    const firstLine = lineText(line).toUpperCase()
    const secondLine = lineText(lines[index + 1] ?? { y: 0, items: [] }).toUpperCase()
    return /\bDATE\s+OF\b/.test(firstLine)
      && /\bTRANSACTION\b/.test(secondLine)
      && /DESCRIPTION|MERCHANT NAME/.test(secondLine)
      && /\$?\s*AMOUNT/.test(secondLine)
  })
  const splitHeader = singleLineHeaderIndex < 0 && splitHeaderIndex >= 0
  const headerIndex = splitHeader ? splitHeaderIndex : singleLineHeaderIndex
  if (headerIndex < 0) return { rows: [], skippedCount: 0, foundTable: false }
  const header = lines[headerIndex + (splitHeader ? 1 : 0)]
  const dateHeader = splitHeader
    ? findColumn(lines[headerIndex], /DATE\s+OF/i)
    : findColumn(header, /^DATE$/i)
  // Some card statements label transaction sections by type instead of using
  // a generic DESCRIPTION or TRANSACTION column heading.
  const descriptionHeader = findColumn(header, splitHeader
    ? /DESCRIPTION|MERCHANT NAME/i
    : /DESCRIPTION|TRANSACTION|PURCHASES|PAYMENTS\s+AND\s+CREDITS/i)
  const amountHeader = findColumn(header, /\$?\s*AMOUNT/i)
  const balanceHeader = findColumn(header, /^BALANCE$/i)
  const categoryHeader = findColumn(header, /^CATEGORY$/i)
  if (!dateHeader || !descriptionHeader || !amountHeader) return { rows: [], skippedCount: 0, foundTable: false }
  const descriptionEnd = categoryHeader?.x ?? amountHeader.x - 45
  // Some card issuers center the long merchant heading over the column, while
  // row text begins much farther left. For the two-line "Date of Transaction"
  // header, use the gap after the date column as the merchant-text boundary.
  const descriptionStart = splitHeader ? dateHeader.x + 58 : descriptionHeader.x - 4
  const amountStart = categoryHeader ? categoryHeader.x + 20 : amountHeader.x - 45
  const amountEnd = balanceHeader?.x ?? Number.POSITIVE_INFINITY
  const rows: ExtractedStatementRow[] = []
  let skippedCount = 0
  let rowNumber = 0
  let activeRow: ExtractedStatementRow | null = null
  const datePattern = /^(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:,?\s+20\d{2})?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)$/i

  for (const line of lines.slice(headerIndex + (splitHeader ? 2 : 1))) {
    const text = lineText(line)
    if (/^ending balance\b/i.test(text) || /^closing balance\b/i.test(text)) {
      if (activeRow) rows.push(activeRow)
      activeRow = null
      continue
    }
    const dateItem = line.items.find((item) => item.x < descriptionStart && datePattern.test(item.text.trim()))
    if (dateItem) {
      rowNumber += 1
      if (activeRow) rows.push(activeRow)
      const rawDate = dateItem.text.trim()
      const date = transactionDate(rawDate, periodEndDate)
      const description = line.items
        .filter((item) => item.x >= descriptionStart && item.x < descriptionEnd - 3)
        .map((item) => item.text.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
      const amountText = line.items
        .filter((item) => item.x >= amountStart && item.x < amountEnd - 20)
        .map((item) => item.text.trim()).filter(Boolean).join('')
      const amount = amountMinor(amountText)
      if (/^(opening|beginning|closing|ending) balance$/i.test(description)) {
        skippedCount += 1
        activeRow = null
        continue
      }
      const issue = !date
        ? periodEndDate ? 'Transaction date could not be read.' : 'Statement end date is needed to determine the transaction year.'
        : !description ? 'Transaction description could not be read.'
          : amount === null ? 'No transaction amount was detected in this statement row.' : null
      activeRow = { page, rowNumber, date, description, amountMinor: amount, repeatedInFile: false, issue }
    } else if (activeRow && !activeRow.issue && line.items.some((item) => item.x >= descriptionStart && item.x < descriptionEnd - 3)) {
      const continuation = line.items
        .filter((item) => item.x >= descriptionStart && item.x < descriptionEnd - 3)
        .map((item) => item.text.trim()).filter(Boolean).join(' ').trim()
      if (continuation && !/^(beginning|ending|opening|closing) balance$/i.test(continuation)) {
        activeRow.description = `${activeRow.description} ${continuation}`.trim().slice(0, 500)
      }
    }
  }
  if (activeRow) rows.push(activeRow)
  return { rows, skippedCount, foundTable: true }
}

export async function parseStatementPdf(data: ArrayBuffer, fallbackPeriodEndDate: string | null = null): Promise<StatementPreview> {
  if (data.byteLength < 8 || data.byteLength > 10 * 1024 * 1024) throw new Error('Choose a PDF statement smaller than 10 MB.')
  const bytes = new Uint8Array(data)
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error('The selected file is not a valid PDF.')
  // Use the patched PDF.js release, disable XFA, and extract text only. This
  // code never creates a PDF viewer or annotation layer that could run scripts.
  const loadingTask = getDocument({ data: bytes, enableXfa: false, stopAtErrors: true })
  try {
    const pdf = await loadingTask.promise
    if (pdf.numPages > 30) throw new Error('The statement has more than 30 pages. Split it into smaller files and try again.')
    const allLines: TextLine[][] = []
    const documentText: string[] = []
    let extractedCharacters = 0
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      const lines = makeLines(content.items)
      const text = lines.map(lineText).join('\n')
      extractedCharacters += text.length
      if (extractedCharacters > 1_000_000) throw new Error('The statement contains too much text to preview safely.')
      documentText.push(text)
      allLines.push(lines)
      page.cleanup()
    }
    const periodEndDate = findPeriodEndDate(documentText[0] ?? '') ?? fallbackPeriodEndDate
    const warnings: string[] = []
    if (!extractedCharacters) throw new Error('This PDF has no selectable text. Scanned statements are not supported yet.')
    const parsedPages = allLines.map((lines, index) => parsePageRows(lines, index + 1, periodEndDate))
    const transactionPages = parsedPages.filter((result) => result.foundTable)
    if (!transactionPages.length) throw new Error('A supported transaction table was not found in this PDF.')
    const rows = transactionPages.flatMap((result) => result.rows)
    const skippedCount = parsedPages.reduce((count, result) => count + result.skippedCount, 0)
    if (rows.length === 0) throw new Error('No transaction rows could be extracted. Check that this statement layout is supported.')
    const seen = new Set<string>()
    let validCount = 0
    let issueCount = 0
    let repeatedCount = 0
    let signedTotalMinor = 0
    for (const row of rows) {
      const fingerprint = row.date && row.description && row.amountMinor !== null
        ? `${row.date}|${row.description.toLowerCase()}|${row.amountMinor}`
        : ''
      row.repeatedInFile = Boolean(fingerprint && seen.has(fingerprint))
      if (fingerprint) seen.add(fingerprint)
      if (row.repeatedInFile) repeatedCount += 1
      if (row.issue) issueCount += 1
      else {
        validCount += 1
        signedTotalMinor += row.amountMinor ?? 0
      }
    }
    if (!periodEndDate) warnings.push('The statement period was not detected. Choose its end date before importing yearless transaction dates.')
    if (skippedCount) warnings.push(`${skippedCount} opening or closing balance rows were excluded from the transaction preview.`)
    return {
      periodEndDate,
      currency: null,
      rows,
      rowCount: rows.length,
      validCount,
      issueCount,
      repeatedCount,
      skippedCount,
      signedTotalMinor,
      warnings,
    }
  } catch (error) {
    if (error instanceof Error && /PDF|statement|transaction|scanned|pages|text/i.test(error.message)) throw error
    throw new Error('This statement could not be read. Try a text-based PDF statement.')
  } finally {
    await loadingTask.destroy()
  }
}
