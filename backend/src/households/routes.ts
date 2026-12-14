import { createHash, randomBytes, randomUUID } from 'node:crypto'
import express, { type Request, type Response } from 'express'
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { requireAuthenticated, requireHouseholdMembership } from '../auth/middleware.js'
import type { HouseholdContext } from '../auth/context.js'
import { getDatabasePool } from '../db/pool.js'
import { isEmailDeliveryConfigured, sendHouseholdInvitation } from '../email/brevo.js'
import { householdImportRouter } from '../imports/routes.js'
import { householdReviewRouter } from './review-routes.js'
import { householdFinancialRouter } from './financial-routes.js'
import { householdBudgetRouter } from './budget-routes.js'
import { householdAnalyticsRouter } from './analytics-routes.js'

type HouseholdRow = RowDataPacket & {
  id: string
  name: string
  reportingCurrency: string
  timezone: string
  role: 'owner' | 'member'
}

type InviteRow = RowDataPacket & {
  id: string
  householdId: string
  invitedEmail: string
  expiresAt: Date
  acceptedAt: Date | null
  acceptedByUserId: string | null
  revokedAt: Date | null
  reservedByUserId: string | null
}

type MemberRow = RowDataPacket & {
  userId: string
  displayName: string
  email: string
  role: 'owner' | 'member'
  joinedAt: Date
}

type AccountRow = RowDataPacket & {
  id: string
  label: string
  accountType: string
  ownershipType: 'household' | 'individual'
  ownerUserId: string | null
  ownerName: string | null
}

const api = express.Router()
const household = express.Router()
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
const userIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

household.use('/imports', householdImportRouter)
household.use('/', householdReviewRouter)
household.use('/', householdFinancialRouter)
household.use('/', householdBudgetRouter)
household.use('/', householdAnalyticsRouter)

