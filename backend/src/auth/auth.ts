import { createHash, timingSafeEqual } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { twoFactor } from 'better-auth/plugins'
import type { RowDataPacket } from 'mysql2'
import { getDatabasePool } from '../db/pool.js'
import { isEmailDeliveryConfigured, sendVerificationEmail } from '../email/brevo.js'
import { getAuthRuntimeConfig } from './runtime-config.js'

function requiredEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

const runtimeConfig = getAuthRuntimeConfig()

function matchesSecret(provided: string | null, expected: string): boolean {
  if (!provided) return false
  const providedHash = createHash('sha256').update(provided).digest()
  const expectedHash = createHash('sha256').update(expected).digest()
  return timingSafeEqual(providedHash, expectedHash)
}

export const auth = betterAuth({
  appName: 'HomeFinance',
  baseURL: runtimeConfig.baseURL,
  secret: requiredEnv('BETTER_AUTH_SECRET'),
  database: getDatabasePool(),
  trustedOrigins: [runtimeConfig.frontendOrigin],
  user: {
    modelName: 'app_users',
    fields: {
      name: 'display_name',
      emailVerified: 'email_verified',
      image: 'image_url',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  session: {
    modelName: 'auth_sessions',
    expiresIn: 60 * 60 * 8,
    updateAge: 60 * 30,
    fields: {
      userId: 'user_id',
      expiresAt: 'expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      ipAddress: 'ip_address',
      userAgent: 'user_agent',
    },
  },
  account: {
    modelName: 'auth_accounts',
    fields: {
      userId: 'user_id',
      accountId: 'account_id',
      providerId: 'provider_id',
      accessToken: 'access_token',
      refreshToken: 'refresh_token',
      idToken: 'id_token',
      accessTokenExpiresAt: 'access_token_expires_at',
      refreshTokenExpiresAt: 'refresh_token_expires_at',
      password: 'password_hash',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  verification: {
    modelName: 'auth_verifications',
    fields: {
      expiresAt: 'expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  emailAndPassword: {
    enabled: true,
    disableSignUp: false,
    requireEmailVerification: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
  },
  emailVerification: {
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      if (isEmailDeliveryConfigured()) return sendVerificationEmail(user.email, url)
      if (process.env.NODE_ENV === 'production') throw new Error('Email delivery is not configured')
      // Do not place bearer verification links or user email addresses in logs.
      console.info('HomeFinance local verification email is not configured; no verification link was logged.')
    },
  },
  rateLimit: {
    enabled: true,
  },
  advanced: {
    useSecureCookies: runtimeConfig.useSecureCookies,
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: 'lax',
    },
    database: {
      generateId: 'uuid',
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-up/email') return

      const email = typeof ctx.body?.email === 'string' ? ctx.body.email.trim().toLowerCase() : ''
      if (!email) {
        throw new APIError('FORBIDDEN', { message: 'Owner setup is unavailable or invalid' })
      }

      const invitationToken = ctx.headers?.get('x-hf-invitation-token') ?? null
      if (invitationToken && /^[A-Za-z0-9_-]{43}$/.test(invitationToken)) {
        const invitationHash = createHash('sha256').update(invitationToken).digest('hex')
        const [invitations] = await getDatabasePool().execute<RowDataPacket[]>(
          `SELECT id FROM household_invitations
           WHERE token_hash = ? AND LOWER(invited_email) = ?
             AND accepted_at IS NULL AND revoked_at IS NULL
             AND reserved_by_user_id IS NULL
             AND expires_at > CURRENT_TIMESTAMP(3)
           LIMIT 1`,
          [invitationHash, email],
        )
        if (invitations.length === 1) return
      }

      const bootstrapSecret = process.env.OWNER_BOOTSTRAP_SECRET
      const providedSecret = ctx.headers?.get('x-hf-bootstrap-token') ?? null
      if (bootstrapSecret && matchesSecret(providedSecret, bootstrapSecret)) {
        // Atomic single-use claim: parallel requests cannot both register the first owner.
        const [result] = await getDatabasePool().execute(
          `UPDATE owner_bootstrap_state
           SET claimed_at = CURRENT_TIMESTAMP(3), owner_email = ?
           WHERE id = 1 AND claimed_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM app_users LIMIT 1)`,
          [email],
        )
        if ('affectedRows' in result && result.affectedRows === 1) return
      }

      throw new APIError('FORBIDDEN', { message: 'Owner setup or invitation is invalid or expired' })
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/two-factor/verify-totp' && ctx.context.session?.user.id) {
        // TOTP enrollment replaces the active session; remove every older session
        // too, so a password-only session from another device cannot continue.
        await getDatabasePool().execute(
          'DELETE FROM auth_sessions WHERE user_id = ?',
          [ctx.context.session.user.id],
        )
      }

      if (ctx.path === '/two-factor/verify-totp' || ctx.path === '/two-factor/verify-backup-code') {
        const verifiedSession = ctx.context.newSession
        if (verifiedSession) {
          // A successful second factor replaces any older password-only sessions.
          await getDatabasePool().execute(
            'DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?',
            [verifiedSession.user.id, verifiedSession.session.id],
          )
        }
      }

      if (ctx.path !== '/sign-up/email') return
      const email = typeof ctx.body?.email === 'string' ? ctx.body.email.trim().toLowerCase() : ''
      if (!email) return
      // Link the one-time claim to the created account, even when email verification
      // is required and Better Auth does not issue a session yet.
      await getDatabasePool().execute(
        `UPDATE owner_bootstrap_state AS s
         INNER JOIN app_users AS u ON LOWER(u.email) = s.owner_email
         SET s.owner_user_id = u.id
         WHERE s.id = 1 AND s.owner_email = ? AND s.owner_user_id IS NULL`,
        [email],
      )

      const invitationToken = ctx.headers?.get('x-hf-invitation-token') ?? null
      if (invitationToken && /^[A-Za-z0-9_-]{43}$/.test(invitationToken)) {
        const invitationHash = createHash('sha256').update(invitationToken).digest('hex')
        await getDatabasePool().execute(
          `UPDATE household_invitations AS i
           INNER JOIN app_users AS u ON LOWER(u.email) = i.invited_email
           SET i.reserved_by_user_id = u.id, i.reserved_at = CURRENT_TIMESTAMP(3)
           WHERE i.token_hash = ? AND LOWER(i.invited_email) = ?
             AND i.accepted_at IS NULL AND i.revoked_at IS NULL
             AND i.expires_at > CURRENT_TIMESTAMP(3)
             AND i.reserved_by_user_id IS NULL`,
          [invitationHash, email],
        )
      }
    }),
  },
  plugins: [
    twoFactor({
      issuer: 'HomeFinance',
      storeBackupCodes: 'encrypted',
      schema: {
        user: {
          fields: {
            twoFactorEnabled: 'two_factor_enabled',
          },
        },
        twoFactor: {
          modelName: 'auth_two_factors',
          fields: {
            userId: 'user_id',
            backupCodes: 'backup_codes',
            failedVerificationCount: 'failed_verification_count',
            lockedUntil: 'locked_until',
          },
        },
      },
    }),
  ],
})
