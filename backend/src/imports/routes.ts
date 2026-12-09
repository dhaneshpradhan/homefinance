import { createHash, randomUUID } from 'node:crypto'
import express, { type Request, type Response } from 'express'
import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import { getDatabasePool } from '../db/pool.js'

type ImportBatchRow = RowDataPacket & {
  id: string
  householdId: string
  accountId: string
  idempotencyKey: string
  sourceFileSha256: string
  statementEndDate: string | Date
  currency: string
  importedTransactionCount: number
  createdAt: string | Date
}

type ImportTransaction = {
  sourceRowKey: string
  page: number
  rowNumber: number
  date: string
  description: string
  amountMinor: number
  categoryId: string | null
}

type RequestRow = RowDataPacket & { normalizedFingerprint: string }

const router = express.Router()
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const hashPattern = /^[a-f0-9]{64}$/i
const currencyPattern = /^[A-Z]{3}$/

router.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store')
  response.set('Referrer-Policy', 'no-referrer')
  next()
})

router.get('/', async (request, response) => {
  const householdId = getHousehold(request, response)
  if (!householdId) return
  try {
    const [rows] = await getDatabasePool().execute<(RowDataPacket & {
      id: string
      accountId: string
      accountLabel: string
      statementEndDate: string | Date
      currency: string
      importedTransactionCount: number
      createdAt: string | Date
    })[]>(
      `SELECT b.id, b.account_id AS accountId, a.label AS accountLabel,
              b.statement_end_date AS statementEndDate, b.currency,
              b.imported_transaction_count AS importedTransactionCount,
              b.created_at AS createdAt
       FROM import_batches AS b
       INNER JOIN household_accounts AS a
         ON a.id = b.account_id AND a.household_id = b.household_id
       WHERE b.household_id = ?
       ORDER BY b.created_at DESC, b.id DESC`,
      [householdId],
    )
    return response.json({ imports: rows.map((row) => ({
      id: row.id,
      accountId: row.accountId,
      accountLabel: row.accountLabel,
      statementEndDate: typeof row.statementEndDate === 'string'
        ? row.statementEndDate.slice(0, 10)
        : row.statementEndDate.toISOString().slice(0, 10),
      currency: row.currency,
      importedTransactionCount: Number(row.importedTransactionCount),
      createdAt: row.createdAt,
    })) })
  } catch {
    return response.status(503).json({ error: 'Import history could not be loaded' })
  }
})

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
}

function normalizedFingerprint(row: Pick<ImportTransaction, 'date' | 'description' | 'amountMinor'>): string {
  const canonical = `${row.date}|${row.description.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()}|${row.amountMinor}`
  return createHash('sha256').update(canonical).digest('hex')
}