function originAllowed(request: Request): boolean {
  return request.get('origin') === (process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')
}

function ownerContext(request: Request, response: Response): HouseholdContext | null {
  const context = request.householdContext
  if (!context) {
    response.status(404).json({ error: 'Household not found' })
    return null
  }
  if (context.role !== 'owner') {
    response.status(403).json({ error: 'Household owner access is required' })
    return null
  }
  return context
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function createInvitationLink(token: string): string {
  const url = new URL('/accept-invitation', process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')
  url.hash = `token=${token}`
  return url.toString()
}

async function enforceInviteRateLimit(
  connection: PoolConnection,
  householdId: string,
  userId: string,
): Promise<boolean> {
  const [rows] = await connection.execute<(RowDataPacket & { inviteCount: number })[]>(
    `SELECT COUNT(*) AS inviteCount
     FROM household_invitations
     WHERE household_id = ? AND invited_by_user_id = ?
       AND created_at >= DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 HOUR)`,
    [householdId, userId],
  )
  return Number(rows[0]?.inviteCount ?? 0) < 25
}

async function writeInvitation(
  connection: PoolConnection,
  householdId: string,
  userId: string,
  email: string,
) {
  const token = randomBytes(32).toString('base64url')
  const id = randomUUID()
  await connection.execute(
    `INSERT INTO household_invitations
       (id, household_id, invited_email, token_hash, invited_by_user_id, expires_at)
     VALUES (?, ?, ?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 7 DAY))`,
    [id, householdId, email, hashToken(token), userId],
  )
  await connection.execute(
    `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id)
     VALUES (?, ?, 'household.invitation.created', 'invitation', ?)`,
    [householdId, userId, id],
  )
  return { id, token }
}

api.get('/me/households', requireAuthenticated, async (request, response) => {
  const user = request.authenticatedUser
  if (!user) return response.status(401).json({ error: 'Authentication required' })
  try {
    const [rows] = await getDatabasePool().execute<HouseholdRow[]>(
      `SELECT h.id, h.name, h.reporting_currency AS reportingCurrency,
              h.timezone,
              CASE WHEN h.owner_user_id = hm.user_id THEN 'owner' ELSE 'member' END AS role
       FROM household_memberships AS hm
       INNER JOIN households AS h ON h.id = hm.household_id
       WHERE hm.user_id = ? AND hm.membership_status = 'active'
       ORDER BY h.created_at`,
      [user.userId],
    )
    return response.json({ households: rows })
  } catch {
    return response.status(503).json({ error: 'Households could not be loaded' })
  }
})

api.get('/households/:householdId/accounts', requireAuthenticated, requireHouseholdMembership, async (request, response) => {
  const context = request.householdContext
  if (!context) return response.status(404).json({ error: 'Household not found' })
  try {
    const [rows] = await getDatabasePool().execute<AccountRow[]>(
      `SELECT a.id, a.label, a.account_type AS accountType,
              a.ownership_type AS ownershipType, a.owner_user_id AS ownerUserId,
              u.display_name AS ownerName
       FROM household_accounts AS a
       LEFT JOIN app_users AS u ON u.id = a.owner_user_id
       WHERE a.household_id = ? AND a.archived_at IS NULL
       ORDER BY a.label`,
      [context.householdId],
    )
    return response.json({ accounts: rows })
  } catch {
    return response.status(503).json({ error: 'Household accounts could not be loaded' })
  }
})

api.post('/households/:householdId/accounts', requireAuthenticated, requireHouseholdMembership, async (request, response) => {
  const context = request.householdContext
  if (!context) return response.status(404).json({ error: 'Household not found' })
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const label = typeof request.body?.label === 'string' ? request.body.label.trim() : ''
  const accountType = request.body?.accountType
  const ownershipType = request.body?.ownershipType
  const ownerUserId = typeof request.body?.ownerUserId === 'string' ? request.body.ownerUserId : null
  const accountTypes = ['checking', 'credit_card', 'savings', 'mortgage', 'loan', 'other']
  if (!label || label.length > 100 || !accountTypes.includes(accountType)) {
    return response.status(400).json({ error: 'Provide an account label and supported account type' })
  }
  if (!['household', 'individual'].includes(ownershipType)) {
    return response.status(400).json({ error: 'Choose household or individual ownership' })
  }
  if ((ownershipType === 'household' && ownerUserId) || (ownershipType === 'individual' && !ownerUserId)) {
    return response.status(400).json({ error: 'Individual accounts need an owner; household accounts do not' })
  }

  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    if (ownershipType === 'individual') {
      const [owners] = await connection.execute<RowDataPacket[]>(
        `SELECT user_id FROM household_memberships
         WHERE household_id = ? AND user_id = ? AND membership_status = 'active' LIMIT 1`,
        [context.householdId, ownerUserId],
      )
      if (!owners.length) {
        await connection.rollback()
        return response.status(400).json({ error: 'Choose an active member of this household as the account owner' })
      }
    }
    const id = randomUUID()
    await connection.execute(
      `INSERT INTO household_accounts
         (id, household_id, label, account_type, ownership_type, owner_user_id, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, context.householdId, label, accountType, ownershipType, ownerUserId, context.userId],
    )
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id)
       VALUES (?, ?, 'household.account.created', 'account', ?)`,
      [context.householdId, context.userId, id],
    )
    await connection.commit()
    return response.status(201).json({ account: { id, label, accountType, ownershipType, ownerUserId } })
  } catch (error) {
    await connection.rollback()
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      return response.status(409).json({ error: 'An account with this label already exists in the household' })
    }
    return response.status(503).json({ error: 'Household account could not be created' })
  } finally {
    connection.release()
  }
})

api.post('/invitations/preview', async (request, response) => {
  const token = typeof request.body?.token === 'string' ? request.body.token : ''
  if (!token || !tokenPattern.test(token)) return response.status(404).json({ error: 'Invitation not found or expired' })
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  response.set('Cache-Control', 'no-store')
  response.set('Referrer-Policy', 'no-referrer')
  try {
    const [rows] = await getDatabasePool().execute<(RowDataPacket & {
      id: string
      invitedEmail: string
      householdName: string
      expiresAt: Date
    })[]>(
      `SELECT i.id, i.invited_email AS invitedEmail,
              h.name AS householdName,
              i.expires_at AS expiresAt
       FROM household_invitations AS i
       INNER JOIN households AS h ON h.id = i.household_id
       WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL
         AND i.expires_at > CURRENT_TIMESTAMP(3)
       LIMIT 1`,
      [hashToken(token)],
    )
    if (!rows[0]) return response.status(404).json({ error: 'Invitation not found or expired' })
    return response.json({ invitation: rows[0] })
  } catch {
    return response.status(503).json({ error: 'Invitation could not be checked' })
  }
})

api.get('/me/invitations', requireAuthenticated, async (request, response) => {
  const user = request.authenticatedUser
  if (!user) return response.status(401).json({ error: 'Authentication required' })
  try {
    const [rows] = await getDatabasePool().execute<(RowDataPacket & {
      id: string
      householdName: string
      invitedEmail: string
      expiresAt: Date
    })[]>(
      `SELECT i.id, h.name AS householdName, i.invited_email AS invitedEmail,
              i.expires_at AS expiresAt
       FROM household_invitations AS i
       INNER JOIN households AS h ON h.id = i.household_id
       WHERE (LOWER(i.invited_email) = ? OR i.reserved_by_user_id = ?)
         AND i.accepted_at IS NULL AND i.revoked_at IS NULL
         AND i.expires_at > CURRENT_TIMESTAMP(3)
       ORDER BY i.created_at DESC`,
      [user.email.toLowerCase(), user.userId],
    )
    return response.json({ invitations: rows })
  } catch {
    return response.status(503).json({ error: 'Invitations could not be loaded' })
  }
})

api.post('/invitations/accept', requireAuthenticated, async (request, response) => {
  const user = request.authenticatedUser
  if (!user) return response.status(401).json({ error: 'Authentication required' })
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const invitationId = typeof request.body?.invitationId === 'string' ? request.body.invitationId : ''
  if (!/^[0-9a-f-]{36}$/i.test(invitationId)) return response.status(404).json({ error: 'Invitation not found or expired' })

  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [rows] = await connection.execute<InviteRow[]>(
      `SELECT id, household_id AS householdId, invited_email AS invitedEmail,
              expires_at AS expiresAt, accepted_at AS acceptedAt,
              accepted_by_user_id AS acceptedByUserId, revoked_at AS revokedAt,
              reserved_by_user_id AS reservedByUserId
       FROM household_invitations WHERE id = ? LIMIT 1 FOR UPDATE`,
      [invitationId],
    )
    const invitation = rows[0]
    if (!invitation || invitation.revokedAt || invitation.acceptedAt || new Date(invitation.expiresAt).getTime() <= Date.now()) {
      await connection.rollback()
      return response.status(410).json({ error: 'Invitation is no longer valid' })
    }
    if (invitation.invitedEmail.toLowerCase() !== user.email.toLowerCase()) {
      await connection.rollback()
      return response.status(403).json({ error: 'Sign in with the email address this invitation was sent to' })
    }
    if (invitation.reservedByUserId && invitation.reservedByUserId !== user.userId) {
      await connection.rollback()
      return response.status(403).json({ error: 'This invitation is reserved for another account' })
    }

    const [memberships] = await connection.execute<(RowDataPacket & { membershipStatus: string })[]>(
      `SELECT membership_status AS membershipStatus
       FROM household_memberships WHERE household_id = ? AND user_id = ? FOR UPDATE`,
      [invitation.householdId, user.userId],
    )
    if (memberships[0]?.membershipStatus === 'active') {
      await connection.rollback()
      return response.status(409).json({ error: 'You are already a member of this household' })
    }
    if (memberships[0]) {
      await connection.execute(
        `UPDATE household_memberships
         SET membership_status = 'active', joined_at = CURRENT_TIMESTAMP(3), removed_at = NULL
         WHERE household_id = ? AND user_id = ?`,
        [invitation.householdId, user.userId],
      )
    } else {
      await connection.execute(
        `INSERT INTO household_memberships (household_id, user_id, membership_status)
         VALUES (?, ?, 'active')`,
        [invitation.householdId, user.userId],
      )
    }
    await connection.execute(
      `UPDATE household_invitations
       SET accepted_by_user_id = ?, accepted_at = CURRENT_TIMESTAMP(3)
       WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
      [user.userId, invitation.id],
    )
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id)
       VALUES (?, ?, 'household.invitation.accepted', 'invitation', ?)`,
      [invitation.householdId, user.userId, invitation.id],
    )
    const [households] = await connection.execute<HouseholdRow[]>(
      `SELECT id, name, reporting_currency AS reportingCurrency, timezone, 'member' AS role
       FROM households WHERE id = ?`,
      [invitation.householdId],
    )
    await connection.commit()
    return response.json({ household: households[0] })
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Invitation could not be accepted' })
  } finally {
    connection.release()
  }
})

