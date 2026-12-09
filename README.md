# HomeFinance

For first local owner setup, apply `backend/migrations/0003_owner_bootstrap.sql`, set a private `OWNER_BOOTSTRAP_SECRET` in `backend/.env`, and use the **First-time setup** link in the app. With Brevo configured, verification links and household invitations are emailed; without it during local development, verification links appear in the backend terminal and invitation links can be copied as a fallback. Apply migrations `0004_invitation_reservations.sql` and `0005_statement_imports.sql` before using invitations and saved statement imports. Production requires Brevo sender verification and private API-key configuration. Member removal remains pending.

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

Open the local address printed by Vite. The import preview parses PDF files in the browser and does not upload the original statement. After review, selected transaction rows are saved to the household database. Apply migrations 0001 through 0005 and run `npm run db:check` before importing. The health endpoint does not query financial data.
