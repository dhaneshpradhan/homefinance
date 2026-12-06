import type { NextFunction, Request, Response } from 'express'
import { fromNodeHeaders } from 'better-auth/node'
import type { RowDataPacket } from 'mysql2'
import { auth } from './auth.js'
import { getDatabasePool } from '../db/pool.js'
import type { HouseholdContext } from './context.js'

type MembershipRow = RowDataPacket & { householdId: string; role: 'owner' | 'member' }

function unauthorized(response: Response) {
  return response.status(401).json({ error: 'Authentication required' })
}

export async function requireAuthenticated(request: Request, response: Response, next: NextFunction) {
  try {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      query: { disableCookieCache: true },
    })

    if (!session?.user.emailVerified) return unauthorized(response)
    if (!session.user.twoFactorEnabled) {
      return response.status(403).json({
        error: 'Authenticator setup and verification are required',
        code: 'MFA_REQUIRED',
      })
    }
    request.authenticatedUser = { userId: session.user.id, email: session.user.email, mfaVerified: true }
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