household.get('/', async (request, response) => {
  const context = request.householdContext
  if (!context) return response.status(404).json({ error: 'Household not found' })
  try {
    const [rows] = await getDatabasePool().execute<HouseholdRow[]>(
      `SELECT id, name, reporting_currency AS reportingCurrency, timezone, ? AS role
       FROM households WHERE id = ? LIMIT 1`,
      [context.role, context.householdId],
    )
    return rows[0] ? response.json({ household: rows[0] }) : response.status(404).json({ error: 'Household not found' })
  } catch {
    return response.status(503).json({ error: 'Household could not be loaded' })
  }
})

household.get('/members', async (request, response) => {
  const context = request.householdContext
  if (!context) return response.status(404).json({ error: 'Household not found' })
  try {
    const [rows] = await getDatabasePool().execute<MemberRow[]>(
      `SELECT u.id AS userId, u.display_name AS displayName, u.email,
              CASE WHEN h.owner_user_id = u.id THEN 'owner' ELSE 'member' END AS role,
              hm.joined_at AS joinedAt
       FROM household_memberships AS hm
       INNER JOIN app_users AS u ON u.id = hm.user_id
       INNER JOIN households AS h ON h.id = hm.household_id
       WHERE hm.household_id = ? AND hm.membership_status = 'active'
       ORDER BY role, u.display_name, u.email`,
      [context.householdId],
    )
    return response.json({ members: rows })
  } catch {
    return response.status(503).json({ error: 'Household members could not be loaded' })
  }
})

