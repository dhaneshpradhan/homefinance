# HomeFinance implementation backlog

**Purpose:** Track implementation from setup through a secure monthly-review release.  
**Source of truth:** `PRD.md` is the product requirements baseline.  
**Status:** HF-09 and HF-11 code is implemented; their verification tasks remain open. HF-12 source review and local checks are underway; hosting and restore gates remain open. HF-10 is deferred. HF-11 is in-app spending insights; Excel export is deferred.
**Stack:** React + TypeScript, Node.js, MySQL/MariaDB; initial hosting target is Hostinger Premium at `finance.dhanesh.org`.

This backlog is organized as demonstrable stories. Each task is a checkbox so work can be tracked in GitHub Issues/Projects or in this file. Estimates are relative complexity points, not elapsed time or a cost quote. They help show where the work is concentrated; refine them after the first story.

## Complexity overview

| ID | Story | Size | Depends on |
|---|---|---:|---|
| HF-01 | GitHub, hosting, and environment foundation | 5 | — |
| HF-02 | App shell and responsive navigation | 3 | HF-01 |
| HF-03 | Household data model and authorization foundation | 5 | HF-01 |
| HF-04 | Owner onboarding and multi-member invitations | 8 | HF-02, HF-03 |
| HF-05 | Password sign-in and authenticator MFA | 8 | HF-03, HF-04 |
| HF-06 | PDF statement preview and safe import | 8 | HF-03, HF-05 |
| HF-07 | Transaction review and custom categories | 5 | HF-06 |
| HF-08 | Transfer and refund correctness | 5 | HF-07 |
| HF-09 | Shared monthly budget and dashboard | 5 | HF-07, HF-08 |
| HF-10 | Monthly review workflow (deferred) | 3 | HF-09 |
| HF-11 | In-app spending insights | 5 | HF-08, HF-09 |
| HF-12 | Security verification and release readiness | 8 | HF-01–HF-11 |
|  | **Total** | **71 points** |  |

**Relative size guide:** 1–2 small, 3 medium, 5 large, 8 very large or uncertain. HF-04, HF-05, HF-06, HF-08, and HF-12 carry the most uncertainty and should be re-estimated when their design is concrete.

## HF-01 — GitHub, hosting, and environment foundation

**As the project owner,** I want a private, repeatable development and hosting foundation so the app can be built and demonstrated without disturbing the WordPress site.

**Demonstrable deliverable:** A private GitHub repository builds and deploys a non-sensitive starter page to `finance.dhanesh.org`, while `dhanesh.org` continues to serve the existing WordPress site.

**Complexity:** 5 points
**Dependencies:** None

Tasks:

- [x] Create a GitHub account.
- [x] Enable MFA on the GitHub account and save recovery codes securely.
- [x] Create a private HomeFinance repository with `main` as the default branch, add `README.md` and `.gitignore`, and commit/push the planning documents.
- [ ] Enforce branch protection on `main` when the repository plan supports it; GitHub currently reports that rules are not enforced for this private repo.
- [x] Add a basic React + TypeScript frontend and Node.js backend structure with local development instructions.
- [ ] Confirm Hostinger Premium can run the selected Node.js app and identify its deployment, environment-variable, database, and logging limits.
- [ ] Create a separate MySQL/MariaDB database and least-privilege application user; keep credentials out of the repository.
- [ ] Configure the `finance.dhanesh.org` subdomain to point to the app without changing the apex `dhanesh.org` WordPress records.
- [ ] Configure HTTPS for the subdomain and verify redirects to HTTPS.
- [ ] Add a harmless health/status page and a deployment workflow from the private GitHub repository.
- [ ] Document how to run locally, deploy a preview, roll back, and store configuration secrets.
- [ ] **Verification:** Confirm the GitHub repo is private, deployment succeeds from a commit, HTTPS works, the database is not publicly exposed, and the WordPress site remains reachable.

**Acceptance criteria:** The starter app is reachable at the subdomain over HTTPS; the main domain is unchanged; secrets are not committed; a fresh developer can follow the README to run the app locally.

## HF-02 — App shell and responsive navigation

**As a household member,** I want a clear app layout so I can find the monthly review features on desktop or phone.

**Demonstrable deliverable:** A navigable, responsive app shell with sign-in, monthly overview, imports, transactions, budget, reports, and household settings destinations.

