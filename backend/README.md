# HomeFinance API

Express API for the HomeFinance React application. Passwords, sessions, email verification, and TOTP/recovery flows use Better Auth. Household membership and invitation authorization remain application-owned.

## Household data isolation rules

- A household ID sent by a browser is only a requested scope, never proof of access.
- `requireAuthenticated` asks Better Auth for a database-backed session with cookie-cache bypass, then requires verified email and enabled MFA. It does not trust identity or household IDs from request bodies.
- `requireHouseholdMembership` loads an active `household_memberships` row for the authenticated user and the requested household, then attaches a verified `householdContext` to the request. Non-members receive the same not-found response as unknown households.
- Mount household routes beneath `/api/households/:householdId` so both server-side guards run before handlers.
- Pass the verified household context into repository methods; every query for household-owned data must include that household ID.
- Use the household-scoped foreign keys in the migration to prevent records from referencing a member or account in another household.
- Household ownership labels do not change visibility: all active household members share the household finance data. Validate that `ownership_type` and `owner_user_id` agree in the server before saving an account label.
- Invitation tokens are stored as hashes. Better Auth owns session-token handling and cookie security.
- Better Auth encrypts TOTP secrets and recovery codes using `BETTER_AUTH_SECRET`; keep that key outside the database and repository. A successful TOTP or recovery-code verification removes older sessions for that user.
- Keep audit metadata minimal. Never include passwords, session tokens, TOTP secrets, full statement rows, or transaction descriptions.

## First-owner and authenticator setup

Public registration is closed by a server-side one-time gate. Set `OWNER_BOOTSTRAP_SECRET` to a random value locally and only submit it as `X-HF-Bootstrap-Token` with the first Better Auth email/password signup request. The API atomically consumes the database bootstrap claim before user creation; concurrent or later signup attempts are rejected. Email verification and authenticator enrollment are required before the account can create the household. `POST /api/onboarding/household` transactionally creates the household and its owner membership and can run only once for the claimed owner.

In local development, the email verification link is printed to the backend terminal because no mail provider is configured. Production email delivery is not configured yet; a production signup would remain unverified and unable to sign in until a real delivery provider is added. Configure that provider before opening owner onboarding in production.

Authenticator setup uses the Better Auth TOTP plugin. The frontend displays the setup key locally for manual entry into an authenticator app, verifies a code before enabling MFA, and shows recovery codes once. After enrollment, all sessions are revoked and the user signs in again with password plus TOTP. The household middleware requires MFA-enabled sessions.

Apply `migrations/0003_owner_bootstrap.sql` for first-owner onboarding and `migrations/0004_invitation_reservations.sql` for invitation sign-up before starting this version. If account creation fails after the one-time owner claim is consumed, do not reopen registration generally; confirm there are no users and reset only the singleton row locally before retrying. The session guard calls Better Auth with cookie-cache bypass enabled and requires a verified email and enabled authenticator before household routes proceed.

## Household invitations

Only active household owners can create, list, resend, or revoke invitations. Tokens contain 32 random bytes; only their SHA-256 hashes are stored. A token expires after seven days and can be accepted once by a verified, MFA-enabled account whose email matches the invitation. Acceptance, membership creation/reactivation, and audit recording run in one transaction. Owners can invite without a product-level member cap; an operational throttle limits one owner to 25 invitation links created per household per hour.

In local development, an invitation link is returned once to the authenticated owner and shown in the UI for manual sharing. The raw token is not written to application logs or stored in readable form. Production invitation creation currently fails closed until email delivery is configured. Invite URLs are bearer secrets; share them only with the invited person.

## Database foundation

`migrations/0001_household_foundation.sql` defines households, memberships, invitations, account labels, and audit events. `migrations/0002_better_auth.sql` adds Better Auth identity, credential, session, verification, and TOTP tables. `migrations/0003_owner_bootstrap.sql` initializes the one-time owner claim. `migrations/0004_invitation_reservations.sql` binds invited sign-ups to their invitation without placing the raw link token in verification callback URLs. Transaction and budget tables will be added in later milestones.

Copy `.env.example` to `.env` for local development and fill in local database credentials plus a unique `BETTER_AUTH_SECRET`. Run `npm run db:check` to confirm the app account can connect. The database pool is created on first use with `getDatabasePool()`; TLS should be enabled for hosted database connections after confirming the host's certificate settings. `.env` is ignored by Git.