household.delete('/members/:userId', async (request, response) => {
  const context = ownerContext(request, response)
  if (!context) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const targetUserId = request.params.userId
  if (!userIdPattern.test(targetUserId)) return response.status(404).json({ error: 'Household member not found' })

  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [households] = await connection.execute<(RowDataPacket & { ownerUserId: string })[]>(
      `SELECT owner_user_id AS ownerUserId FROM households WHERE id = ? LIMIT 1 FOR UPDATE`,
      [context.householdId],
    )
    if (households[0]?.ownerUserId !== context.userId) {
      await connection.rollback()
      return response.status(403).json({ error: 'Household owner access is required' })
    }
    if (targetUserId === households[0].ownerUserId) {
      await connection.rollback()
      return response.status(409).json({ error: 'The household owner cannot be removed. Ownership transfer is not available yet.' })
    }
    const [memberships] = await connection.execute<(RowDataPacket & { membershipStatus: string })[]>(
      `SELECT membership_status AS membershipStatus FROM household_memberships
       WHERE household_id = ? AND user_id = ? LIMIT 1 FOR UPDATE`,
      [context.householdId, targetUserId],
    )
    if (memberships[0]?.membershipStatus !== 'active') {
      await connection.rollback()
      return response.status(404).json({ error: 'Active household member not found' })
    }
    const [removed] = await connection.execute<ResultSetHeader>(
      `UPDATE household_memberships
       SET membership_status = 'removed', removed_at = CURRENT_TIMESTAMP(3)
       WHERE household_id = ? AND user_id = ? AND membership_status = 'active'`,
      [context.householdId, targetUserId],
    )
    if (removed.affectedRows !== 1) throw new Error('Household membership changed while it was being removed')
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id)
       VALUES (?, ?, 'household.member.removed', 'member', ?)`,
      [context.householdId, context.userId, targetUserId],
    )
    await connection.commit()
    return response.status(204).end()
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Household member could not be removed' })
  } finally {
    connection.release()
  }
})

household.get('/invitations', async (request, response) => {
  const context = ownerContext(request, response)
  if (!context) return
  try {
    const [rows] = await getDatabasePool().execute<(RowDataPacket & {
      id: string
      invitedEmail: string
      createdAt: Date
      expiresAt: Date
      acceptedAt: Date | null
      revokedAt: Date | null
      status: string
    })[]>(
      `SELECT id, invited_email AS invitedEmail, created_at AS createdAt,
              expires_at AS expiresAt, accepted_at AS acceptedAt, revoked_at AS revokedAt,
              CASE WHEN accepted_at IS NOT NULL THEN 'accepted'
                   WHEN revoked_at IS NOT NULL THEN 'revoked'
                   WHEN expires_at <= CURRENT_TIMESTAMP(3) THEN 'expired'
                   ELSE 'pending' END AS status
       FROM household_invitations WHERE household_id = ?
       ORDER BY created_at DESC`,
      [context.householdId],
    )
    return response.json({ invitations: rows })
  } catch {
    return response.status(503).json({ error: 'Invitations could not be loaded' })
  }
})

household.post('/invitations', async (request, response) => {
  const context = ownerContext(request, response)
  if (!context) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return response.status(400).json({ error: 'Enter a valid email address' })
  }
  if (process.env.NODE_ENV === 'production' && !isEmailDeliveryConfigured()) {
    return response.status(503).json({ error: 'Invitation email delivery is not configured' })
  }

  const connection = await getDatabasePool().getConnection()
  let inviteToken = ''
  let householdName = ''
  try {
    await connection.beginTransaction()
    const [households] = await connection.execute<(RowDataPacket & { ownerUserId: string; name: string })[]>(
      `SELECT owner_user_id AS ownerUserId, name FROM households WHERE id = ? FOR UPDATE`,
      [context.householdId],
    )
    if (households[0]?.ownerUserId !== context.userId) {
      await connection.rollback()
      return response.status(403).json({ error: 'Household owner access is required' })
    }
    householdName = households[0].name
    const [memberRows] = await connection.execute<(RowDataPacket & { membershipStatus: string })[]>(
      `SELECT hm.membership_status AS membershipStatus
       FROM household_memberships hm INNER JOIN app_users u ON u.id = hm.user_id
       WHERE hm.household_id = ? AND LOWER(u.email) = ? LIMIT 1`,
      [context.householdId, email],
    )
    if (memberRows[0]?.membershipStatus === 'active') {
      await connection.rollback()
      return response.status(409).json({ error: 'This email already belongs to the household' })
    }
    const [activeInvites] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM household_invitations
       WHERE household_id = ? AND LOWER(invited_email) = ?
         AND accepted_at IS NULL AND revoked_at IS NULL
         AND expires_at > CURRENT_TIMESTAMP(3)
       LIMIT 1`,
      [context.householdId, email],
    )
    if (activeInvites.length) {
      await connection.rollback()
      return response.status(409).json({ error: 'An active invitation already exists. Resend it or revoke it first.' })
    }
    if (!await enforceInviteRateLimit(connection, context.householdId, context.userId)) {
      await connection.rollback()
      return response.status(429).json({ error: 'Invitation rate limit reached. Try again later.' })
    }
    const created = await writeInvitation(connection, context.householdId, context.userId, email)
    inviteToken = created.token
    await connection.commit()
    const acceptanceUrl = createInvitationLink(inviteToken)
    let emailSent = false
    if (isEmailDeliveryConfigured()) {
      try {
        await sendHouseholdInvitation(email, householdName, acceptanceUrl)
        emailSent = true
      } catch {
        // Keep the invitation valid and offer its one-time link as a fallback.
      }
    }
    return response.status(201).json({
      invitation: {
        id: created.id,
        invitedEmail: email,
        status: 'pending',
        emailSent,
        ...(!emailSent ? { acceptanceUrl } : {}),
      },
    })
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Invitation could not be created' })
  } finally {
    connection.release()
  }
})

