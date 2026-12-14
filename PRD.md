# HomeFinance Product Requirements Document

**Version:** 1.0  
**Status:** Baseline for implementation  
**Product address:** `finance.dhanesh.org`  
**Initial stack:** React with TypeScript, Node.js, and MySQL/MariaDB  
**Initial hosting target:** Existing Hostinger Premium plan

## 1. Product summary

HomeFinance is a private household finance web app for household members to complete a monthly review together. A household member uploads a bank or card transaction export, reviews and categorizes the imported activity, compares spending with one shared monthly budget, and views in-app spending insights.

The app is not a bank aggregator. It does not collect bank credentials or automatically pull transactions. Users sign in individually, and only invited members of the household can access its data.

## 2. Problem and opportunity

The household currently has to visit multiple financial institutions, gather transaction history, categorize expenses, and maintain a shared spreadsheet. HomeFinance should make the review repeatable and easier to reconcile while preserving member control over categorization and financial decisions.

## 3. Goals

- Provide one shared place for a household to conduct a monthly finance review, with as many invited members as the owner needs.
- Import monthly transaction exports without connecting to bank accounts.
- Make transaction categorization, splits, transfers, refunds, and review status understandable and correct.
- Compare monthly spending against one shared budget with custom categories.
- Visualize category spending and month-over-month trends in the app.
- Prevent public access and prevent access across household boundaries.
- Use a stack that can be developed from GitHub and initially hosted using the existing Hostinger plan.

## 4. Non-goals for the first release

- Daily expense entry, daily alerts, or daily budget projections.
- Plaid or any other automatic bank connection.
- Bank login credential collection or payment initiation.
- Promotional or marketing email. Transactional account verification and household invitation messages are in scope.
- OCR for scanned/image-only statements and support for every bank's PDF layout.
- Investment tracking, bill payment, tax preparation, credit scoring, or financial advice.
- Offline transaction access or offline editing.
- Multiple currencies in one household budget.

## 5. Users and access model

### Household owner

Creates the initial HomeFinance account and household, configures categories and budget, and manages household membership by inviting or removing members. The owner decides how many people to invite; the product has no fixed household-member cap.

### Household member

Accepts a household invitation and creates a separate login. Every invited household member can participate in the same monthly reviews and view or edit shared household transactions, categories, budgets, and review notes.

### Public visitor

Can see only the sign-in or controlled first-time setup screens. A visitor cannot view financial data, transaction exports, reports, or uploaded files.

### Account and household onboarding

1. The first person completes a controlled owner sign-up, verifies their email, and creates the household.
2. The owner enrolls an authenticator app and saves one-time recovery codes.
3. The owner sends a single-use, expiring invitation to each person they want to add.
4. Each invited person verifies their email, sets up their own authenticator app, and joins the household.
5. After initial setup, joining requires an invitation; general public registration is disabled.
6. Every request for household data is authorized on the server against the signed-in user’s household membership.

The exact first-owner setup gate, authenticator-secret protection, session settings, and recovery procedure will be finalized during the relevant implementation phase.

## 6. Primary user journey

1. A member signs in at `finance.dhanesh.org` with their password and authenticator code.
2. They select a month and household account label, such as Checking or Visa.
3. They select a household account label and choose a supported, text-based PDF statement. HomeFinance does not ask for bank credentials.
4. The browser extracts transaction rows locally and previews dates, descriptions, amounts, repeated rows, and parsing issues; the original PDF is not sent to the server.
5. The member reviews the extracted rows and confirms them before import.
6. Household members categorize transactions, split mixed purchases, match transfers, link refunds, and leave shared notes.
7. The monthly overview shows categorized spending compared with budget, along with uncategorized and review-needed items.
8. Members use in-app category and trend visualizations to discuss the month. Shared review status and workbook export are deferred.

## 7. Functional requirements

Priorities: **P0** required for first household use; **P1** required for a complete monthly workflow; **P2** future enhancement.

### Identity and household access

- **FR-01 (P0):** Each person has an individual login; household members do not share credentials.
- **FR-02 (P0):** The app supports controlled first-owner account creation and household setup.
- **FR-03 (P0):** The owner can send an expiring, single-use household invitation by email and resend or revoke it. If delivery fails, the owner can copy the one-time link as a fallback. The product imposes no fixed member-count cap; the owner controls household membership, subject to reasonable platform abuse protections.
- **FR-04 (P0):** Sign-in requires a password and authenticator-app code after MFA enrollment.
- **FR-05 (P0):** The server checks household membership on every read and write of household data. Every current household member shares the household finance data.
- **FR-06 (P0):** A user outside the household, a logged-out visitor, or a guessed record URL cannot access household data.
- **FR-07 (P1):** Users can log out, reset a forgotten password through a verified flow, revoke sessions, and use recovery codes if their authenticator is unavailable.

