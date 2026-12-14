import express from 'express'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toNodeHandler } from 'better-auth/node'
import type { RowDataPacket } from 'mysql2'
import { auth } from './auth/auth.js'
import { requireAuthenticated } from './auth/middleware.js'
import { getDatabasePool } from './db/pool.js'
import { householdApiRouter } from './households/routes.js'
import { securityHeaders } from './security-headers.js'
import { safeRequestErrorHandler } from './request-error-handler.js'

const app = express()
const port = Number(process.env.PORT ?? 3001)
const host = process.env.HOST ?? '0.0.0.0'

app.disable('x-powered-by')
app.use(securityHeaders)

// Better Auth must receive the raw request stream before JSON body parsing.
app.all('/api/auth/*splat', toNodeHandler(auth))
// Supports reviewed transaction payloads while keeping a strict bounded request size.
app.use(express.json({ limit: '2mb' }))

app.get('/api/health', (_request, response) => {
  response.json({ status: 'ok' })
})

app.post('/api/onboarding/household', requireAuthenticated, async (request, response) => {
  const user = request.authenticatedUser
  const expectedOrigin = process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173'
  const name = typeof request.body?.name === 'string' ? request.body.name.trim() : ''
  const currency = typeof request.body?.reportingCurrency === 'string'
    ? request.body.reportingCurrency.trim().toUpperCase()
    : 'USD'
  const timezone = typeof request.body?.timezone === 'string' ? request.body.timezone.trim() : 'UTC'

  if (!user) return response.status(401).json({ error: 'Authentication required' })
  if (request.get('origin') !== expectedOrigin) {
    return response.status(403).json({ error: 'Request origin is not allowed' })
  }
  if (!name || name.length > 120 || !/^[A-Z]{3}$/.test(currency) || !timezone || timezone.length > 64) {
    return response.status(400).json({ error: 'Provide a household name, three-letter currency, and timezone' })
  }

  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [bootstrapRows] = await connection.execute<(RowDataPacket & {
      ownerUserId: string | null
      ownerEmail: string | null
      householdCreatedAt: Date | null
    })[]>(
      `SELECT owner_user_id AS ownerUserId,
              owner_email AS ownerEmail,
              household_created_at AS householdCreatedAt
       FROM owner_bootstrap_state WHERE id = 1 FOR UPDATE`,
    )
    const bootstrap = bootstrapRows[0]
    if (!bootstrap || bootstrap.ownerUserId !== user.userId || bootstrap.ownerEmail !== user.email.toLowerCase()) {
      await connection.rollback()
      return response.status(403).json({ error: 'Only the verified first owner can create the household' })
    }
    if (bootstrap.householdCreatedAt) {
      await connection.rollback()
      return response.status(409).json({ error: 'The household has already been created' })
    }

    const householdId = randomUUID()
    await connection.execute(
      `INSERT INTO households (id, name, owner_user_id, reporting_currency, timezone)
       VALUES (?, ?, ?, ?, ?)`,
      [householdId, name, user.userId, currency, timezone],
    )
    await connection.execute(
      `INSERT INTO household_memberships (household_id, user_id, membership_status)
       VALUES (?, ?, 'active')`,
      [householdId, user.userId],
    )
    await connection.execute(
      `UPDATE owner_bootstrap_state SET household_created_at = CURRENT_TIMESTAMP(3) WHERE id = 1`,
    )
    await connection.commit()
    return response.status(201).json({
      household: { id: householdId, name, reportingCurrency: currency, timezone, role: 'owner' },
    })
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Household setup could not be completed' })
  } finally {
    connection.release()
  }
})

// Household data and invitations pass authentication and membership guards in their router.
app.use('/api', householdApiRouter)

const frontendDirectory = fileURLToPath(new URL('../public/', import.meta.url))
// Unknown API paths stay JSON 404s; other GET routes fall back to the React app for SPA routing.
app.use('/api', (_request, response) => response.status(404).json({ error: 'Not found' }))
app.use(express.static(frontendDirectory, { dotfiles: 'deny', index: false }))
app.get('/{*path}', (_request, response) => {
  response.sendFile(resolve(frontendDirectory, 'index.html'))
})

app.use((_request, response) => response.status(404).json({ error: 'Not found' }))
app.use(safeRequestErrorHandler)

app.listen(port, host, () => {
  console.log(`HomeFinance API listening at http://${host}:${port}`)
})
