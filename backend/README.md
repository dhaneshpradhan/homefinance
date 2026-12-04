# HomeFinance API

Express API for the HomeFinance React application. Passwords, sessions, email verification, and TOTP/recovery flows use Better Auth. Household membership and invitation authorization remain application-owned.

## Household data isolation rules

- A household ID sent by a browser is only a requested scope, never proof of access.
- `requireAuthenticated` hashes the opaque session cookie and resolves it to a non-revoked, unexpired database session with MFA verified. It does not trust identity or household IDs from request bodies.
- `requireHouseholdMembership` loads an active `household_memberships` row for the authenticated user and the requested household, then attaches a verified `householdContext` to the request. Non-members receive the same not-found response as unknown households.
- Mount household routes beneath `/api/households/:householdId` so both server-side guards run before handlers.
- Pass the verified household context into repository methods; every query for household-owned data must include that household ID.
- Use the household-scoped foreign keys in the migration to prevent records from referencing a member or account in another household.
- Household ownership labels do not change visibility: all active household members share the household finance data. Validate that `ownership_type` and `owner_user_id` agree in the server before saving an account label.
- Invitation tokens are stored as hashes. Better Auth owns session-token handling and cookie security.
- Better Auth encrypts TOTP secrets and recovery codes using `BETTER_AUTH_SECRET`; keep that key outside the database and repository.
- Keep audit metadata minimal. Never include passwords, session tokens, TOTP secrets, full statement rows, or transaction descriptions.

## First-owner setup

Public registration is closed by a server-side one-time gate. Set `OWNER_BOOTSTRAP_SECRET` to a random value locally and only submit it as `X-HF-Bootstrap-Token` with the first Better Auth email/password signup request. The API atomically consumes the database bootstrap claim before user creation; concurrent or later signup attempts are rejected. Email verification is required before the account can create the household. Then call `POST /api/onboarding/household` with the verified session cookie and `{ "name": "My Household", "reportingCurrency": "USD", "timezone": "America/Los_Angeles" }`. The endpoint transactionally creates the household and its owner membership and can run only once for the claimed owner.

In local development, the verification link is printed to the backend terminal because no mail provider is configured. Production email delivery is not configured yet; a production signup would remain unverified and unable to sign in until a real delivery provider is added. Configure that provider before opening owner onboarding in production.

Apply `migrations/0003_owner_bootstrap.sql` before starting this version. If account creation fails after the one-time claim is consumed, do not reopen registration generally; confirm there are no users and reset only the singleton row locally before retrying. The invite flow will use a separate token-validation path in HF-04. The session guard calls Better Auth with cookie-cache bypass enabled and requires a verified email; MFA enforcement at the application route layer remains part of HF-05 completion.

## Database foundation

`migrations/0001_household_foundation.sql` defines households, memberships, invitations, account labels, and audit events. `migrations/0002_better_auth.sql` adds Better Auth identity, credential, session, verification, and TOTP tables. `migrations/0003_owner_bootstrap.sql` initializes the one-time owner claim. Transaction and budget tables will be added in later milestones.

Copy `.env.example` to `.env` for local development and fill in local database credentials plus a unique `BETTER_AUTH_SECRET`. Run `npm run db:check` to confirm the app account can connect. The database pool is created on first use with `getDatabasePool()`; TLS should be enabled for hosted database connections after confirming the host's certificate settings. `.env` is ignored by Git.