### Monthly imports

- **FR-08 (P0):** A member can select a supported text-based PDF statement and associate it with a household account label.
- **FR-09 (P0):** The app extracts and previews transaction rows in the browser before committing transactions; supported layouts are identified and unsupported layouts are rejected for review.
- **FR-10 (P0):** The app validates dates and amounts, reports malformed rows, and never silently drops data.
- **FR-11 (P0):** Re-imports are detected; likely duplicate rows are flagged for review rather than silently counted twice.
- **FR-12 (P0):** The original PDF is parsed in the browser and is never uploaded to or retained by the server. The browser releases the file after parsing or cancellation; size and page limits are enforced before parsing.
- **FR-13 (P1):** The app can remember supported statement parsing preferences for later imports from the same account or institution.

### Transaction review and categories

- **FR-14 (P0):** Members can view, search, filter, and categorize imported transactions.
- **FR-15 (P0):** Members can create and manage household-defined expense, income, and transfer categories.
- **FR-16 (P0):** Members can split one transaction across multiple categories; allocation totals must equal the transaction amount.
- **FR-17 (P0):** Transfers between household accounts are excluded from income and expense totals.
- **FR-18 (P0):** Credit-card purchases count as expenses; paying the card is a transfer and is not counted as a second expense.
- **FR-19 (P0):** A refund linked to an original purchase reduces the original category’s net spending; unmatched refunds remain reviewable.
- **FR-20 (P1):** Mortgage payments can be split into known principal, interest, escrow, and fees. Unknown components remain unallocated for review rather than being misrepresented.
- **FR-21 (P0):** Members can mark an item reviewed and add shared notes; changes record the member and time.

### Shared monthly budget and in-app insights

- **FR-22 (P0):** The household has one shared budget per month with amounts assigned to custom categories.
- **FR-23 (P0):** The monthly overview shows actual eligible spending against category and total budget.
- **FR-24 (P0):** Uncategorized, duplicate-suspected, and otherwise review-needed items are visible and actionable.
- **FR-25 (P1, deferred):** Members can set a month to open, in review, or complete, with shared review notes. This feature is deferred from the current implementation sequence.
- **FR-26 (P1):** The in-app overview visualizes reviewed monthly spending by expense category and compares each category with its budget.
- **FR-27 (P1):** The in-app overview shows per-category net spending trends across all calendar months covered by imported household transactions, including empty months between the first and latest transaction months. Members can choose one expense category or view all categories together. The trends are independent of the selected review month. Transfers are excluded, linked refunds reduce spending in the month they post, and transactions in unsupported currencies are excluded. Values reconcile with the transaction and budget summaries.
- **Deferred from the current sequence:** Monthly Excel workbook export. The app should provide useful insights in the UI first; spreadsheet export can be reconsidered later.

## 8. Data and financial rules

- Store transaction money in integer minor units, with a currency code; do not use floating-point for arithmetic.
- Retain normalized transaction fields and import batch/row references needed to trace an imported item.
- Count posted/confirmed transaction allocations in monthly actuals. Pending bank activity is outside the MVP because there is no bank sync.
- Keep transaction ledger effect separate from category/budget allocation.
- A transaction split creates multiple allocations, not multiple copies of the transaction.
- Exclude confirmed transfer pairs and credit-card payments from spending and income totals.
- Net linked refunds against the original category and show unmatched refunds for review.
- Use the transaction date extracted from the PDF unless the user corrects it; use household timezone for month boundaries and display.
- Keep a shared audit trail for imports, edits, review completion, invitation changes, and authentication security events without logging full statement contents or passwords.

## 9. Privacy and security requirements

