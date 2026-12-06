export type AuthenticatedPrincipal = {
  userId: string
  email: string
  mfaVerified: true
}

export type HouseholdContext = {
  householdId: string
  userId: string
  role: 'owner' | 'member'
}

declare global {
  namespace Express {
    interface Request {
      authenticatedUser?: AuthenticatedPrincipal
      householdContext?: HouseholdContext
    }
  }
}

export {}
