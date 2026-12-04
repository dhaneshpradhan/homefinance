import mysql, { type Pool } from 'mysql2/promise'

let pool: Pool | undefined

function requiredEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

export function getDatabasePool(): Pool {
  if (pool) return pool

  const useTls = process.env.DB_SSL === 'true'
  pool = mysql.createPool({
    host: requiredEnv('DB_HOST'),
    port: Number(process.env.DB_PORT ?? 3306),
    database: requiredEnv('DB_NAME'),
    user: requiredEnv('DB_USER'),
    password: requiredEnv('DB_PASSWORD'),
    connectionLimit: 5,
    charset: 'utf8mb4',
    timezone: 'Z',
    enableKeepAlive: true,
    ssl: useTls ? { rejectUnauthorized: true } : undefined,
  })

  return pool
}