- Use HTTPS for every authenticated page and API request.
- Store password hashes using a modern password-hashing algorithm; never store readable passwords.
- Use server-managed sessions in secure cookies. Do not store authentication secrets in browser local storage.
- Require authenticator-app MFA for household members; protect per-user TOTP secrets and recovery codes.
- Authorize each operation server-side using verified household membership. UI hiding is not an access control.
- Use database constraints and household-scoped queries to reduce cross-household reference and access errors.
- Give the app a least-privilege database account; keep database credentials and encryption keys out of GitHub and frontend bundles.
- Validate PDF type, size, page count, and content; process the original statement locally in the browser and do not transmit or retain it; safely render extracted text.
- **Deferred with Excel export:** Prevent formula injection in any future workbook by escaping user-supplied strings that spreadsheet software could interpret as formulas.
- Apply no-store caching to sensitive responses and avoid transaction descriptions in logs and analytics.
- Confirm Hostinger’s exact database and backup at-rest encryption coverage for the selected plan. Use HTTPS in transit independently of at-rest protection.
- Maintain backups and document a restore procedure before using real financial data. Exact backup cadence, independent encrypted copy, and restore checks are decided during deployment/security work.
- Security review and authorization tests are release gates before real statements are used.

## 10. Experience requirements

- Responsive on laptop, tablet, and phone; optimized for monthly review rather than daily expense entry.
- Clear month selector and account/file identity on imports.
- Preview and correction before import; understandable row-level error messages.
- Separate uncategorized, duplicate-suspected, and categorized views.
- Explain budget variance with amounts and category labels, not ambiguous colors alone.
- Accessible keyboard navigation, visible focus, labeled controls, and sufficient contrast.
- Do not cache transaction or report content for offline use in the MVP.

## 11. Technical and operational constraints

- Frontend: React with TypeScript.
- Backend: Node.js API.
- Database: MySQL/MariaDB available with the selected Hostinger web plan.
- Source control: GitHub repository. Secrets are configured in deployment settings, never committed.
- Hosting target: Hostinger Premium; use `finance.dhanesh.org`, leaving the existing WordPress site at `dhanesh.org`.
- Confirm in the Hostinger account that the selected deployment model supports the needed Node.js app behavior, environment settings, upload limits, HTTPS for the subdomain, database size/connections, and scheduled backup/recovery needs.
- Do not deploy or connect banks as part of the requirements phase. This app uses manually selected PDF statements only.

## 12. Success measures

- All household members can independently sign in with MFA and see the same shared monthly review.
- No unauthenticated or non-member request can retrieve transaction, budget, import, or report data.
- A supported text-based PDF can be previewed and imported with row counts and amounts reconcilable to the source.
- Duplicate handling and financial classifications prevent double-counting transfers, card payments, refunds, and split transactions.
- Dashboard totals and visualized category/monthly trend values reconcile with transaction allocations and the financial rules.
- Original PDFs are processed in the browser and are never transmitted to or retained by HomeFinance.
- Household members can complete a month review without maintaining a separate shared spreadsheet for the same workflow.

## 13. Implementation phases and demonstrable deliverables

1. **Product and architecture baseline** — reviewed requirements and architecture aligned with Hostinger, GitHub, and the chosen stack.
2. **Private account and household foundation** — working owner onboarding, multiple member invitations, MFA sign-in, and household-only access demonstrated with test accounts.
3. **PDF statement import** — supported PDF samples are parsed locally, previewed, reconciled, and imported end to end.
4. **Transaction review** — categorized transactions, splits, transfer/refund treatment, and review notes demonstrated on sample data.
5. **Shared budget and monthly dashboard** — category budgets, actuals, variance, and review-needed counts demonstrated for a month.
6. **In-app spending insights** — selected-month category spending plus per-category trends across all available statement months, including an all-categories comparison view, with chart totals reconciling to the monthly ledger.
7. **Security and release readiness** — verified access boundaries, upload handling, MFA recovery, HTTPS, backup/restore procedure, and a release candidate demonstrated.

## 14. Assumptions and decisions to confirm during implementation

- A household may have multiple users. The owner decides how many invitations to send; there is no fixed product-level member cap. The data model and authorization must support this.
- The household uses one reporting currency in the initial release.
- Text-based PDF statements are the supported first import format. The initial parser supports the sample statement layouts provided during implementation; scanned PDFs and unrecognized layouts are deferred until separately supported.
- Imported data may omit pending transactions or differ among institutions; the app shows source coverage and errors rather than claiming a complete bank view.
- Hostinger Premium is the preferred initial hosting target, subject to verifying app runtime and database constraints.
- The owner bootstrap mechanism, exact MFA library, session duration, rate limits, file limits, at-rest encryption coverage, backup cadence, and recovery process are implementation decisions that must be documented and verified before real financial data is used.
- This PRD defines product behavior and acceptance outcomes; it does not authorize deployment or bank connections.
