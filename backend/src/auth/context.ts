export type AuthenticatedPrincipal = {
  userId: string
  email: string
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
