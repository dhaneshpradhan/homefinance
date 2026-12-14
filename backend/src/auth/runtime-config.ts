export type AuthRuntimeConfig = {
  baseURL: string
  frontendOrigin: string
  useSecureCookies: boolean
}

function requireHttpsURL(name: string, value: string): void {
  let parsed: URL
  try { parsed = new URL(value) }
  catch { throw new Error(`${name} must be a valid HTTPS URL in production`) }
  if (parsed.protocol !== 'https:') throw new Error(`${name} must use HTTPS in production`)
}

export function getAuthRuntimeConfig(env: NodeJS.ProcessEnv = process.env): AuthRuntimeConfig {
  const production = env.NODE_ENV === 'production'
  const baseURL = env.BETTER_AUTH_URL ?? 'http://localhost:3001'
  const frontendOrigin = env.FRONTEND_ORIGIN ?? 'http://localhost:5173'
  if (production) {
    requireHttpsURL('BETTER_AUTH_URL', baseURL)
    requireHttpsURL('FRONTEND_ORIGIN', frontendOrigin)
  }
  return { baseURL, frontendOrigin, useSecureCookies: production }
}
