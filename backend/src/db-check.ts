import type { RowDataPacket } from 'mysql2'
import { getDatabasePool } from './db/pool.js'

type MigrationRow = RowDataPacket & { version: string }

const pool = getDatabasePool()
const expectedTables = [
  'app_users',
  'households',
  'household_memberships',
  'household_invitations',
  'household_accounts',
  'audit_events',
  'auth_sessions',
  'auth_accounts',
  'auth_verifications',
  'auth_two_factors',
  'owner_bootstrap_state',
  'import_batches',
  'household_transactions',
  'household_categories',
  'household_transaction_allocations',
  'household_transaction_transfers',
  'household_transfer_dismissals',
  'household_transaction_refunds',
  'household_monthly_budgets',
  'household_budget_allocations',
]
const expectedMigrations = [
  '0001_household_foundation',
  '0002_better_auth',
  '0003_owner_bootstrap',
  '0004_invitation_reservations',
  '0005_statement_imports',
  '0006_transaction_review',
  '0007_financial_classifications',
  '0008_monthly_budgets',
]

try {
  await pool.query('SELECT 1')
  const [migrationRows] = await pool.query<MigrationRow[]>(
    'SELECT version FROM schema_migrations ORDER BY version',
  )
  const [tableRows] = await pool.query<RowDataPacket[]>('SHOW TABLES')
  const installedMigrations = new Set(migrationRows.map((row) => row.version))
  const installedTables = new Set(tableRows.map((row) => String(Object.values(row)[0])))
  const missingMigrations = expectedMigrations.filter((version) => !installedMigrations.has(version))
  const missingTables = expectedTables.filter((table) => !installedTables.has(table))

  if (missingMigrations.length || missingTables.length) {
    console.error('Database is reachable, but its HomeFinance schema is incomplete.')
    if (missingMigrations.length) console.error(`Missing migrations: ${missingMigrations.join(', ')}`)
    if (missingTables.length) console.error(`Missing tables: ${missingTables.join(', ')}`)
    process.exitCode = 1
  } else {
    console.log('Database connection succeeded; household, Better Auth, onboarding, invitations, imports, transaction review, financial classification, and monthly budget migrations are present.')
  }
} catch (error) {
  console.error('HomeFinance database check failed.')
  if (error instanceof Error) console.error(error.message)
  process.exitCode = 1
} finally {
  await pool.end()
}