function parseRows(value: unknown): ImportTransaction[] | null {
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

function getHousehold(request: Request, response: Response): string | null {
  const householdId = request.householdContext?.householdId
  if (!householdId) {
    response.status(404).json({ error: 'Household not found' })
    return null
  }
  return householdId
}

function batchPayload(row: ImportBatchRow) {
  return {
    id: row.id,
    accountId: row.accountId,
    statementEndDate: typeof row.statementEndDate === 'string'
      ? row.statementEndDate.slice(0, 10)
      : row.statementEndDate.toISOString().slice(0, 10),
    currency: row.currency,
    importedTransactionCount: Number(row.importedTransactionCount),
    createdAt: row.createdAt,
  }
}

async function loadBatch(connection: PoolConnection, householdId: string, batchId: string) {
  const [batches] = await connection.execute<ImportBatchRow[]>(
    `SELECT id, household_id AS householdId, account_id AS accountId,
            idempotency_key AS idempotencyKey, source_file_sha256 AS sourceFileSha256,
            statement_end_date AS statementEndDate, currency,
            imported_transaction_count AS importedTransactionCount, created_at AS createdAt
     FROM import_batches WHERE id = ? AND household_id = ? LIMIT 1`,
    [batchId, householdId],
  )
  return batches[0] ?? null
}

router.post('/', async (request, response) => {
  const householdId = getHousehold(request, response)
  if (!householdId) return
  if (request.get('origin') !== (process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')) {
    return response.status(403).json({ error: 'Request origin is not allowed' })
  }
  const userId = request.householdContext?.userId
  const accountId = typeof request.body?.accountId === 'string' ? request.body.accountId : ''
  const idempotencyKey = typeof request.body?.idempotencyKey === 'string' ? request.body.idempotencyKey : ''
  const sourceFileSha256 = typeof request.body?.sourceFileSha256 === 'string' ? request.body.sourceFileSha256.toLowerCase() : ''
  const statementEndDate = request.body?.statementEndDate
  const currency = typeof request.body?.currency === 'string' ? request.body.currency.toUpperCase() : ''
  const rows = parseRows(request.body?.rows)
  const confirmedDuplicateRowKeys = new Set<string>(
    Array.isArray(request.body?.confirmedDuplicateRowKeys)
      ? request.body.confirmedDuplicateRowKeys.filter((key: unknown): key is string => typeof key === 'string')
      : [],
  )
  if (!userId || !uuidPattern.test(accountId) || !uuidPattern.test(idempotencyKey)
    || !hashPattern.test(sourceFileSha256) || !validDate(statementEndDate)
    || !currencyPattern.test(currency) || !rows) {
    return response.status(400).json({ error: 'Import details are invalid. Correct the selected rows and try again.' })
  }

  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [accounts] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM household_accounts
       WHERE id = ? AND household_id = ? AND archived_at IS NULL FOR UPDATE`,
      [accountId, householdId],
    )
    if (!accounts.length) {
      await connection.rollback()
      return response.status(404).json({ error: 'Household account not found' })
    }

    const [idempotentBatches] = await connection.execute<ImportBatchRow[]>(
      `SELECT id, household_id AS householdId, account_id AS accountId,
              idempotency_key AS idempotencyKey, source_file_sha256 AS sourceFileSha256,
              statement_end_date AS statementEndDate, currency,
              imported_transaction_count AS importedTransactionCount, created_at AS createdAt
       FROM import_batches WHERE household_id = ? AND idempotency_key = ? LIMIT 1`,
      [householdId, idempotencyKey],
    )
    if (idempotentBatches[0]) {
      await connection.rollback()
      if (idempotentBatches[0].sourceFileSha256.toLowerCase() !== sourceFileSha256
        || idempotentBatches[0].accountId !== accountId) {
        return response.status(409).json({ error: 'This import retry key was already used for different statement data.' })
      }
      return response.status(200).json({ batch: batchPayload(idempotentBatches[0]), alreadyImported: true })
    }

    const [sameFiles] = await connection.execute<ImportBatchRow[]>(
      `SELECT id, household_id AS householdId, account_id AS accountId,
              idempotency_key AS idempotencyKey, source_file_sha256 AS sourceFileSha256,
              statement_end_date AS statementEndDate, currency,
              imported_transaction_count AS importedTransactionCount, created_at AS createdAt
       FROM import_batches WHERE account_id = ? AND source_file_sha256 = ? LIMIT 1`,
      [accountId, sourceFileSha256],
    )
    if (sameFiles[0]) {
      await connection.rollback()
      return response.status(409).json({
        code: 'statement_already_imported',
        error: 'This exact statement was already imported for this account.',
        batchId: sameFiles[0].id,
      })
    }

    const selectedCategoryIds = [...new Set(rows.map((row) => row.categoryId).filter((id): id is string => Boolean(id)))]
    const categoryTypeById = new Map<string, 'expense' | 'income' | 'transfer'>()
    if (selectedCategoryIds.length) {
      const categoryPlaceholders = selectedCategoryIds.map(() => '?').join(',')
      const [categories] = await connection.execute<(RowDataPacket & { id: string; categoryType: 'expense' | 'income' | 'transfer' })[]>(
        `SELECT id, category_type AS categoryType FROM household_categories
         WHERE household_id = ? AND archived_at IS NULL AND id IN (${categoryPlaceholders})`,
        [householdId, ...selectedCategoryIds],
      )
      if (categories.length !== selectedCategoryIds.length || categories.some((category) => category.categoryType === 'transfer')) {
        await connection.rollback()
        return response.status(400).json({ error: 'Choose active expense or income categories from this household before importing' })
      }
      categories.forEach((category) => categoryTypeById.set(category.id, category.categoryType))
      for (const row of rows) {
        if (row.categoryId && !categoryTypeById.has(row.categoryId)) {
          await connection.rollback()
          return response.status(400).json({ error: 'Choose active expense or income categories from this household before importing' })
        }
      }
    }

    const fingerprints = rows.map((row) => normalizedFingerprint(row))
    const uniqueFingerprints = [...new Set(fingerprints)]
    const placeholders = uniqueFingerprints.map(() => '?').join(',')
    const [existingMatches] = await connection.execute<RequestRow[]>(
      `SELECT DISTINCT normalized_fingerprint AS normalizedFingerprint
       FROM household_transactions
       WHERE household_id = ? AND account_id = ? AND normalized_fingerprint IN (${placeholders})`,
      [householdId, accountId, ...uniqueFingerprints],
    )
    const existingFingerprints = new Set(existingMatches.map((row) => row.normalizedFingerprint))
    const duplicateKeys = new Set<string>()
    const seenInRequest = new Set<string>()
    rows.forEach((row, index) => {
      const fingerprint = fingerprints[index]
      if (existingFingerprints.has(fingerprint) || seenInRequest.has(fingerprint)) duplicateKeys.add(row.sourceRowKey)
      seenInRequest.add(fingerprint)
    })
    const unconfirmedDuplicates = [...duplicateKeys].filter((key) => !confirmedDuplicateRowKeys.has(key))
    if (unconfirmedDuplicates.length) {
      await connection.rollback()
      return response.status(409).json({
        code: 'possible_duplicates',
        error: 'Possible duplicate transactions need your review before import.',
        duplicateRowKeys: unconfirmedDuplicates,
      })
    }

    const batchId = randomUUID()
    await connection.execute(
      `INSERT INTO import_batches
         (id, household_id, account_id, imported_by_user_id, idempotency_key,
          source_file_sha256, statement_end_date, currency, imported_transaction_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [batchId, householdId, accountId, userId, idempotencyKey, sourceFileSha256,
        statementEndDate, currency, rows.length],
    )
    for (let start = 0; start < rows.length; start += 200) {
      const chunk = rows.slice(start, start + 200)
      const values = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')
      const parameters: Array<string | number | null> = []
      chunk.forEach((row, offset) => {
        const categoryType = row.categoryId ? categoryTypeById.get(row.categoryId) : null
        const financialType = categoryType === 'expense' || categoryType === 'income' ? categoryType : 'unclassified'
        parameters.push(randomUUID(), householdId, accountId, batchId, row.sourceRowKey,
          row.page, row.rowNumber, row.date, row.description, row.amountMinor,
          row.categoryId, financialType, currency, fingerprints[start + offset])
      })
      await connection.execute(
        `INSERT INTO household_transactions
           (id, household_id, account_id, import_batch_id, source_row_key, source_page,
            source_row_number, transaction_date, description, signed_amount_minor, category_id,
            financial_type, currency, normalized_fingerprint)
         VALUES ${values}`,
        parameters,
      )
    }
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'statement.imported', 'import_batch', ?, JSON_OBJECT('rowCount', ?))`,
      [householdId, userId, batchId, rows.length],
    )
    await connection.commit()
    return response.status(201).json({
      batch: { id: batchId, accountId, statementEndDate, currency, importedTransactionCount: rows.length, createdAt: new Date().toISOString() },
      possibleDuplicateCount: duplicateKeys.size,
    })
  } catch (error) {
    await connection.rollback()
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      return response.status(409).json({ error: 'This statement or import retry was already processed. Refresh imports and review the saved batch.' })
    }
    return response.status(503).json({ error: 'The statement could not be imported. No partial transaction set was saved.' })
  } finally {
    connection.release()
  }
})

router.get('/:batchId', async (request, response) => {
  const householdId = getHousehold(request, response)
  if (!householdId) return
  if (!uuidPattern.test(request.params.batchId)) return response.status(404).json({ error: 'Import not found' })
  try {
    const connection = await getDatabasePool().getConnection()
    try {
      const batch = await loadBatch(connection, householdId, request.params.batchId)
      if (!batch) return response.status(404).json({ error: 'Import not found' })
      const [rows] = await connection.execute<(RowDataPacket & {
        id: string; page: number; rowNumber: number; date: string | Date
        description: string; amountMinor: string | number; currency: string
      })[]>(
        `SELECT id, source_page AS page, source_row_number AS rowNumber,
                transaction_date AS date, description,
                signed_amount_minor AS amountMinor, currency
         FROM household_transactions WHERE household_id = ? AND import_batch_id = ?
         ORDER BY source_page, source_row_number`,
        [householdId, request.params.batchId],
      )
      return response.json({
        batch: batchPayload(batch),
        transactions: rows.map((row) => ({
          ...row,
          date: typeof row.date === 'string' ? row.date.slice(0, 10) : row.date.toISOString().slice(0, 10),
          amountMinor: Number(row.amountMinor),
        })),
      })
    } finally {
      connection.release()
    }
  } catch {
    return response.status(503).json({ error: 'The saved import could not be loaded' })
  }
})

export { router as householdImportRouter }
