import { getDatabasePool } from './db/pool.js'

const pool = getDatabasePool()

try {
  await pool.query('SELECT 1')
  console.log('HomeFinance database connection succeeded.')
} catch (error) {
  console.error('HomeFinance database connection failed.')
  if (error instanceof Error) console.error(error.message)
  process.exitCode = 1
} finally {
  await pool.end()
}
