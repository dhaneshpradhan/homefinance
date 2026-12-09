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
- Transaction-edit audit records list changed field names and include before/after category and status values; merchant descriptions, review notes, and full transaction rows are not copied into audit metadata.

## First-owner and authenticator setup

Public registration is closed by a server-side one-time gate. Set `OWNER_BOOTSTRAP_SECRET` to a random value locally and only submit it as `X-HF-Bootstrap-Token` with the first Better Auth email/password signup request. The API atomically consumes the database bootstrap claim before user creation; concurrent or later signup attempts are rejected. Email verification and authenticator enrollment are required before the account can create the household. `POST /api/onboarding/household` transactionally creates the household and its owner membership and can run only once for the claimed owner.

Email verification uses Brevo when `BREVO_API_KEY` and `EMAIL_FROM_ADDRESS` are configured. In local development without those settings, the verification link is printed to the backend terminal. Production signup requires configured email delivery. Set the API key only in `backend/.env` locally or in the hosting provider's private environment settings; never commit it.

Authenticator setup uses the Better Auth TOTP plugin. The frontend displays the setup key locally for manual entry into an authenticator app, verifies a code before enabling MFA, and shows recovery codes once. After enrollment, all sessions are revoked and the user signs in again with password plus TOTP. The household middleware requires MFA-enabled sessions.

Apply `migrations/0003_owner_bootstrap.sql` for first-owner onboarding and `migrations/0004_invitation_reservations.sql` for invitation sign-up before starting this version. If account creation fails after the one-time owner claim is consumed, do not reopen registration generally; confirm there are no users and reset only the singleton row locally before retrying. The session guard calls Better Auth with cookie-cache bypass enabled and requires a verified email and enabled authenticator before household routes proceed.

## Household invitations

Only active household owners can create, list, resend, or revoke invitations. Tokens contain 32 random bytes; only their SHA-256 hashes are stored. A token expires after seven days and can be accepted once by a verified, MFA-enabled account whose email matches the invitation. Acceptance, membership creation/reactivation, and audit recording run in one transaction. Owners can invite without a product-level member cap; an operational throttle limits one owner to 25 invitation links created per household per hour.

After an invitation is committed, the API sends a Brevo transactional email containing the one-time invitation link. Resending rotates the token, invalidates the previous link, and emails the replacement. If Brevo is not configured locally or a send fails, the owner can copy the one-time link from the UI. Production invitation creation requires configured email delivery. The email contains the household name and invitation link only, never statement or transaction data. The raw token is not logged or stored in readable form; invite URLs are bearer secrets intended only for the invited person. Email verification remains required for invited accounts.

## Database foundation

`migrations/0001_household_foundation.sql` defines households, memberships, invitations, account labels, and audit events. `migrations/0002_better_auth.sql` adds Better Auth identity, credential, session, verification, and TOTP tables. `migrations/0003_owner_bootstrap.sql` initializes the one-time owner claim. `migrations/0004_invitation_reservations.sql` binds invited sign-ups to their invitation without placing the raw link token in verification callback URLs. `migrations/0005_statement_imports.sql` creates household-scoped import batches and transaction rows. It stores a SHA-256 fingerprint of the selected PDF to prevent exact-file re-imports, but never stores the PDF itself. `migrations/0006_transaction_review.sql` adds household categories, transaction review notes/status/versioning, and edit attribution. `migrations/0007_financial_classifications.sql` adds transaction classifications, allocation records, paired transfers, dismissed transfer suggestions, and linked refunds. Apply migrations 0005 through 0007 manually before using statement imports, transaction review, or financial classifications; `npm run db:check` verifies the schema markers and tables.

### Financial review rules (HF-08)

`signed_amount_minor` preserves the amount and sign printed on each account statement. Credit-card statements may use a different sign convention from checking statements. Purchase splits and mortgage component breakdowns are deferred from the current MVP; mortgage transactions can be categorized as one expense.

`POST /transactions/:transactionId/transfer-candidates` suggests equal absolute amounts in another household account, same currency, and within five days. It accepts opposite signs generally and same signs when both descriptions identify a payment. This accommodates different statement sign conventions; the household member must inspect and confirm every pair. `POST /transactions/transfers` confirms the pair atomically and records it as a transfer; `POST /transactions/transfers/dismiss` suppresses that pair as a suggestion; `DELETE /transactions/:transactionId/transfer` unlinks a mistaken match and returns both rows to review. Both statement rows remain in the ledger; they are linked rather than treated as duplicate imports.

`POST /transactions/:transactionId/refund-candidates` finds prior categorized expenses in the same household, same currency, within 365 days, whose remaining category amount can cover the refund. `POST /transactions/refunds` links a selected purchase and category atomically; it preserves the refund's statement sign and prevents linked refunds from exceeding the amount allocated to that category. A refund without a link remains unclassified for manual review.

The allocation endpoints remain in the backend but are not exposed in the current transaction screen. Classification links and allocation changes are household-scoped and audited. Budget/dashboard actuals that consume transfer and refund classifications are delivered in HF-09.

## Statement imports

The browser parses supported PDF files locally, then sends only the user-selected, corrected transaction rows and the PDF's SHA-256 fingerprint. `POST /api/households/:householdId/imports` validates account membership, row fields, dates, amounts, category ownership, and idempotency inside a database transaction. Exact-file re-imports are rejected; likely duplicate rows return `409` until the user confirms each one. `GET /api/households/:householdId/imports` lists imported statement batches for the authorized household; `GET /api/households/:householdId/imports/:batchId` returns a saved batch and its rows. `GET/POST /api/households/:householdId/categories` lists or creates shared categories; `PATCH /categories/:categoryId` archives/restores a category without deleting assignments. `POST /api/households/:householdId/transactions/category-suggestions` compares incoming descriptions only with categorized transactions in that same household; it returns suggestions but does not save or change any category. `POST /transactions/:transactionId/similar-uncategorized` returns matching uncategorized household rows for review, and `POST /transactions/category-assignments` atomically applies up to 100 user-selected matches with version checks and audit records. `GET /api/households/:householdId/transactions` accepts month, account, category, status, description-search, amount-range, limit, and offset filters. `PATCH /transactions/:transactionId` edits review fields with an optimistic version check. Responses use `Cache-Control: no-store`; original PDFs and full file contents are never sent to the API.

Copy `.env.example` to `.env` for local development and fill in local database credentials plus a unique `BETTER_AUTH_SECRET`. For email delivery, set a Brevo API key and a sender address that Brevo has verified; do not use the example sender until its domain is verified. Apply migrations 0001 through 0007, then run `npm run db:check` to confirm the app account can connect and the schema is current. The database pool is created on first use with `getDatabasePool()`; TLS should be enabled for hosted database connections after confirming the host's certificate settings. `.env` is ignored by Git.
