import { cleanup, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseStatementPdf } from './imports/pdf'
import App from './App'

vi.mock('./imports/pdf', () => ({ parseStatementPdf: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

function mockEmptyHousehold() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input)
    if (url === '/api/health') return jsonResponse({ status: 'ok' })
    if (url === '/api/auth/get-session') return jsonResponse({})
    if (url === '/api/me/households') return jsonResponse({ households: [] })
    return jsonResponse({})
  })
}

function mockOwnerHousehold(overrides: { accounts?: unknown[]; categories?: unknown[]; transactions?: unknown[] } = {}) {
  const household = { id: 'house-1', name: 'Sample household', role: 'owner', reportingCurrency: 'USD', timezone: 'UTC' }
  const member = { userId: 'user-1', displayName: 'Owner', email: 'owner@example.test', role: 'owner', joinedAt: '2026-01-01T00:00:00.000Z' }
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input)
    if (url === '/api/health') return jsonResponse({ status: 'ok' })
    if (url === '/api/auth/get-session') return jsonResponse({ user: { name: 'Owner', email: member.email, twoFactorEnabled: true } })
    if (url === '/api/me/households') return jsonResponse({ households: [household] })
    if (url.endsWith('/members')) return jsonResponse({ members: [member] })
    if (url.endsWith('/accounts')) return jsonResponse({ accounts: overrides.accounts ?? [] })
    if (url.endsWith('/imports')) return jsonResponse({ imports: [] })
    if (url.includes('/categories')) return jsonResponse({ categories: overrides.categories ?? [] })
    if (url.includes('/transactions?')) return jsonResponse({ transactions: overrides.transactions ?? [], total: overrides.transactions?.length ?? 0 })
    if (url.endsWith('/invitations')) return jsonResponse({ invitations: [] })
    return jsonResponse({})
  })
  return fetchMock
}

function reviewTransaction(overrides: Record<string, unknown> = {}) {
  return {
    id: 'transaction-1', accountId: 'account-1', accountLabel: 'Checking', importBatchId: 'import-1',
    date: '2026-01-10', description: 'Sample merchant', amountMinor: -2450, currency: 'USD',
    categoryId: null, categoryName: null, categoryType: null, financialType: 'unclassified', transferLinked: false,
    status: 'needs_review', reviewNote: null, version: 1, updatedByUserId: null, updatedByName: null, updatedAt: '2026-01-10T12:00:00.000Z',
    ...overrides,
  }
}

function sampleStatementPreview() {
  return {
    periodEndDate: '2026-01-31', currency: null,
    rows: [{ page: 1, rowNumber: 1, date: '2026-01-15', description: 'Grocery store', amountMinor: -1250, repeatedInFile: false, issue: null }],
    rowCount: 1, validCount: 1, issueCount: 0, repeatedCount: 0, skippedCount: 0, signedTotalMinor: -1250, warnings: [],
  }
}

async function uploadSamplePdf(user: ReturnType<typeof userEvent.setup>) {
  const file = new File(['local statement bytes'], 'January.pdf', { type: 'application/pdf' })
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode('%PDF-private fixture').buffer })
  await user.upload(screen.getByLabelText('PDF statement'), file)
  await screen.findByRole('heading', { name: 'Extracted transaction preview' })
}

