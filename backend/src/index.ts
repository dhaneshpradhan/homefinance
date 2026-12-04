import express from 'express'
import { requireAuthenticated, requireHouseholdMembership } from './auth/middleware.js'

const app = express()
const port = Number(process.env.PORT ?? 3001)
const host = process.env.HOST ?? '127.0.0.1'

app.disable('x-powered-by')
app.use(express.json({ limit: '32kb' }))

app.get('/api/health', (_request, response) => {
  response.json({ status: 'ok' })
})

// All household endpoints must live under this route prefix and pass both server-side guards.
app.use('/api/households/:householdId', requireAuthenticated, requireHouseholdMembership)

app.listen(port, host, () => {
  console.log(`HomeFinance API listening at http://${host}:${port}`)
})