household.post('/invitations/:invitationId/resend', async (request, response) => {
  const context = ownerContext(request, response)
  if (!context) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  if (process.env.NODE_ENV === 'production' && !isEmailDeliveryConfigured()) {
    return response.status(503).json({ error: 'Invitation email delivery is not configured' })
  }
  const connection = await getDatabasePool().getConnection()
  let replacementToken = ''
  let invitedEmail = ''
  let householdName = ''
  try {
    await connection.beginTransaction()
    const [rows] = await connection.execute<(RowDataPacket & {
      id: string
      invitedEmail: string
      acceptedAt: Date | null
      revokedAt: Date | null
    })[]>(
      `SELECT id, invited_email AS invitedEmail, accepted_at AS acceptedAt, revoked_at AS revokedAt
       FROM household_invitations
       WHERE id = ? AND household_id = ? LIMIT 1 FOR UPDATE`,
      [request.params.invitationId, context.householdId],
    )
    const oldInvite = rows[0]
    if (!oldInvite || oldInvite.acceptedAt || oldInvite.revokedAt) {
      await connection.rollback()
      return response.status(409).json({ error: 'Only an unaccepted invitation can be resent' })
    }
    const [households] = await connection.execute<(RowDataPacket & { name: string })[]>(
      `SELECT name FROM households WHERE id = ? LIMIT 1`, [context.householdId],
    )
    householdName = households[0]?.name ?? 'your household'
    if (!await enforceInviteRateLimit(connection, context.householdId, context.userId)) {
      await connection.rollback()
      return response.status(429).json({ error: 'Invitation rate limit reached. Try again later.' })
    }
    await connection.execute(
      `UPDATE household_invitations SET revoked_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
      [oldInvite.id],
    )
    const replacement = await writeInvitation(connection, context.householdId, context.userId, oldInvite.invitedEmail)
    replacementToken = replacement.token
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id)
       VALUES (?, ?, 'household.invitation.resent', 'invitation', ?)`,
      [context.householdId, context.userId, oldInvite.id],
    )
    await connection.commit()
    const acceptanceUrl = createInvitationLink(replacementToken)
    let emailSent = false
    if (isEmailDeliveryConfigured()) {
      try {
        await sendHouseholdInvitation(oldInvite.invitedEmail, householdName, acceptanceUrl)
        emailSent = true
      } catch {
        // Keep the rotated invitation valid and offer its one-time link as a fallback.
      }
    }
    return response.json({
      invitation: {
        id: replacement.id,
        invitedEmail: oldInvite.invitedEmail,
        status: 'pending',
        emailSent,
        ...(!emailSent ? { acceptanceUrl } : {}),
      },
    })
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Invitation could not be resent' })
  } finally {
    connection.release()
  }
})

