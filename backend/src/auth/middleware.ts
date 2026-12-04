import { createHash } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { parse } from 'cookie'
import type { RowDataPacket } from 'mysql2'
import { getDatabasePool } from '../db/pool.js'
import type { HouseholdContext } from './context.js'

type SessionRow = RowDataPacket & { userId: string }
type MembershipRow = RowDataPacket & { householdId: string; role: 'owner' | 'member' }

function sessionCookieName(): string {
  return process.env.SESSION_COOKIE_NAME ??
    (process.env.NODE_ENV === 'production' ? '__Host-homefinance_session' : 'homefinance_session')
}

function unauthorized(response: Response) {
  return response.status(401).json({ error: 'Authentication required' })
}

export async function requireAuthenticated(request: Request, response: Response, next: NextFunction) {
  const cookies = parse(request.headers.cookie ?? '')
  const token = cookies[sessionCookieName()]
  if (!token) return unauthorized(response)

  const tokenHash = createHash('sha256').update(token).digest('hex')

  try {
    const [rows] = await getDatabasePool().execute<SessionRow[]>(
      `SELECT user_id AS userId
       FROM app_sessions
       WHERE session_token_hash = ?
         AND revoked_at IS NULL
         AND expires_at > UTC_TIMESTAMP(3)
         AND mfa_verified_at IS NOT NULL
       LIMIT 1`,
      [tokenHash],
    )

    const session = rows[0]
    if (!session) return unauthorized(response)
    request.authenticatedUser = { userId: session.userId }
    return next()
  } catch {
    return response.status(503).json({ error: 'Authentication service unavailable' })
  }
}

export async function requireHouseholdMembership(request: Request, response: Response, next: NextFunction) {
  const user = request.authenticatedUser
  const householdId = request.params.householdId
  if (!user) return unauthorized(response)
  if (!householdId) return response.status(404).json({ error: 'Household not found' })

  try {
    const [rows] = await getDatabasePool().execute<MembershipRow[]>(
      `SELECT hm.household_id AS householdId,
              CASE WHEN h.owner_user_id = hm.user_id THEN 'owner' ELSE 'member' END AS role
       FROM household_memberships AS hm
       INNER JOIN households AS h ON h.id = hm.household_id
       WHERE hm.household_id = ?
         AND hm.user_id = ?
         AND hm.membership_status = 'active'
       LIMIT 1`,
      [householdId, user.userId],
    )

    const membership = rows[0]
    if (!membership) return response.status(404).json({ error: 'Household not found' })

    request.householdContext = {
      householdId: membership.householdId,
      userId: user.userId,
      role: membership.role,
    } satisfies HouseholdContext
    return next()
  } catch {
    return response.status(503).json({ error: 'Household access service unavailable' })
  }
}