**Complexity:** 3 points  
**Dependencies:** HF-01

Tasks:

- [x] Set up React + TypeScript application routing and shared page layout.
- [x] Add navigation labels for Overview, Imports, Transactions, Budget, Reports, and Household Settings.
- [x] Add responsive layouts for narrow and wide screens.
- [ ] Add loading, empty, unavailable, and error states for data-driven pages.
- [x] Add accessible labels, keyboard focus, and visible focus states for the shell controls.
- [ ] **Verification:** Check the navigation at desktop and mobile widths and run an accessibility smoke check for keyboard navigation and form labels.

**Acceptance criteria:** A user can navigate the complete MVP shell on desktop and phone sizes; no financial information is shown on public pages.

## HF-03 — Household data model and authorization foundation

**As a household member,** I want every app record associated with my household so household data stays separated.

**Demonstrable deliverable:** Database-backed household, member, account-label, and audit foundations with automated tests proving household scoping.

**Complexity:** 5 points
**Dependencies:** HF-01

Tasks:

- [x] Create and version database migrations for users, households, memberships, invitations, accounts, audit events, and application sessions as appropriate.
- [x] Support many memberships per household; do not hard-code two users or a fixed household-member cap.
- [x] Add household-scoped foreign keys, indexes, and uniqueness constraints where supported by MySQL/MariaDB.
- [x] Build server-side household context resolution from the authenticated session.
- [ ] Require household context in repositories/services for every household-data query and mutation.
- [ ] Create test fixtures for at least two separate households with multiple members in one household.
- [ ] **Verification:** Test cross-household ID access, missing household context, membership removal, and attempted references to another household’s records; all must be denied.

**Acceptance criteria:** Database relations support multiple invited members. A user can only reach records for a household they currently belong to, and authorization is enforced by the server rather than the UI.

## HF-04 — Owner onboarding and multi-member invitations

**As a household owner,** I want to establish my household and invite as many people as needed so each person has their own login.

**Demonstrable deliverable:** Owner setup plus a working invite/accept flow for several members, each with a separate account.

**Complexity:** 8 points  
**Dependencies:** HF-02, HF-03

Tasks:

- [x] Implement a server-enforced, single-use first-owner signup claim; public account creation stays closed without the secret.
- [x] Add a verified-owner-only API operation that transactionally creates the household and initial owner membership.
- [x] Build the owner sign-up, sign-in, and household setup pages; local verification links are available in the backend terminal.
- [ ] Configure Brevo transactional email for account verification and household invitations; verify the sender domain and complete delivery checks without including transaction data in messages.
- [x] Build owner-only invitation create/list/resend/revoke screens and an active-member list; do not impose a product-level fixed member count.
- [x] Send an invitation email after invitation creation or resend; retain a one-time copy-link fallback when delivery is unavailable.
- [x] Generate random single-use invitation tokens, store only SHA-256 token hashes, expire after seven days, and rate-limit invite creation.
- [x] Build invite acceptance with email matching, verified account setup, and required authenticator MFA.
- [x] Support invitation expiry, resend, cancellation, duplicate email, existing-user, and removed-member reactivation cases.
- [x] Audit invite creation, acceptance, resend, and cancellation without logging raw tokens.
- [x] Let owners remove active non-owner members; removed memberships immediately lose access to that household, and the action is audited.
- [ ] Add an ownership-transfer flow; until then, prevent removing the owner.
- [ ] **Verification:** Test concurrent invite acceptance, replayed/expired tokens, non-owner invite attempts, duplicate invites, and adding/removing several household members.

**Acceptance criteria:** The owner can invite multiple users and see membership status. Each invitee gets an individual account. Expired or reused invitations fail safely. Household membership has no fixed product cap, subject to platform protections.

## HF-05 — Password sign-in and authenticator MFA

**As a household member,** I want secure individual sign-in with an authenticator app so only authorized members can access household data.

**Demonstrable deliverable:** Password plus authenticator-code sign-in, MFA enrollment, recovery codes, sign-out, and session revocation work for multiple users.

**Complexity:** 8 points  
**Dependencies:** HF-03, HF-04

Tasks:

- [x] Select and document Better Auth for Node.js email/password sessions and TOTP/recovery, with custom household membership and invitation controls.
- [ ] Store password hashes using a modern slow password-hashing algorithm; never store readable passwords.
- [ ] Implement verified password sign-in, account recovery, rate limits, and generic failure responses.
- [x] Implement per-user TOTP enrollment: show the setup key only during enrollment, confirm enrollment with a valid code, then require MFA for household routes and sign-in.
- [ ] Encrypt each TOTP secret at rest with a key kept outside the database and source repository.
- [ ] Generate single-use recovery codes and store only protected verifiers/hashes; show them once and allow replacement.
- [ ] Use server-managed sessions with secure, HttpOnly, SameSite cookies; regenerate session after sign-in and invalidate server session on logout/revocation.
- [ ] Add MFA reset/recovery that verifies account ownership and invalidates prior authenticator enrollment.
- [ ] **Verification:** Test valid/invalid TOTP, clock-window handling, replayed codes, recovery-code reuse, password reset, session expiry/revocation, CSRF protections, and cross-member session isolation.

**Acceptance criteria:** Every household user signs in separately with password and MFA. Sessions cannot be read from browser storage and can be revoked. Lost-authenticator recovery does not permit access without account verification.

## HF-06 — PDF statement preview and safe import

**As a household member,** I want to select a PDF statement and review extracted transaction rows before import so mistakes and duplicates do not silently enter the ledger.

**Demonstrable deliverable:** Supported text-based PDF statements can be previewed locally in the browser, corrected, imported, and re-imported without silently duplicating all rows.

**Complexity:** 8 points  
**Dependencies:** HF-03, HF-05

Tasks:

- [x] Add import-batch and source-row data structures with household/account ownership.
- [x] Build account-label selection and statement-period detection/confirmation.
- [x] Validate PDF file type, size, page count, and extractable text; reject scanned PDFs and unsupported layouts safely.
- [x] Extract transaction date, description, and amount from the supported statement layouts; preserve page/row references for traceability.
- [x] Parse statement PDFs in the browser so the original statement is not sent to or stored by the server.
- [x] Show extracted rows and a preview before committing transactions.
- [x] Report malformed rows and let the user correct fields or exclude a row explicitly; never silently discard a row.
- [x] Normalize imported amounts to integer minor units and preserve each statement's signed amount convention before commit.
- [x] Detect exact-file re-imports and probable duplicate transactions; require explicit confirmation before including suspected duplicates.
- [x] Ensure original PDFs are released from browser memory after preview/commit or cancellation; do not retain source files.
- [x] Add import idempotency so retries cannot create duplicate rows for the same committed batch/source row.
- [x] Show household members a history of imported statements with account, statement end date, import time, and row count.
- [ ] **Verification:** Test supported text-based PDF samples, selectable-text checks, multi-page tables, wrapped descriptions, missing/ambiguous dates, malformed amounts, empty/scanned files, oversized/page-limit files, repeated rows, and unsupported layouts.

**Acceptance criteria:** The user sees extracted rows, corrects or excludes issues, confirms suspected duplicates, and saves selected transactions to a household-scoped ledger. Retries and exact-file re-imports do not silently duplicate rows. The original PDF is never sent to or retained by HomeFinance.

## HF-07 — Transaction review and custom categories

**As a household member,** I want to review and categorize imported transactions so household spending can be understood by category.

**Demonstrable deliverable:** Members can search and filter imported transactions, assign custom categories, and see who last changed a record.

**Complexity:** 5 points  
**Dependencies:** HF-06

Tasks:

- [x] Create household-scoped expense, income, and transfer category management with archive behavior that keeps existing transaction assignments intact.
- [x] Build a paginated transaction list with month, account, category, status, description, and amount-range filters.
- [x] Build transaction editing for date, description, category, review status, and shared review note.
- [x] Add needs-review and reviewed states; show the import source and retained statement provenance.
- [x] Record editor identity, timestamp, and privacy-minimized before/after category and status changes in the audit trail.
- [x] Handle concurrent edits with transaction version checks and a clear conflict message.
- [x] Suggest categories during statement import by comparing descriptions with categorized transactions from the same household; prefill only strong, unambiguous matches and keep suggestions editable.
- [x] After assigning a category, find similar uncategorized household transactions and offer explicit individual or batch approval with atomic, audited updates.
- [ ] **Verification:** Test category ownership, archived-category behavior, date/filter boundaries, search escaping, unauthorized edits, and concurrent edit conflicts.