household.delete('/invitations/:invitationId', async (request, response) => {
  const context = ownerContext(request, response)
  if (!context) return
  if (!originAllowed(request)) return response.status(403).json({ error: 'Request origin is not allowed' })
  const connection = await getDatabasePool().getConnection()
  try {
    await connection.beginTransaction()
    const [result] = await connection.execute(
      `UPDATE household_invitations SET revoked_at = CURRENT_TIMESTAMP(3)
       WHERE id = ? AND household_id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
      [request.params.invitationId, context.householdId],
    )
    if (!('affectedRows' in result) || result.affectedRows !== 1) {
      await connection.rollback()
      return response.status(404).json({ error: 'Pending invitation not found' })
    }
    await connection.execute(
      `INSERT INTO audit_events (household_id, actor_user_id, action, entity_type, entity_id)
       VALUES (?, ?, 'household.invitation.revoked', 'invitation', ?)`,
      [context.householdId, context.userId, request.params.invitationId],
    )
    await connection.commit()
    return response.status(204).end()
  } catch {
    await connection.rollback()
    return response.status(503).json({ error: 'Invitation could not be revoked' })
  } finally {
    connection.release()
  }
})

api.use('/households/:householdId', requireAuthenticated, requireHouseholdMembership, household)

export { api as householdApiRouter }
