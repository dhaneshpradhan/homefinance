# HomeFinance

HomeFinance is a private household finance app for monthly transaction review. Product scope and tracked work are documented in [PRD.md](PRD.md) and [USER_STORIES.md](USER_STORIES.md).

## Current stack

- React and TypeScript frontend in `frontend/`
- Node.js and Express API in `backend/`
- MySQL/MariaDB will be added in a later milestone

## Run locally

Install Node.js 24 LTS and npm. In one Terminal window:

```sh
cd backend
npm install
npm run dev
```

In a second Terminal window:

```sh
cd frontend
npm install
npm run dev
```

Open the local address printed by Vite. The page checks the API health endpoint through the development proxy. No database or financial data is used by this starter.