describe('sign-in experience', () => {
  it('moves to authenticator verification and lets the user submit a recovery code', async () => {
    window.history.pushState({}, '', '/sign-in?next=%2Faccept-invitation')
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ twoFactorRedirect: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'That code is invalid.' }), { status: 400 }))

    render(<App />)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Email address'), 'member@example.test')
    await user.type(screen.getByLabelText('Password'), 'example-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByText('Enter the current code from your authenticator app.')).toBeInTheDocument()
    expect(screen.getByLabelText('Authenticator code')).toHaveAttribute('autocomplete', 'one-time-code')
    await user.click(screen.getByRole('button', { name: 'Use a recovery code' }))
    await user.type(screen.getByLabelText('Recovery code'), 'ABCD-EFGH')
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }))

    expect(await screen.findByText('That code is invalid.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/two-factor/verify-backup-code')
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ code: 'ABCD-EFGH' })
  })

  it('keeps sign-in available on the account creation page', async () => {
    window.history.pushState({}, '', '/create-account')
    render(<App />)
    expect(screen.getByRole('heading', { name: 'Create the owner account' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in')
  })

  it('shows household onboarding from the overview when no household exists', async () => {
    window.history.pushState({}, '', '/overview?month=2026-01')
    mockEmptyHousehold()
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Monthly overview' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Set up your household first' })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Set up household' }).every((link) => link.getAttribute('href') === '/onboarding/household')).toBe(true)
    expect(screen.getByText('API connected')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('renders monthly budget and all-category trend data in an accessible table', async () => {
    window.history.pushState({}, '', '/overview?month=2026-01')
    const household = { id: 'house-1', name: 'Sample household', role: 'owner', reportingCurrency: 'USD', timezone: 'UTC' }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/api/health') return jsonResponse({ status: 'ok' })
      if (url === '/api/auth/get-session') return jsonResponse({ user: { name: 'Dhanesh', email: 'dhanesh@example.test' } })
      if (url === '/api/me/households') return jsonResponse({ households: [household] })
      if (url.includes('/budget?')) return jsonResponse({
        month: '2026-01', currency: 'USD', budgetExists: true, version: 1, hasTransactions: true,
        transactionCount: 2, unsupportedCurrencyCount: 0,
        totals: { budgetMinor: 10000, actualMinor: 4500, remainingMinor: 5500, reviewNeededCount: 1, uncategorizedCount: 1 },
        categories: [{ id: 'food', name: 'Food', archivedAt: null, editable: true, budgetMinor: 10000, actualMinor: 4500, remainingMinor: 5500, reviewNeededCount: 0 }],
      })
      if (url.includes('/analytics/category-trends')) return jsonResponse({
        fromMonth: '2025-12', toMonth: '2026-01', currency: 'USD',
        months: ['2025-12', '2026-01'],
        totals: [{ month: '2025-12', amountMinor: 3000 }, { month: '2026-01', amountMinor: 4500 }],
        categories: [
          { id: 'food', name: 'Food', amounts: [{ month: '2025-12', amountMinor: 3000 }, { month: '2026-01', amountMinor: 4500 }] },
          { id: 'home', name: 'Home', amounts: [{ month: '2025-12', amountMinor: 1000 }, { month: '2026-01', amountMinor: 0 }] },
        ],
      })
      return jsonResponse({})
    })

    render(<App />)
    expect(await screen.findByText('Reviewed spending')).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: 'Food monthly spending trend across all available months' })).toBeInTheDocument()
    expect(screen.getByText('January 2026')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('combobox', { name: 'Choose category trends to display' }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Choose category trends to display' }), '__all_categories__')
    expect(screen.getByRole('img', { name: 'All household category spending trends across all available months' })).toBeInTheDocument()
    await userEvent.click(screen.getByText('View monthly values as a table'))
    expect(screen.getByRole('table', { name: /Reviewed net spending by category and month/ })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Home/ })).toBeInTheDocument()
    expect(screen.getByText('Signed in as Dhanesh')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument()
  })

  it('signs out and redirects to the sign-in form', async () => {
    window.history.pushState({}, '', '/overview')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/api/health') return jsonResponse({ status: 'ok' })
      if (url === '/api/auth/get-session') return jsonResponse({ user: { name: 'Dhanesh' } })
      if (url === '/api/me/households') return jsonResponse({ households: [] })
      if (url === '/api/auth/sign-out') return jsonResponse({})
      return jsonResponse({})
    })
    render(<App />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('shows a useful state when transactions are opened without a household', async () => {
    window.history.pushState({}, '', '/transactions')
    mockEmptyHousehold()
    render(<App />)
    expect(await screen.findByText('Create or join a household before reviewing transactions.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Transactions' })).toBeInTheDocument()
  })

  it('creates the first owner account with the one-time server setup code', async () => {
    window.history.pushState({}, '', '/create-account')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({}))
    render(<App />)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Your name'), 'Household Owner')
    await user.type(screen.getByLabelText('Email address'), 'owner@example.test')
    await user.type(screen.getByLabelText('Password'), 'long-test-password')
    await user.type(screen.getByLabelText('One-time setup code'), 'local-test-code')
    await user.click(screen.getByRole('button', { name: 'Create owner account' }))
    expect(await screen.findByText(/Account created. Check your email/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/sign-up/email', expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ 'X-HF-Bootstrap-Token': 'local-test-code' }),
    }))
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ name: 'Household Owner', email: 'owner@example.test' })
  })

  it('completes authenticator enrollment and requires recovery-code acknowledgement', async () => {
    window.history.pushState({}, '', '/security/setup?next=%2Fonboarding%2Fhousehold')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) === '/api/auth/get-session') return jsonResponse({ user: { twoFactorEnabled: false } })
      if (String(input) === '/api/auth/two-factor/enable') return jsonResponse({
        totpURI: 'otpauth://totp/HomeFinance?secret=JBSWY3DPEHPK3PXP', backupCodes: ['recovery-one', 'recovery-two'],
      })
      if (String(input) === '/api/auth/two-factor/verify-totp') return jsonResponse({})
      if (String(input) === '/api/auth/sign-out') return jsonResponse({})
      if (String(input) === '/api/health') return jsonResponse({ status: 'ok' })
      if (String(input) === '/api/me/households') return jsonResponse({ households: [] })
      return jsonResponse({})
    })
    render(<App />)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Confirm your password'), 'long-test-password')
    await user.click(screen.getByRole('button', { name: 'Get authenticator setup key' }))
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Current six-digit authenticator code'), '123456')
    await user.click(screen.getByRole('button', { name: 'Verify authenticator' }))
    expect(await screen.findByText('recovery-one')).toBeInTheDocument()
    const continueButton = screen.getByRole('button', { name: 'Continue to sign in' })
    expect(continueButton).toBeDisabled()
    await user.click(screen.getByLabelText('I saved these recovery codes somewhere private.'))
    await user.click(continueButton)
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/two-factor/verify-totp', expect.objectContaining({
      body: JSON.stringify({ code: '123456' }),
    }))
  })

  it('previews an invitation and starts account setup for its invited email', async () => {
    const token = 'a'.repeat(43)
    window.history.pushState({}, '', `/accept-invitation#token=${token}`)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) === '/api/invitations/preview') return jsonResponse({ invitation: {
        id: 'invite-1', invitedEmail: 'new-member@example.test', householdName: 'Sample home', expiresAt: '2027-01-01T00:00:00.000Z',
      } })
      if (String(input) === '/api/auth/get-session') return jsonResponse({})
      if (String(input) === '/api/auth/sign-up/email') return jsonResponse({})
      return jsonResponse({})
    })
    render(<App />)
    expect(await screen.findByText(/invited to join/)).toBeInTheDocument()
    expect(screen.getByLabelText('Invited email')).toHaveValue('new-member@example.test')
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Your name'), 'New Member')
    await user.type(screen.getByLabelText('Create a password'), 'long-test-password')
    await user.click(screen.getByRole('button', { name: 'Create account and continue' }))
    expect(await screen.findByText(/Account created. Check your email/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/sign-up/email', expect.objectContaining({
      headers: expect.objectContaining({ 'X-HF-Invitation-Token': token }),
    }))
  })

  it('accepts an invitation for the signed-in, MFA-enabled invited account', async () => {
    const token = 'b'.repeat(43)
    window.history.pushState({}, '', `/accept-invitation#token=${token}`)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/api/invitations/preview') return jsonResponse({ invitation: {
        id: 'invite-1', invitedEmail: 'owner@example.test', householdName: 'Shared Home', expiresAt: '2027-01-01T00:00:00.000Z',
      } })
      if (url === '/api/auth/get-session') return jsonResponse({ user: { email: 'owner@example.test', twoFactorEnabled: true } })
      if (url === '/api/me/invitations') return jsonResponse({ invitations: [{
        id: 'invite-1', invitedEmail: 'owner@example.test', householdName: 'Shared Home', expiresAt: '2027-01-01T00:00:00.000Z',
      }] })
      if (url === '/api/invitations/accept') return jsonResponse({})
      if (url === '/api/health') return jsonResponse({ status: 'ok' })
      if (url === '/api/me/households') return jsonResponse({ households: [] })
      return jsonResponse({})
    })
    render(<App />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Accept Shared Home invitation' }))
    expect(await screen.findByRole('heading', { name: 'Monthly overview' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url, init]) => String(url) === '/api/invitations/accept' && init?.method === 'POST')).toBe(true)
  })

  it('shows server validation errors when household setup cannot be completed', async () => {
    window.history.pushState({}, '', '/onboarding/household')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) === '/api/auth/get-session') return jsonResponse({ user: { twoFactorEnabled: true } })
      if (String(input) === '/api/onboarding/household') return jsonResponse({ message: 'The account already has a household.' }, 409)
      return jsonResponse({})
    })
    render(<App />)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Household name'), 'Shared Home')
    await user.selectOptions(screen.getByLabelText('Reporting currency'), 'CAD')
    await user.click(screen.getByRole('button', { name: 'Create household' }))
    expect(await screen.findByText('The account already has a household.')).toBeInTheDocument()
    const request = fetchMock.mock.calls.find(([url]) => String(url) === '/api/onboarding/household')
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ name: 'Shared Home', reportingCurrency: 'CAD' })
  })

  it('creates an individual account label for a chosen household member', async () => {
    window.history.pushState({}, '', '/imports')
    const fetchMock = mockOwnerHousehold()
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/accounts') && init?.method === 'POST') return jsonResponse({ account: {
        id: 'account-1', label: 'Owner Visa', accountType: 'credit_card', ownershipType: 'individual', ownerUserId: 'user-1', ownerName: 'Owner',
      } })
      return baseFetch(input, init)
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Transaction imports' })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByText('Create an account label'))
    await user.type(screen.getByLabelText('Account label'), 'Owner Visa')
    await user.selectOptions(screen.getByLabelText('Account type'), 'credit_card')
    await user.selectOptions(screen.getByLabelText('Ownership'), 'individual')
    expect(screen.getByRole('option', { name: 'Owner (owner@example.test)' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save account label' }))
    expect(await screen.findByRole('option', { name: 'Owner Visa · Owner' })).toBeInTheDocument()
    const request = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/accounts') && init?.method === 'POST')
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ label: 'Owner Visa', accountType: 'credit_card', ownershipType: 'individual', ownerUserId: 'user-1' })
  })

  it('previews a PDF locally, applies a category suggestion, and imports only corrected rows', async () => {
    window.history.pushState({}, '', '/imports')
    const account = { id: 'account-1', label: 'Checking', accountType: 'checking', ownershipType: 'household', ownerUserId: null, ownerName: null }
    const fetchMock = mockOwnerHousehold({ accounts: [account], categories: [{ id: 'groceries', name: 'Groceries', categoryType: 'expense', archivedAt: null }] })
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/transactions/category-suggestions')) return jsonResponse({ suggestions: [{ categoryId: 'groceries', categoryName: 'Groceries', score: 1, matchedTransactions: 2, matchKind: 'exact' }] })
      if (url.endsWith('/imports') && init?.method === 'POST') return jsonResponse({ batch: {
        id: 'import-1', accountId: 'account-1', statementEndDate: '2026-01-31', currency: 'USD', importedTransactionCount: 1, createdAt: '2026-02-01T00:00:00.000Z',
      } })
      return baseFetch(input, init)
    })
    vi.mocked(parseStatementPdf).mockResolvedValue({
      periodEndDate: '2026-01-31', currency: null,
      rows: [{ page: 1, rowNumber: 1, date: '2026-01-15', description: 'Grocery store', amountMinor: -1250, repeatedInFile: false, issue: null }],
      rowCount: 1, validCount: 1, issueCount: 0, repeatedCount: 0, skippedCount: 0, signedTotalMinor: -1250, warnings: [],
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Transaction imports' })).toBeInTheDocument()
    const user = userEvent.setup()
    await uploadSamplePdf(user)
    expect(screen.getByRole('heading', { name: 'Extracted transaction preview' })).toBeInTheDocument()
    expect(screen.getByText(/Suggested: Groceries · exact description match/)).toBeInTheDocument()
    expect(parseStatementPdf).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('button', { name: 'Import 1 transaction' }))
    expect(await screen.findByText('1 transactions were saved to this household.')).toBeInTheDocument()
    const importRequest = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/imports') && init?.method === 'POST')
    const body = JSON.parse(String(importRequest?.[1]?.body))
    expect(body.rows).toEqual([{ page: 1, rowNumber: 1, date: '2026-01-15', description: 'Grocery store', amountMinor: -1250, categoryId: 'groceries' }])
    expect(String(importRequest?.[1]?.body)).not.toContain('PDF-private fixture')
  })

  it('requires explicit confirmation before importing possible duplicate statement rows', async () => {
    window.history.pushState({}, '', '/imports')
    const account = { id: 'account-1', label: 'Checking', accountType: 'checking', ownershipType: 'household', ownerUserId: null, ownerName: null }
    const fetchMock = mockOwnerHousehold({ accounts: [account] })
    let importAttempts = 0
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/transactions/category-suggestions')) return jsonResponse({ suggestions: [null] })
      if (url.endsWith('/imports') && init?.method === 'POST') {
        importAttempts += 1
        if (importAttempts === 1) return jsonResponse({ code: 'possible_duplicates', duplicateRowKeys: ['p1-r1'] }, 409)
        return jsonResponse({ batch: { id: 'import-1', accountId: 'account-1', statementEndDate: '2026-01-31', currency: 'USD', importedTransactionCount: 1, createdAt: '2026-02-01T00:00:00.000Z' } })
      }
      return baseFetch(input, init)
    })
    vi.mocked(parseStatementPdf).mockResolvedValue(sampleStatementPreview())
    render(<App />)
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Transaction imports' })
    await uploadSamplePdf(user)
    await user.click(screen.getByRole('button', { name: 'Import 1 transaction' }))
    expect(await screen.findByText(/Possible duplicates were found/)).toBeInTheDocument()
    const includeCheckbox = screen.getByLabelText('Include page 1, row 1')
    expect(includeCheckbox).not.toBeChecked()
    await user.click(includeCheckbox)
    await user.click(screen.getByRole('button', { name: 'Import 1 transaction' }))
    expect(await screen.findByText('1 transactions were saved to this household.')).toBeInTheDocument()
    const importBodies = fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith('/imports') && init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)))
    expect(importBodies.map((body) => body.confirmedDuplicateRowKeys)).toEqual([[], ['p1-r1']])
  })

  it('recognizes an exact statement already imported and loads its saved summary', async () => {
    window.history.pushState({}, '', '/imports')
    const account = { id: 'account-1', label: 'Checking', accountType: 'checking', ownershipType: 'household', ownerUserId: null, ownerName: null }
    const fetchMock = mockOwnerHousehold({ accounts: [account] })
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/transactions/category-suggestions')) return jsonResponse({ suggestions: [null] })
      if (url.endsWith('/imports') && init?.method === 'POST') return jsonResponse({ code: 'statement_already_imported', batchId: 'import-old' }, 409)
      if (url.endsWith('/imports/import-old')) return jsonResponse({ batch: {
        id: 'import-old', accountId: 'account-1', statementEndDate: '2026-01-31', currency: 'USD', importedTransactionCount: 1, createdAt: '2026-02-01T12:00:00.000Z',
      } })
      return baseFetch(input, init)
    })
    vi.mocked(parseStatementPdf).mockResolvedValue(sampleStatementPreview())
    render(<App />)
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Transaction imports' })
    await uploadSamplePdf(user)
    await user.click(screen.getByRole('button', { name: 'Import 1 transaction' }))
    expect(await screen.findByText(/This exact statement was already imported on/)).toBeInTheDocument()
    expect(screen.getByText('1 transactions · statement ending 2026-01-31')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/imports/import-old'))).toBe(true)
  })

  it('rejects statement files over the local-preview size limit before parsing', async () => {
    window.history.pushState({}, '', '/imports')
    mockOwnerHousehold({ accounts: [{ id: 'account-1', label: 'Checking', accountType: 'checking', ownershipType: 'household', ownerUserId: null, ownerName: null }] })
    render(<App />)
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Transaction imports' })
    const tooLarge = new File(['small fixture'], 'oversized.pdf', { type: 'application/pdf' })
    Object.defineProperty(tooLarge, 'size', { value: 10 * 1024 * 1024 + 1 })
    await user.upload(screen.getByLabelText('PDF statement'), tooLarge)
    expect(await screen.findByText('Choose a PDF statement smaller than 10 MB.')).toBeInTheDocument()
    expect(parseStatementPdf).not.toHaveBeenCalled()
  })

  it('shows a useful message when a selected PDF cannot be previewed', async () => {
    window.history.pushState({}, '', '/imports')
    mockOwnerHousehold({ accounts: [{ id: 'account-1', label: 'Checking', accountType: 'checking', ownershipType: 'household', ownerUserId: null, ownerName: null }] })
    vi.mocked(parseStatementPdf).mockRejectedValue(new Error('This PDF has no selectable text. Scanned statements are not supported yet.'))
    render(<App />)
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Transaction imports' })
    const file = new File(['local statement bytes'], 'January.pdf', { type: 'application/pdf' })
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode('%PDF-private fixture').buffer })
    await user.upload(screen.getByLabelText('PDF statement'), file)
    // A rejected parser leaves the upload form available rather than creating an empty transaction batch.
    expect(await screen.findByText(/no selectable text/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Extracted transaction preview' })).not.toBeInTheDocument()
  })

  it('loads household settings and creates a private invitation-link fallback', async () => {
    window.history.pushState({}, '', '/household')
    let invitationCreated = false
    const fetchMock = mockOwnerHousehold()
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/invitations') && init?.method === 'POST') {
        invitationCreated = true
        return jsonResponse({ invitation: { invitedEmail: 'member@example.test', emailSent: false, acceptanceUrl: 'https://homefinance.test/accept-invitation#token=private' } })
      }
      if (url.endsWith('/invitations')) return jsonResponse({ invitations: invitationCreated ? [{
        id: 'invite-1', invitedEmail: 'member@example.test', createdAt: '2026-12-01T00:00:00.000Z', expiresAt: '2026-12-08T00:00:00.000Z', status: 'pending',
      }] : [] })
      return baseFetch(input, init)
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Members and invitations' })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Email address'), 'member@example.test')
    await user.click(screen.getByRole('button', { name: 'Send invitation' }))
    expect(await screen.findByDisplayValue('https://homefinance.test/accept-invitation#token=private')).toBeInTheDocument()
    expect(await screen.findByText('member@example.test', { selector: 'strong' })).toBeInTheDocument()
    const request = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/invitations') && init?.method === 'POST')
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ email: 'member@example.test' })
  })

  it('lets an owner remove a household member after confirmation, never the owner', async () => {
    window.history.pushState({}, '', '/household')
    const member = { userId: 'user-2', displayName: 'Casey Member', email: 'casey@example.test', role: 'member', joinedAt: '2026-12-01T00:00:00.000Z' }
    let removed = false
    const fetchMock = mockOwnerHousehold()
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/members/user-2') && init?.method === 'DELETE') {
        removed = true
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/members')) return jsonResponse({ members: [
        { userId: 'user-1', displayName: 'Owner', email: 'owner@example.test', role: 'owner', joinedAt: '2026-01-01T00:00:00.000Z' },
        ...(!removed ? [member] : []),
      ] })
      return baseFetch(input, init)
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Members and invitations' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    expect(screen.getAllByText('owner', { selector: '.member-role' })).toHaveLength(1)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(confirm).toHaveBeenCalledWith('Remove Casey Member from Sample household? They will lose access to this household.')
    expect(await screen.findByText('Casey Member was removed from this household.')).toBeInTheDocument()
    expect(screen.queryByText('casey@example.test', { selector: 'small' })).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/members/user-2') && init?.method === 'DELETE')).toBe(true)
  })

  it('keeps a member in the list when the owner cancels removal confirmation', async () => {
    window.history.pushState({}, '', '/household')
    const fetchMock = mockOwnerHousehold()
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/members')) return jsonResponse({ members: [
        { userId: 'user-1', displayName: 'Owner', email: 'owner@example.test', role: 'owner', joinedAt: '2026-01-01T00:00:00.000Z' },
        { userId: 'user-2', displayName: 'Casey Member', email: 'casey@example.test', role: 'member', joinedAt: '2026-12-01T00:00:00.000Z' },
      ] })
      return baseFetch(input, init)
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<App />)
    await screen.findByRole('heading', { name: 'Members and invitations' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(confirm).toHaveBeenCalledOnce()
    expect(screen.getByText('casey@example.test', { selector: 'small' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes('/members/user-2') && init?.method === 'DELETE')).toBe(false)
  })

  it('creates and archives household categories through the transaction review screen', async () => {
    window.history.pushState({}, '', '/transactions')
    const categories = [{ id: 'groceries', name: 'Groceries', categoryType: 'expense', archivedAt: null }]
    const fetchMock = mockOwnerHousehold({ categories })
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/categories') && init?.method === 'POST') return jsonResponse({ category: { id: 'travel', name: 'Travel', categoryType: 'expense' } })
      if (url.endsWith('/categories/groceries') && init?.method === 'PATCH') return jsonResponse({ category: { ...categories[0], archivedAt: '2026-12-01' } })
      return baseFetch(input, init)
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Transactions' })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Category name'), 'Travel')
    await user.selectOptions(screen.getByLabelText('Type'), 'expense')
    await user.click(screen.getByRole('button', { name: 'Add category' }))
    await user.click(await screen.findByRole('button', { name: 'Archive' }))
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/categories') && init?.method === 'POST')).toBe(true)
    const archiveCall = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/categories/groceries') && init?.method === 'PATCH')
    expect(JSON.parse(String(archiveCall?.[1]?.body))).toEqual({ archived: true })
  })

  it('saves a categorized transaction and applies explicitly selected similar matches', async () => {
    window.history.pushState({}, '', '/transactions')
    const fetchMock = mockOwnerHousehold({
      categories: [{ id: 'groceries', name: 'Groceries', categoryType: 'expense', archivedAt: null }],
      transactions: [reviewTransaction()],
    })
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/transactions/transaction-1') && init?.method === 'PATCH') return jsonResponse({})
      if (url.endsWith('/transactions/transaction-1/similar-uncategorized')) return jsonResponse({
        category: { id: 'groceries', name: 'Groceries' },
        candidates: [{ id: 'candidate-1', accountId: 'account-1', accountLabel: 'Checking', date: '2026-01-08', description: 'Walmart', amountMinor: -1000, currency: 'USD', version: 2, score: 0.9, matchKind: 'similar', matchedTransactions: 3 }],
      })
      if (url.endsWith('/transactions/category-assignments')) return jsonResponse({ assignedCount: 1 })
      return baseFetch(input, init)
    })
    render(<App />)
    expect(await screen.findByDisplayValue('Sample merchant')).toBeInTheDocument()
    const user = userEvent.setup()
    const categorySelect = screen.getAllByLabelText('Category')[1]
    await user.selectOptions(categorySelect, 'groceries')
    await user.selectOptions(screen.getByLabelText('Status'), 'reviewed')
    await user.clear(screen.getByDisplayValue('Sample merchant'))
    await user.type(screen.getByLabelText('Description'), 'Supermarket')
    await user.type(screen.getByLabelText('Shared review note'), 'Reviewed together')
    await user.click(screen.getByRole('button', { name: 'Save review' }))
    expect(await screen.findByRole('heading', { name: 'Similar uncategorized transactions' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Select up to 100' }))
    await user.click(screen.getByRole('button', { name: 'Assign selected to Groceries' }))
    const editCall = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/transactions/transaction-1') && init?.method === 'PATCH')
    expect(JSON.parse(String(editCall?.[1]?.body))).toMatchObject({
      date: '2026-01-10', description: 'Supermarket', categoryId: 'groceries', status: 'reviewed', reviewNote: 'Reviewed together', version: 1,
    })
    const assignmentCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/transactions/category-assignments'))
    expect(JSON.parse(String(assignmentCall?.[1]?.body))).toEqual({ sourceTransactionId: 'transaction-1', transactions: [{ id: 'candidate-1', version: 2 }] })
  })

  it('lets the household manually pair two transfer rows and unlink a mistaken pair', async () => {
    window.history.pushState({}, '', '/transactions')
    const payment = { id: 'payment', name: 'Payment', categoryType: 'transfer', archivedAt: null }
    const rows = [
      reviewTransaction({ id: 'transfer-1', description: 'Payment to card', categoryId: 'payment', categoryName: 'Payment', categoryType: 'transfer', financialType: 'transfer' }),
      reviewTransaction({ id: 'transfer-2', description: 'Card payment received', categoryId: 'payment', categoryName: 'Payment', categoryType: 'transfer', financialType: 'transfer', accountLabel: 'Credit card', amountMinor: 2450 }),
      reviewTransaction({ id: 'transfer-3', description: 'Previously linked payment', categoryId: 'payment', categoryName: 'Payment', categoryType: 'transfer', financialType: 'transfer', transferLinked: true }),
    ]
    const fetchMock = mockOwnerHousehold({ categories: [payment], transactions: rows })
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/transactions/transfers') && init?.method === 'POST') return jsonResponse({})
      if (url.endsWith('/transactions/transfer-3/transfer') && init?.method === 'DELETE') return jsonResponse({})
      return baseFetch(input, init)
    })
    render(<App />)
    const user = userEvent.setup()
    const transferCheckboxes = await screen.findAllByLabelText('Select to pair with another Transfer')
    await user.click(transferCheckboxes[0])
    await user.click(transferCheckboxes[1])
    await user.click(screen.getByRole('button', { name: 'Mark selected as same transfer' }))
    const pairRequest = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/transactions/transfers') && init?.method === 'POST')
    expect(JSON.parse(String(pairRequest?.[1]?.body))).toEqual({ firstTransactionId: 'transfer-1', secondTransactionId: 'transfer-2' })
    await user.click(screen.getByRole('button', { name: 'Unlink transfer' }))
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/transactions/transfer-3/transfer') && init?.method === 'DELETE')).toBe(true)
  })

  it('links a refund to an eligible original purchase and category', async () => {
    window.history.pushState({}, '', '/transactions')
    const groceries = { id: 'groceries', name: 'Groceries', categoryType: 'expense', archivedAt: null }
    const refund = reviewTransaction({ id: 'refund-1', description: 'Store return', amountMinor: 1500, financialType: 'expense' })
    const fetchMock = mockOwnerHousehold({ categories: [groceries], transactions: [refund] })
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/transactions/refund-1/refund-candidates')) return jsonResponse({ candidates: [{
        id: 'purchase-1', accountId: 'account-1', accountLabel: 'Checking', date: '2026-01-03', description: 'Store purchase',
        amountMinor: -5000, currency: 'USD', version: 3, categories: [{ id: 'groceries', name: 'Groceries', remainingMinor: 5000 }],
      }] })
      if (url.endsWith('/transactions/refunds') && init?.method === 'POST') return jsonResponse({})
      return baseFetch(input, init)
    })
    render(<App />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Link refund' }))
    expect(await screen.findByRole('heading', { name: 'Link refund to purchase' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Link to Groceries' }))
    const request = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/transactions/refunds') && init?.method === 'POST')
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ refundTransactionId: 'refund-1', originalTransactionId: 'purchase-1', categoryId: 'groceries' })
  })

  it('requires at least one budget target and permits an explicit zero target', async () => {
    window.history.pushState({}, '', '/budget?month=2026-01')
    let budgetSaved = false
    const fetchMock = mockOwnerHousehold()
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/budget?')) return jsonResponse({
        month: '2026-01', currency: 'USD', budgetExists: budgetSaved, version: budgetSaved ? 1 : 0, hasTransactions: false,
        transactionCount: 0, unsupportedCurrencyCount: 0,
        totals: { budgetMinor: budgetSaved ? 0 : null, actualMinor: 0, remainingMinor: budgetSaved ? 0 : null, reviewNeededCount: 0, uncategorizedCount: 0 },
        categories: [{ id: 'groceries', name: 'Groceries', archivedAt: null, editable: true, budgetMinor: budgetSaved ? 0 : null, actualMinor: 0, remainingMinor: budgetSaved ? 0 : null, reviewNeededCount: 0 }],
      })
      if (url.endsWith('/budget') && init?.method === 'PUT') {
        budgetSaved = true
        return jsonResponse({ budget: { id: 'budget-1', month: '2026-01', version: 1 } })
      }
      return baseFetch(input, init)
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Shared monthly budget' })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save monthly budget' }))
    expect(await screen.findByText('Enter at least one category target to create a budget. Enter 0 for an explicit zero target.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Groceries monthly target'), '0')
    await user.click(screen.getByRole('button', { name: 'Save monthly budget' }))
    expect(await screen.findByText('Budget for 2026-01 saved for the household.')).toBeInTheDocument()
    const request = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/budget') && init?.method === 'PUT')
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ month: '2026-01', expectedVersion: 0, allocations: [{ categoryId: 'groceries', targetAmountMinor: 0 }] })
  })

  it('explains a concurrent budget edit conflict without overwriting the other change', async () => {
    window.history.pushState({}, '', '/budget?month=2026-02')
    const fetchMock = mockOwnerHousehold()
    const baseFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/budget?')) return jsonResponse({
        month: '2026-02', currency: 'USD', budgetExists: true, version: 3, hasTransactions: true,
        transactionCount: 1, unsupportedCurrencyCount: 0,
        totals: { budgetMinor: 10000, actualMinor: 1000, remainingMinor: 9000, reviewNeededCount: 0, uncategorizedCount: 0 },
        categories: [{ id: 'groceries', name: 'Groceries', archivedAt: null, editable: true, budgetMinor: 10000, actualMinor: 1000, remainingMinor: 9000, reviewNeededCount: 0 }],
      })
      if (url.endsWith('/budget') && init?.method === 'PUT') return jsonResponse({ error: 'Conflict' }, 409)
      return baseFetch(input, init)
    })
    render(<App />)
    const user = userEvent.setup()
    const target = await screen.findByLabelText('Groceries monthly target')
    await user.clear(target)
    await user.type(target, '150')
    await user.click(screen.getByRole('button', { name: 'Save monthly budget' }))
    expect(await screen.findByText(/This month’s budget changed in another session/)).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/budget') && init?.method === 'PUT')).toBe(true)
  })
})
