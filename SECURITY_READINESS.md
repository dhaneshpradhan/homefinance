# HomeFinance security readiness

**Status:** In progress. Do not use real financial statements until the open hosting, access, and recovery checks below are completed.  
**Assessment date:** 2026-12-14  
**Scope:** Source review and local automated checks only. No Hostinger settings, public HTTPS endpoint, production database, or backup restore was tested.

## Verified in source and local checks

- Household routes are mounted behind authenticated-session and active-membership middleware. The middleware requires a verified email and enabled MFA, scopes membership lookup by both household and user, and returns the same `404` for a nonmember and an unknown household.
- Automated middleware tests cover missing/unverified sessions, MFA disabled, active member access, nonmember denial, and fail-closed auth/database errors. They do not yet exercise a complete endpoint-by-endpoint authorization matrix.
- The owner can soft-remove an active non-owner member. The write is household-scoped, transactional, and audited without member email or transaction details. Tests prove a still-valid session is denied access to the removed household immediately; the session can remain valid for other households. Owners are protected from removal until ownership transfer is implemented.
- All application write routes compare the request origin with `FRONTEND_ORIGIN`. Better Auth has a matching trusted origin and rate limiting enabled. The deployment should serve the UI and API on one origin or configure a reviewed same-site proxy; no permissive CORS middleware is configured.
- Production auth configuration now requires both `BETTER_AUTH_URL` and `FRONTEND_ORIGIN` to use HTTPS and explicitly enables Secure cookies; HttpOnly and SameSite=Lax are also set explicitly. Verify the actual `Set-Cookie` header after staging deployment.
- The API now sets `Cache-Control: no-store`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `Cross-Origin-Resource-Policy` across responses. HSTS is emitted only in production and does not include sibling subdomains, so the apex WordPress site is unaffected. HTTPS and headers still need an external check.
- Unmatched API paths return a generic JSON `404`, and the final error handler hides internal exception text. Oversized request bodies receive a generic `413` response.
- The PDF parser runs in the browser and rejects files over 10 MB, files over 30 pages, and extracted text over one million characters. The original PDF is not sent to the API; imports send selected transaction rows and a statement fingerprint.
- Better Auth's installed TOTP plugin encrypts TOTP secrets and is configured to encrypt recovery codes using `BETTER_AUTH_SECRET`. The app removes older sessions after successful second-factor verification. Protect this key outside the database, and verify the deployed MFA enrollment, recovery, and sign-out behavior.
- `backend/.env` is ignored by Git and is not tracked. Pattern scans of repository history and current build artifacts found no matches for common Brevo, GitHub, AWS, or private-key formats. This was not a dedicated secret-scanner run. Local verification URLs are no longer written to logs.
- `npm audit --omit=dev` reports no known vulnerabilities in backend or frontend production dependencies. The full backend audit reports four moderate advisories in the development-only coverage toolchain (`c8`, `glob`, `minimatch`, and `test-exclude`); there are no high or critical advisories. Frontend full audit reports none.
- Synthetic-data backend tests cover authentication/membership guards, request-origin checks, no-store responses, import validation, selected financial route validation, budget/review/analytics logic, email delivery behavior, and security headers. Coverage remains below 85% overall; see `backend/README.md` and run the coverage script for the current report.

## Must complete before real data

- [ ] Deploy only a staging build first; set `NODE_ENV=production`, `BETTER_AUTH_URL=https://…`, `FRONTEND_ORIGIN=https://…`, and secrets in private Hostinger settings. Never put secrets in the frontend build or GitHub.
- [ ] Verify the staging site redirects HTTP to HTTPS, sends Secure/HttpOnly/SameSite session cookies, emits the expected security headers, rejects untrusted mutation origins, and exposes no debug errors.
- [ ] Confirm the Hostinger database is private, use a least-privilege application user, and enable/verify TLS for database connections when the connection is remote. Record Hostinger's exact at-rest encryption and backup coverage for this plan.
- [ ] Complete endpoint-level cross-household tests for reads and writes, including invitations, accounts, imports, transactions, budget, and analytics. Include owner/member role checks.
- [ ] Implement ownership transfer before allowing owner removal; owner removal is blocked in the current app.
- [ ] Configure database backup cadence and a separate encrypted backup if needed. Restore one into a nonproduction database and record evidence.
- [ ] Run a dedicated secret scan over repository history and deployment artifacts; rotate any credential ever committed or exposed.
- [ ] Complete synthetic-data end-to-end checks on desktop and mobile, including sign-in, authenticator recovery, PDF import, household isolation, and rollback.
- [ ] Review the remaining dependency advisories in the development-only coverage toolchain and record the disposition.
- [ ] Only after all checks pass, decide whether to use real statement data. This document does not authorize a deployment.
