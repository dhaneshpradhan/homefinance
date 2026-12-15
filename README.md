# HomeFinance

For first local owner setup, apply `backend/migrations/0003_owner_bootstrap.sql`, set a private `OWNER_BOOTSTRAP_SECRET` in `backend/.env`, and use the **First-time setup** link in the app. Configure Brevo to receive account-verification emails; the backend does not print verification links or user emails to logs. Invitation links can be copied as a fallback. Apply migrations `0004_invitation_reservations.sql`, `0005_statement_imports.sql`, `0006_transaction_review.sql`, and `0007_financial_classifications.sql`, plus `0008_monthly_budgets.sql` before using invitations, statement imports, transaction review, financial classifications, and monthly budgets. Production requires Brevo sender verification and private API-key configuration. Owners can remove active non-owner members; ownership transfer is not supported yet.

HomeFinance is a private household finance app for monthly transaction review. Product scope and tracked work are documented in [PRD.md](PRD.md) and [USER_STORIES.md](USER_STORIES.md).

## Current stack

- React and TypeScript frontend in `frontend/`
- Node.js and Express API in `backend/`
- Better Auth for individual accounts, server-managed sessions, email verification, and authenticator-app MFA
- MySQL/MariaDB schema migrations and connection pool in `backend/migrations/` and `backend/src/db/`

## Run locally

Install Node.js 24 LTS and npm. Copy the local database template, then edit `backend/.env` with the password you created for `homefinance_app` (never commit this file):

```sh
cp backend/.env.example backend/.env
chmod 600 backend/.env
```

Run the database connection check once:

```sh
cd backend
npm run db:check
```

In one Terminal window, start the API:

```sh
cd backend
npm install
npm run dev
```

In a second Terminal window, start the frontend:

```sh
cd frontend
npm install
npm run dev
```

Open the local address printed by Vite. The import preview parses supported text-based PDFs in the browser and does not upload the original statement. It recognizes Chase-style multi-line “Date of Transaction” and merchant/amount headers, including two-digit statement years; review any flagged rows and correct them before importing. Category suggestions compare descriptions against previously categorized transactions in the same household; the choices remain editable and no external AI service is involved. When a category is assigned, you can review and individually or batch approve strong matches among existing uncategorized transactions. After review, selected transaction rows and chosen categories are saved to the household database. Apply migrations 0001 through 0008 and run `npm run db:check` before importing, reviewing, budgeting, or classifying transactions. The health endpoint does not query financial data.

## Staging build

The root `package.json` builds the Vite frontend, compiles the Express API, and copies the frontend assets into `backend/public` for same-origin hosting. It explicitly includes development tools during compilation, even when Hostinger sets `NODE_ENV=production`, then removes frontend build dependencies and backend development dependencies from the production artifact. `backend/public` is generated and ignored by Git. From the repository root, run `npm install --package-lock-only --ignore-scripts` once to create the root lockfile, then `npm run build`. For Hostinger Node.js hosting, use the repository root as the app root, Node.js 24, `npm run build` as the build command, and `backend/dist/index.js` as the entry file. Set the environment variables in Hostinger rather than committing `.env` files. Use a separate staging database and synthetic financial data only. The server honors Hostinger's `PORT` variable and listens on `0.0.0.0` by default.

## Tests and coverage

Use synthetic test data only. From `frontend/`, run `npm test` or `npm run test:coverage`. From `backend/`, run `npm test` or `npm run test:coverage`. Coverage reports intentionally include untested production source files. Coverage is being expanded incrementally and has not reached the 85% project goal yet; current frontend tests cover PDF statement parsing and sign-in/MFA UI behavior, and backend tests cover analytics calculations and email delivery behavior.
