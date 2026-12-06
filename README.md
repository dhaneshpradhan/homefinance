# HomeFinance

For first local owner setup, apply `backend/migrations/0003_owner_bootstrap.sql`, set a private `OWNER_BOOTSTRAP_SECRET` in `backend/.env`, and use the **First-time setup** link in the app. The local email verification URL appears in the backend terminal. After verification, set up an authenticator and create the household. Owners can create household invitations in **Household settings**; each invite link is shown once for manual sharing. Before using invitations, apply `backend/migrations/0004_invitation_reservations.sql`. Production email delivery and member removal remain pending.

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

Open the local address printed by Vite. The page checks the API health endpoint through the development proxy. The current UI and health endpoint do not query the database or use financial data. The initial household schema is in `backend/migrations/0001_household_foundation.sql`.
