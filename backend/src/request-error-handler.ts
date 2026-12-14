import type { ErrorRequestHandler } from 'express'

export const safeRequestErrorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) return next(error)
  const candidateStatus = typeof error === 'object' && error !== null && 'status' in error
    ? Number(error.status)
    : Number.NaN
  const status = Number.isInteger(candidateStatus) && candidateStatus >= 400 && candidateStatus < 600
    ? candidateStatus
    : 500
  const message = status === 413
    ? 'Request payload is too large'
    : status < 500 ? 'Request could not be processed' : 'Internal server error'
  return response.status(status).json({ error: message })
}
