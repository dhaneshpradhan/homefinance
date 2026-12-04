# HomeFinance API

Express API for the HomeFinance React application.

## Household data isolation rules

- A household ID sent by a browser is only a requested scope, never proof of access.
- `requireAuthenticated` hashes the opaque session cookie and resolves it to a non-revoked, unexpired database session with MFA verified. It does not trust identity or household IDs from request bodies.
- `requireHouseholdMembership` loads an active `household_memberships` row for the authenticated user and the requested household, then attaches a verified `householdContext` to the request. Non-members receive the same not-found response as unknown households.
- Mount household routes beneath `/api/households/:householdId` so both server-side guards run before handlers.
- Pass the verified household context into repository methods; every query for household-owned data must include that household ID.
- Use the household-scoped foreign keys in the migration to prevent records from referencing a member or account in another household.
- Household ownership labels do not change visibility: all active household members share the household finance data. Validate that `ownership_type` and `owner_user_id` agree in the server before saving an account label.
- Store only hashes of invitation and session tokens. Never store their raw values.
- TOTP secrets are per-user and must be encrypted by the application before writing `totp_secret_ciphertext`; keep the encryption key outside the database and repository.
- Keep audit metadata minimal. Never include passwords, session tokens, TOTP secrets, full statement rows, or transaction descriptions.

The login and session-creation flow is not implemented yet, so guarded household routes correctly reject requests until a valid MFA-verified session exists.

## Database foundation

`migrations/0001_household_foundation.sql` defines users, households, active/removable memberships, invitations, account labels, sessions, and audit events. Transaction and budget tables will be added in later milestones.

Copy `.env.example` to `.env` for local development and fill in local database credentials. Run `npm run db:check` to confirm the app account can connect. The database pool is created on first use with `getDatabasePool()`; TLS should be enabled for hosted database connections after confirming the host's certificate settings. `.env` is ignored by Git.
