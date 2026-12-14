import type { NextFunction, Request, Response } from 'express'

export function securityHeaders(_request: Request, response: Response, next: NextFunction) {
  response.set({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  if (process.env.NODE_ENV === 'production') {
    // Hostinger must terminate HTTPS for production; omit includeSubDomains so
    // this API cannot change transport policy for the apex WordPress site.
    response.set('Strict-Transport-Security', 'max-age=31536000')
  }
  next()
}