**Acceptance criteria:** Household members can review the same shared ledger and categorize/edit permitted items. Every result is household-scoped and edits are attributable.

## HF-08 — Transfer and refund correctness

**As a household member,** I want transfers and refunds represented correctly so monthly spending is not double-counted or misleading.

**Demonstrable deliverable:** A fixture month demonstrates correct treatment of ordinary purchases, a credit-card payment, a transfer pair, and linked/unlinked refunds.

Complexity estimate: 5 points.
**Dependencies:** HF-07

Tasks:

- [x] Define and document the statement amount sign convention.
- [x] Add transfer matching and explicit user confirmation/rejection; exclude confirmed transfers from income and spending.
- [x] Ensure credit-card purchases count once as expenses while card payments are transfers.
- [x] Add refund linking to original purchase and net linked refunds against the original category; route unmatched refunds to review.
- [x] Add service-level invariants and database transaction boundaries to prevent partially saved links.
- [x] Add audit history for classification changes, links, and exclusions.
- [ ] **Verification:** Add unit and database integration tests for one-sided transfers, reversed transfer matches, duplicate card payments, partial/full refunds, and unmatched refunds.

**Deferred from the current MVP:** Splitting purchases and breaking mortgage payments into principal, interest, escrow, and fees. Mortgage transactions can be categorized as one expense.

**Acceptance criteria:** The same financial event is never counted twice. Transfers are confirmed by a household member; linked refunds reduce the original category, and unmatched refunds remain for review.

## HF-09 — Shared monthly budget and dashboard

**As a household member,** I want to compare reviewed spending to one shared monthly budget so the household can spot category variances.

**Demonstrable deliverable:** A selected month shows budget, actuals, remaining amounts, uncategorized items, and category variances that reconcile to the transaction ledger.

**Complexity:** 5 points  
**Dependencies:** HF-07, HF-08

Tasks:

- [x] Add one household budget per calendar month and category allocation records.
- [x] Build budget editing for custom expense categories with optimistic concurrency handling.
- [x] Calculate actuals from eligible transaction allocations; exclude transfers and apply linked refunds per the financial rules.
- [x] Show budget, actual, remaining/over-budget amount, and uncategorized/review-needed count by category and total.
- [x] Add empty states for months without a budget or imports and clearly distinguish zero actual from missing data.
- [x] Keep chart/table labels, accessible color-independent variance indicators, and responsive layout.
- [ ] **Verification:** Test month boundaries, zero allocations, unallocated categories, splits, transfer exclusion, refunds, and dashboard-to-ledger reconciliation.

**Acceptance criteria:** Members see the same budget and actuals. Totals reconcile to transaction allocations, with transfer and refund rules applied consistently.

## HF-10 — Monthly review workflow (deferred)

**Status:** Deferred by product decision. Keep the requirements for later; this story is not a dependency for the current report/insights work.

**As a household member,** I want a shared review state and notes so the household can tell which month is still being reviewed or is complete.

**Demonstrable deliverable:** A month can move from open to in review to complete, with shared notes and visible review status for all members.

**Complexity:** 3 points  
**Dependencies:** HF-09

Tasks:

- [ ] Add monthly review state and shared notes per household/month.
- [ ] Build review page showing uncategorized rows, suspected duplicates, unusual/unallocated items, and budget variances.
- [ ] Allow members to add/edit shared notes and change review state.
- [ ] Record completion member/time and audit state changes.
- [ ] Define what happens when new transactions are imported or edited after a month is marked complete; reopen or flag the review.
- [ ] **Verification:** Test state transitions, edits after completion, multiple members updating notes/status, and month-specific visibility.

**Acceptance criteria:** Every household member sees consistent month status and review notes. A completed month does not conceal later changes or new imports.

## HF-11 — In-app spending insights

**As a household member,** I want visual summaries of reviewed spending so I can spot category patterns and changes over time without exporting a workbook.

**Demonstrable deliverable:** The Overview shows selected-month spending by category and per-category trends across all available statement months. Members can compare all categories together or focus on one category; trend history is independent of the selected review month. Values reconcile with the monthly budget and transaction data.

**Complexity:** 5 points  
**Dependencies:** HF-08, HF-09

Tasks:

- [x] Provide household-authorized summary data for the selected month and all available statement months, using the existing financial rules.
- [x] Show reviewed net spending by expense category for the selected month, with budget context where a target exists.
- [x] Show per-category net spending trends across all available months and an all-categories comparison option; exclude transfers, apply linked refunds in the month they post, and exclude currencies that cannot be converted to the household reporting currency.
- [x] Keep chart values and labels accessible without relying on color alone; provide a table or text alternative for screen readers and small screens.
- [x] Add empty and partial-data states for months without transactions, budgets, or enough history for a trend.
- [ ] **Verification:** Compare chart values with monthly API totals and transaction-ledger fixtures; check refunds, transfers, currencies, empty months, keyboard access, and narrow screens.

**Verification progress:** Three backend unit tests pass for reviewed status, transfer and currency exclusion, allocations, refunds, month gaps, and safe amount bounds. Frontend/backend TypeScript checks, the frontend production build, and frontend lint pass. API-to-budget/ledger reconciliation and keyboard/narrow-screen interaction checks remain open.

**Acceptance criteria:** Household members see useful in-app spending patterns. Visualized totals reconcile with the budget/dashboard and follow the same transfer, refund, review-status, and currency rules.

**Deferred:** Excel workbook export is outside the current feature sequence and can be reconsidered later.

## HF-12 — Security verification and release readiness

**As the project owner,** I want security and recovery checks completed so real financial files are not used before access, storage, and operations have been reviewed.

**Demonstrable deliverable:** A release candidate with documented security decisions, passing isolation tests, verified HTTPS, and a tested backup/restore procedure.

**Complexity:** 8 points  
**Dependencies:** HF-01–HF-11

Tasks:

- [x] Review the PRD security requirements against implemented routes, APIs, database access, invitation flow, and file handling; record findings in `SECURITY_READINESS.md`.
- [ ] Run a multi-household authorization matrix for read, create, update, invitation, and member-removal actions.
- [ ] Verify HTTPS, secure cookies, CSRF protections, CORS policy, security headers, no-store responses, and production error handling.
- [ ] Verify secrets do not appear in Git history, build artifacts, logs, or frontend assets; rotate any secret exposed during development.
- [ ] Verify MFA secret encryption/key location, recovery-code handling, and session revocation behavior.
- [x] Verify PDF files remain in the browser, parser size/page limits are enforced, and extracted transaction data stays household-scoped.
- [ ] Confirm Hostinger at-rest encryption and backup coverage for this plan; document provider-managed controls separately from app controls.
- [ ] Configure backup cadence and create an independent encrypted backup if required by the agreed recovery plan.
- [ ] Perform a restore exercise into a non-production environment and record the result.
- [ ] Run dedicated dependency and secret scanning; triage findings before release. (Local npm audit and limited repository-history pattern scan are recorded in `SECURITY_READINESS.md`.)
- [ ] Complete end-to-end acceptance using synthetic data only; keep real bank exports out of GitHub, issue trackers, logs, and test fixtures.
- [ ] **Verification:** Capture pass/fail evidence for cross-household isolation, PDF parsing limits, dashboard data privacy, MFA recovery, backup restore, and mobile/browser usability.

**Acceptance criteria:** No known unresolved critical/high security issue remains; household isolation tests pass; restore is demonstrated; and the owner explicitly decides when to use real statement data. The backlog does not itself authorize deployment.

## Suggested build order

Implement stories in dependency order: HF-01 → HF-02/HF-03 → HF-04/HF-05 → HF-06 → HF-07 → HF-08 → HF-09 → HF-11 → HF-12. HF-10 is deferred and does not block HF-11. HF-02 and HF-03 can proceed in parallel after the repository and development environment exist.

## Tracking notes

- Check off a task only after its acceptance evidence exists (for example, a merged change, passing automated test, documented configuration, or demonstrated workflow).
- Keep credentials, real transaction exports, recovery codes, and authenticator QR codes out of source control and work tickets.
- Record new scope or changed decisions in the PRD first, then update affected stories.
- Re-estimate stories after implementation begins; these point values are planning estimates, not promises.
