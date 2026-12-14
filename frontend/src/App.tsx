import { useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import type { StatementPreview } from './imports/pdf'
import './App.css'

type ApiStatus = 'checking' | 'connected' | 'unavailable'

type Section = {
  path: string
  label: string
  title: string
  description: string
}

const sections: Section[] = [
  {
    path: '/overview',
    label: 'Overview',
    title: 'Monthly overview',
    description: 'A shared view of your household’s spending and budget for the month.',
  },
  {
    path: '/imports',
    label: 'Imports',
    title: 'Transaction imports',
    description: 'Select a bank or card PDF statement and review extracted transactions before importing.',
  },
  {
    path: '/transactions',
    label: 'Transactions',
    title: 'Transactions',
    description: 'Review, categorize, split, and reconcile imported transactions together.',
  },
  {
    path: '/budget',
    label: 'Budget',
    title: 'Shared budget',
    description: 'Set household category targets and compare them with reviewed spending.',
  },
  {
    path: '/household',
    label: 'Household settings',
    title: 'Household settings',
    description: 'Manage household members, invitations, and custom categories.',
  },
]

function useApiStatus() {
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking')

  useEffect(() => {
    fetch('/api/health')
      .then((response) => {
        if (!response.ok) throw new Error('API unavailable')
        return response.json() as Promise<{ status: string }>
      })
      .then((data) => setApiStatus(data.status === 'ok' ? 'connected' : 'unavailable'))
      .catch(() => setApiStatus('unavailable'))
  }, [])

  return apiStatus
}

function ApiIndicator({ status }: { status: ApiStatus }) {
  const label = {
    checking: 'Checking API',
    connected: 'API connected',
    unavailable: 'API unavailable',
  }[status]

  return (
    <span className={`api-status api-status--${status}`} role="status" aria-live="polite">
      <span className="status-dot" aria-hidden="true" />
      {label}
    </span>
  )
}

type AuthErrorResponse = { message?: string; error?: string | { message?: string } }

async function responseError(response: Response, fallback: string): Promise<string> {
  const data = await response.json().catch(() => null) as AuthErrorResponse | null
  return data?.message ?? (typeof data?.error === 'string' ? data.error : data?.error?.message) ?? fallback
}

async function getCurrentUser(): Promise<{ twoFactorEnabled?: boolean; email?: string; name?: string } | null> {
  const response = await fetch('/api/auth/get-session', { credentials: 'include' })
  if (!response.ok) return null
  const data = await response.json().catch(() => null) as { user?: { twoFactorEnabled?: boolean; email?: string; name?: string } } | null
  return data?.user ?? null
}

function invitationRoute(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  return '/accept-invitation'
}

function safeNextRoute(value: string | null): string {
  return value === '/onboarding/household' || value === '/accept-invitation' ? value : '/overview'
}

function AppLayout() {
  const apiStatus = useApiStatus()
  const location = useLocation()
  const navigate = useNavigate()
  const [sessionUser, setSessionUser] = useState<{ email?: string; name?: string } | null>(null)
  const [sessionStatus, setSessionStatus] = useState<'checking' | 'signed-in' | 'signed-out'>('checking')
  const [signingOut, setSigningOut] = useState(false)
  const [signOutMessage, setSignOutMessage] = useState('')
  const [householdSetupAvailable, setHouseholdSetupAvailable] = useState(false)

  useEffect(() => {
    let active = true
    getCurrentUser()
      .then((user) => {
        if (!active) return
        setSessionUser(user ? { email: user.email, name: user.name } : null)
        setSessionStatus(user ? 'signed-in' : 'signed-out')
      })
      .catch(() => {
        if (active) setSessionStatus('signed-out')
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    fetch('/api/me/households', { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) return null
        return await response.json() as { households?: HouseholdInfo[] }
      })
      .then((data) => {
        if (active) setHouseholdSetupAvailable(Array.isArray(data?.households) && data.households.length === 0)
      })
      .catch(() => { if (active) setHouseholdSetupAvailable(false) })
    return () => { active = false }
  }, [location.pathname])

  async function handleSignOut() {
    setSigningOut(true)
    setSignOutMessage('')
    try {
      const response = await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'include' })
      if (!response.ok) throw new Error(await responseError(response, 'Sign out failed. Please try again.'))
      setSessionUser(null)
      setSessionStatus('signed-out')
      navigate('/sign-in', { replace: true })
    } catch (error) {
      setSignOutMessage(error instanceof Error ? error.message : 'Sign out failed. Please try again.')
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link className="brand" to="/overview" aria-label="HomeFinance overview">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </Link>
        <div className="topbar-actions">
          {sessionStatus === 'checking' ? <span className="session-status" role="status">Checking sign-in…</span> : sessionStatus === 'signed-in' ? <>
            <span className="session-status">Signed in{sessionUser?.name ? ` as ${sessionUser.name}` : sessionUser?.email ? ` as ${sessionUser.email}` : ''}</span>
            <Link className="sign-in-link" to="/security/setup">Security</Link>
            <button className="topbar-button" type="button" onClick={() => void handleSignOut()} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
          </> : <>
            <ApiIndicator status={apiStatus} />
            <Link className="sign-in-link" to="/sign-in">Sign in</Link>
            <Link className="sign-in-link" to="/create-account">First-time setup</Link>
          </>}
        </div>
      </header>
      {signOutMessage && <p className="form-message topbar-message" role="alert">{signOutMessage}</p>}

      <div className="app-layout">
        <nav className="side-nav" aria-label="Main navigation">
          <p className="nav-heading">Household</p>
          {householdSetupAvailable && <NavLink
            className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
            to="/onboarding/household"
          >Set up household</NavLink>}
          {sections.map((section) => (
            <NavLink
              key={section.path}
              className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              to={section.path}
            >
              {section.label}
            </NavLink>
          ))}
        </nav>

        <main className="main-content">
          <Routes>
            {sections.map((section) => (
              <Route
                key={section.path}
                path={section.path}
                element={section.path === '/household'
                  ? <HouseholdSettingsPage />
                  : section.path === '/imports'
                    ? <ImportsPage apiStatus={apiStatus} />
                    : section.path === '/transactions'
                      ? <TransactionsPage />
                      : section.path === '/overview'
                        ? <MonthlyBudgetPage mode="overview" />
                        : section.path === '/budget'
                          ? <MonthlyBudgetPage mode="budget" />
                          : <SectionPage section={section} apiStatus={apiStatus} />}
              />
            ))}
            <Route path="/" element={<Navigate to="/overview" replace />} />
            <Route path="*" element={<Navigate to="/overview" replace />} />
          </Routes>
        </main>
      </div>

      <footer className="app-footer">HomeFinance · Local development</footer>
    </div>
  )
}

type ImportAccount = { id: string; label: string; accountType: string; ownershipType: 'household' | 'individual'; ownerUserId: string | null; ownerName: string | null }
type ImportMember = { userId: string; displayName: string; email: string; role: 'owner' | 'member' }
type ImportPreview = Omit<StatementPreview, 'currency'> & { currency: string }
type ImportCategorySuggestion = { categoryId: string; categoryName: string; score: number; matchedTransactions: number; matchKind: 'exact' | 'similar' }
type ImportDraftRow = StatementPreview['rows'][number] & { include: boolean; amountText: string; categoryId: string | null; categorySuggestion: ImportCategorySuggestion | null }
type SavedImport = { id: string; accountId: string; statementEndDate: string; currency: string; importedTransactionCount: number; createdAt: string; possibleDuplicateCount?: number; alreadyImported?: boolean }
type ImportHistoryItem = SavedImport & { accountId: string; accountLabel: string }

function inputAmount(amountMinor: number | null): string {
  if (amountMinor === null) return ''
  const absolute = Math.abs(amountMinor)
  return `${amountMinor < 0 ? '-' : ''}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`
}

function parseInputAmount(value: string): number | null {
  const normalized = value.trim().replace(/,/g, '')
  const match = /^(-?)(\d+)(?:\.(\d{0,2}))?$/.exec(normalized)
  if (!match) return null
  const minor = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0') || '0')
  const signed = match[1] ? -minor : minor
  const number = Number(signed)
  return Number.isSafeInteger(number) ? number : null
}

function importRowKey(row: Pick<StatementPreview['rows'][number], 'page' | 'rowNumber'>): string {
  return `p${row.page}-r${row.rowNumber}`
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function ImportsPage({ apiStatus }: { apiStatus: ApiStatus }) {
  const [household, setHousehold] = useState<HouseholdInfo | null>(null)
  const [accounts, setAccounts] = useState<ImportAccount[]>([])
  const [members, setMembers] = useState<ImportMember[]>([])
  const [categories, setCategories] = useState<ReviewCategory[]>([])
  const [accountId, setAccountId] = useState('')
  const [fileName, setFileName] = useState('')
  const [fileHash, setFileHash] = useState('')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [draftRows, setDraftRows] = useState<ImportDraftRow[]>([])
  const [importIdempotencyKey, setImportIdempotencyKey] = useState(() => crypto.randomUUID())
  const [potentialDuplicateRowKeys, setPotentialDuplicateRowKeys] = useState<string[]>([])
  const [confirmedDuplicateRowKeys, setConfirmedDuplicateRowKeys] = useState<string[]>([])
  const [savedImport, setSavedImport] = useState<SavedImport | null>(null)
  const [importHistory, setImportHistory] = useState<ImportHistoryItem[]>([])
  const [periodEndDate, setPeriodEndDate] = useState('')
  const [label, setLabel] = useState('')
  const [accountType, setAccountType] = useState('checking')
  const [ownershipType, setOwnershipType] = useState<'household' | 'individual'>('household')
  const [ownerUserId, setOwnerUserId] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const householdsResponse = await fetch('/api/me/households', { credentials: 'include' })
        if (!householdsResponse.ok) throw new Error(await responseError(householdsResponse, 'Sign in with your authenticator before importing a statement.'))
        const householdData = await householdsResponse.json() as { households: HouseholdInfo[] }
        const current = householdData.households[0]
        if (!current) throw new Error('Create or join a household before importing transactions.')
        const [accountsResponse, membersResponse, importsResponse, categoriesResponse] = await Promise.all([
          fetch(`/api/households/${current.id}/accounts`, { credentials: 'include' }),
          fetch(`/api/households/${current.id}/members`, { credentials: 'include' }),
          fetch(`/api/households/${current.id}/imports`, { credentials: 'include' }),
          fetch(`/api/households/${current.id}/categories`, { credentials: 'include' }),
        ])
        if (!accountsResponse.ok) throw new Error(await responseError(accountsResponse, 'Household accounts could not be loaded.'))
        if (!membersResponse.ok) throw new Error(await responseError(membersResponse, 'Household members could not be loaded.'))
        if (!importsResponse.ok) throw new Error(await responseError(importsResponse, 'Imported statements could not be loaded.'))
        if (!categoriesResponse.ok) throw new Error(await responseError(categoriesResponse, 'Household categories could not be loaded.'))
        const accountsData = await accountsResponse.json() as { accounts: ImportAccount[] }
        const membersData = await membersResponse.json() as { members: ImportMember[] }
        const importsData = await importsResponse.json() as { imports: ImportHistoryItem[] }
        const categoriesData = await categoriesResponse.json() as { categories: ReviewCategory[] }
        if (!active) return
        setHousehold(current)
        setAccounts(accountsData.accounts)
        setMembers(membersData.members)
        setImportHistory(importsData.imports)
        setCategories(categoriesData.categories)
        setOwnerUserId(current.role === 'owner' ? (membersData.members.find((item) => item.role === 'owner')?.userId ?? '') : (membersData.members.find((item) => item.userId)?.userId ?? ''))
        setAccountId(accountsData.accounts[0]?.id ?? '')
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'Imports could not be opened.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [])

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!household) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/accounts`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, accountType, ownershipType, ownerUserId: ownershipType === 'individual' ? ownerUserId : null }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Account label could not be created.'))
      const data = await response.json() as { account: ImportAccount }
      setAccounts((current) => [...current, data.account].sort((a, b) => a.label.localeCompare(b.label)))
      setAccountId(data.account.id)
      setLabel('')
      setMessage('Account label created.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Account label could not be created.')
    } finally {
      setBusy(false)
    }
  }

  async function requestPreview(nextFile: File) {
    if (nextFile.size > 10 * 1024 * 1024) {
      setMessage('Choose a PDF statement smaller than 10 MB.')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const { parseStatementPdf } = await import('./imports/pdf')
      const bytes = await nextFile.arrayBuffer()
      const digest = await sha256Hex(bytes.slice(0))
      const result = await parseStatementPdf(bytes)
      const suggestionRows = result.rows
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => row.description.trim().length > 0 && row.description.trim().length <= 500)
      const categorySuggestions = new Map<number, ImportCategorySuggestion>()
      if (household && suggestionRows.length) {
        try {
          const response = await fetch(`/api/households/${household.id}/transactions/category-suggestions`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ descriptions: suggestionRows.map(({ row }) => row.description) }),
          })
          if (response.ok) {
            const data = await response.json() as { suggestions: (ImportCategorySuggestion | null)[] }
            data.suggestions.forEach((suggestion, suggestionIndex) => {
              const sourceIndex = suggestionRows[suggestionIndex]?.index
              if (suggestion && sourceIndex !== undefined) categorySuggestions.set(sourceIndex, suggestion)
            })
          }
        } catch {
          // Statement preview and import remain available if suggestions are unavailable.
        }
      }
      setFileName(nextFile.name)
      setFileHash(digest)
      setPeriodEndDate(result.periodEndDate ?? '')
      setPreview({ ...result, currency: result.currency ?? household?.reportingCurrency ?? 'USD' })
      setDraftRows(result.rows.map((row, index) => ({
        ...row,
        include: !row.issue && !row.repeatedInFile,
        amountText: inputAmount(row.amountMinor),
        categoryId: categorySuggestions.get(index)?.categoryId ?? null,
        categorySuggestion: categorySuggestions.get(index) ?? null,
      })))
      setImportIdempotencyKey(crypto.randomUUID())
      setPotentialDuplicateRowKeys([])
      setConfirmedDuplicateRowKeys([])
      setSavedImport(null)
    } catch (error) {
      setPreview(null)
      setFileHash('')
      setMessage(error instanceof Error ? error.message : 'The PDF could not be previewed.')
    } finally {
      const input = document.getElementById('statement-pdf') as HTMLInputElement | null
      if (input) input.value = ''
      setBusy(false)
    }
  }

  function chooseFile(nextFile: File | null) {
    setFileName(nextFile?.name ?? '')
    setFileHash('')
    setPreview(null)
    setDraftRows([])
    setPeriodEndDate('')
    setMessage('')
    setImportIdempotencyKey(crypto.randomUUID())
    setPotentialDuplicateRowKeys([])
    setConfirmedDuplicateRowKeys([])
    setSavedImport(null)
    if (nextFile) void requestPreview(nextFile)
  }

  function formatAmount(amountMinor: number | null, currency: string) {
    if (amountMinor === null) return '—'
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amountMinor / 100)
  }

  function updateDraftRow(rowKey: string, patch: Partial<ImportDraftRow>) {
    setDraftRows((current) => current.map((row) => importRowKey(row) === rowKey ? { ...row, ...patch } : row))
    setImportIdempotencyKey(crypto.randomUUID())
    setPotentialDuplicateRowKeys([])
    setConfirmedDuplicateRowKeys([])
    setSavedImport(null)
  }

  async function loadSavedImport(batchId: string): Promise<SavedImport | null> {
    if (!household) return null
    const response = await fetch(`/api/households/${household.id}/imports/${batchId}`, { credentials: 'include' })
    if (!response.ok) return null
    const data = await response.json() as { batch: SavedImport }
    setSavedImport({ ...data.batch, alreadyImported: true })
    return data.batch
  }

  async function importStatement() {
    if (!household || !fileHash || !preview || !accountId) return
    const selectedRows = draftRows.filter((row) => row.include)
    if (!periodEndDate || !isIsoDate(periodEndDate)) {
      setMessage('Enter a valid statement end date before importing.')
      return
    }
    const malformedRow = selectedRows.find((row) => !isIsoDate(row.date ?? '')
      || !row.description.trim() || row.description.trim().length > 500
      || parseInputAmount(row.amountText) === null)
    if (malformedRow) {
      setMessage('Correct or exclude every selected row before importing.')
      return
    }
    if (!selectedRows.length) {
      setMessage('Select at least one transaction to import.')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/imports`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId,
          idempotencyKey: importIdempotencyKey,
          sourceFileSha256: fileHash,
          statementEndDate: periodEndDate,
          currency: preview.currency,
          rows: selectedRows.map((row) => ({
            page: row.page,
            rowNumber: row.rowNumber,
            date: row.date,
            description: row.description.trim(),
            amountMinor: parseInputAmount(row.amountText),
            categoryId: row.categoryId,
          })),
          confirmedDuplicateRowKeys,
        }),
      })
      const data = await response.json().catch(() => null) as {
        error?: string
        code?: string
        duplicateRowKeys?: string[]
        batch?: SavedImport
        alreadyImported?: boolean
        batchId?: string
        possibleDuplicateCount?: number
      } | null
      if (response.status === 409 && data?.code === 'possible_duplicates') {
        const duplicateKeys = data.duplicateRowKeys ?? []
        setPotentialDuplicateRowKeys(duplicateKeys)
        setConfirmedDuplicateRowKeys([])
        setDraftRows((current) => current.map((row) => duplicateKeys.includes(importRowKey(row)) ? { ...row, include: false } : row))
        setMessage('Possible duplicates were found. Review the marked rows; include a row only if it is a separate transaction.')
        return
      }
      if (response.status === 409 && data?.code === 'statement_already_imported' && data.batchId) {
        const existing = await loadSavedImport(data.batchId)
        setMessage(existing
          ? `This exact statement was already imported on ${new Date(existing.createdAt).toLocaleString()}.`
          : 'This exact statement has already been imported for this account.')
        return
      }
      if (!response.ok || !data?.batch) throw new Error(data?.error ?? 'The statement could not be imported.')
      const result = { ...data.batch, possibleDuplicateCount: data.possibleDuplicateCount, alreadyImported: data.alreadyImported }
      setSavedImport(result)
      const importedAccount = accounts.find((account) => account.id === result.accountId)
      setImportHistory((current) => [{ ...result, accountLabel: importedAccount?.label ?? 'Household account' }, ...current.filter((item) => item.id !== result.id)])
      setMessage(result.alreadyImported
        ? 'This import was already saved. No duplicate transactions were added.'
        : `${result.importedTransactionCount} transactions were saved to this household.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The statement could not be imported. You can retry safely.')
    } finally {
      setBusy(false)
    }
  }

  const selectedRows = draftRows.filter((row) => row.include)
  const canImport = Boolean(fileHash && preview && accountId && periodEndDate && selectedRows.length
    && selectedRows.every((row) => isIsoDate(row.date ?? '')
      && row.description.trim().length > 0 && row.description.trim().length <= 500
      && parseInputAmount(row.amountText) !== null))

  return (
    <section className="page-card imports-page" aria-labelledby="imports-title">
      <p className="eyebrow">Monthly household review</p>
      <h1 id="imports-title">Transaction imports</h1>
      <p className="page-description">Choose a household account and preview a supported PDF statement. The PDF is read in this browser and is not uploaded to HomeFinance.</p>
      <ApiIndicator status={apiStatus} />
      {loading ? <p role="status">Loading household accounts…</p> : (
        <>
          {accounts.length ? (
            <label className="import-account-select">Household account
              <select value={accountId} onChange={(event) => {
                setAccountId(event.target.value)
                setPreview(null)
                setDraftRows([])
                setSavedImport(null)
                setPotentialDuplicateRowKeys([])
                setConfirmedDuplicateRowKeys([])
                setImportIdempotencyKey(crypto.randomUUID())
              }}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.label}{account.ownershipType === 'individual' && account.ownerName ? ` · ${account.ownerName}` : ''}</option>)}
              </select>
            </label>
          ) : <p className="security-note">Create an account label below before previewing a statement.</p>}

          <details className="account-create-panel">
            <summary>{accounts.length ? 'Add an account label' : 'Create an account label'}</summary>
            <form className="auth-form account-create-form" onSubmit={(event) => void createAccount(event)}>
              <label htmlFor="import-account-label">Account label</label>
              <input id="import-account-label" required maxLength={100} placeholder="Checking or Visa" value={label} onChange={(event) => setLabel(event.target.value)} />
              <label htmlFor="import-account-type">Account type</label>
              <select id="import-account-type" value={accountType} onChange={(event) => setAccountType(event.target.value)}>
                <option value="checking">Checking</option><option value="credit_card">Credit card</option><option value="savings">Savings</option><option value="mortgage">Mortgage</option><option value="loan">Loan</option><option value="other">Other</option>
              </select>
              <label htmlFor="import-account-ownership">Ownership</label>
              <select id="import-account-ownership" value={ownershipType} onChange={(event) => setOwnershipType(event.target.value as 'household' | 'individual')}>
                <option value="household">Household or joint</option><option value="individual">Individual member</option>
              </select>
              {ownershipType === 'individual' && <>
                <label htmlFor="import-account-owner">Account owner</label>
                <select id="import-account-owner" required value={ownerUserId} onChange={(event) => setOwnerUserId(event.target.value)}>
                  {members.map((member) => <option key={member.userId} value={member.userId}>{member.displayName} ({member.email})</option>)}
                </select>
              </>}
              <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save account label'}</button>
            </form>
          </details>

          <div className="import-upload-panel">
            <label htmlFor="statement-pdf">PDF statement</label>
            <input id="statement-pdf" type="file" accept=".pdf,application/pdf" onChange={(event) => chooseFile(event.target.files?.[0] ?? null)} />
            <p className="field-hint">Text-based PDF only, up to 10 MB and 30 pages. Scanned image statements are not supported yet.</p>
            {fileName && <p className="import-file-name">Selected for local preview: <strong>{fileName}</strong></p>}
            {fileName && <button className="text-button" type="button" disabled={busy} onClick={() => {
              chooseFile(null)
              const input = document.getElementById('statement-pdf') as HTMLInputElement | null
              if (input) input.value = ''
            }}>Clear selected statement</button>}
          </div>

          {preview && !preview.periodEndDate && (
            <div className="import-preview-section period-end-prompt">
              <label htmlFor="statement-end-date">Statement end date</label>
              <input id="statement-end-date" type="date" value={periodEndDate} onChange={(event) => setPeriodEndDate(event.target.value)} />
              <p className="field-hint">The PDF did not include a clear statement period. Enter its end date, then correct any missing transaction dates in the table below.</p>
            </div>
          )}

          {preview && (
            <div className="import-preview-section">
              <h2>Extracted transaction preview</h2>
              {preview.periodEndDate && <p className="section-note">Statement period ending {preview.periodEndDate}. The account currency is {preview.currency}.</p>}
              <div className="import-summary" aria-label="Preview summary">
                <span><strong>{preview.rowCount}</strong> rows</span>
                <span><strong>{preview.validCount}</strong> ready</span>
                <span><strong>{preview.issueCount}</strong> to review</span>
                <span><strong>{preview.repeatedCount}</strong> repeated in file</span>
                <span><strong>{draftRows.filter((row) => row.categorySuggestion).length}</strong> category suggestions</span>
                <span><strong>{preview.skippedCount}</strong> balance rows excluded</span>
                <span><strong>{formatAmount(preview.signedTotalMinor, preview.currency)}</strong> signed total</span>
              </div>
              {preview.warnings.map((warning) => <p className="security-note" key={warning}>{warning}</p>)}
              <p className="field-hint">Amounts retain the signs printed in the statement. Category suggestions compare descriptions with categorized transactions in this household only; they are editable and no AI service is used. Correct or exclude rows before importing. The PDF stays in this browser; only the selected transaction rows are saved.</p>
              <div className="table-scroll">
                <table className="import-preview-table">
                  <thead><tr><th>Include</th><th>PDF page</th><th>Date</th><th>Description</th><th>Amount</th><th>Category</th><th>Review</th></tr></thead>
                  <tbody>{draftRows.map((row) => {
                    const rowKey = importRowKey(row)
                    const possibleDuplicate = potentialDuplicateRowKeys.includes(rowKey)
                    const rowReady = isIsoDate(row.date ?? '') && Boolean(row.description.trim())
                      && row.description.trim().length <= 500 && parseInputAmount(row.amountText) !== null
                    return (
                    <tr key={rowKey} className={!row.include ? 'import-row-excluded' : undefined}>
                      <td><input
                        type="checkbox"
                        aria-label={`Include page ${row.page}, row ${row.rowNumber}`}
                        checked={row.include}
                        onChange={(event) => {
                          const include = event.target.checked
                          setDraftRows((current) => current.map((item) => importRowKey(item) === rowKey ? { ...item, include } : item))
                          setSavedImport(null)
                          setImportIdempotencyKey(crypto.randomUUID())
                          if (possibleDuplicate) {
                            setConfirmedDuplicateRowKeys((current) => include
                              ? [...new Set([...current, rowKey])]
                              : current.filter((key) => key !== rowKey))
                          }
                        }}
                      /></td>
                      <td>{row.page}</td>
                      <td><input aria-label={`Transaction date on page ${row.page}, row ${row.rowNumber}`} type="date" value={row.date ?? ''} onChange={(event) => updateDraftRow(rowKey, { date: event.target.value || null })} /></td>
                      <td><input aria-label={`Description on page ${row.page}, row ${row.rowNumber}`} type="text" maxLength={500} value={row.description} onChange={(event) => updateDraftRow(rowKey, { description: event.target.value, categoryId: null, categorySuggestion: null })} /></td>
                      <td><input aria-label={`Amount on page ${row.page}, row ${row.rowNumber}`} type="text" inputMode="decimal" value={row.amountText} onChange={(event) => updateDraftRow(rowKey, { amountText: event.target.value })} /></td>
                      <td><select aria-label={`Category for page ${row.page}, row ${row.rowNumber}`} value={row.categoryId ?? ''} onChange={(event) => updateDraftRow(rowKey, { categoryId: event.target.value || null })}>
                        <option value="">Uncategorized</option>
                        {categories.filter((category) => !category.archivedAt || category.id === row.categoryId).map((category) => <option key={category.id} value={category.id}>{category.name}{category.archivedAt ? ' · archived' : ''}</option>)}
                      </select>
                      {row.categorySuggestion && <small className="category-suggestion-hint">Suggested: {row.categorySuggestion.categoryName} · {row.categorySuggestion.matchKind === 'exact' ? 'exact description match' : 'similar description'} from {row.categorySuggestion.matchedTransactions} categorized transaction{row.categorySuggestion.matchedTransactions === 1 ? '' : 's'}.</small>}</td>
                      <td>{possibleDuplicate
                        ? <strong>Possible duplicate. Include only if it is a separate transaction.</strong>
                        : row.issue && !rowReady ? row.issue
                          : row.repeatedInFile ? 'Repeated in this statement; excluded by default.'
                            : rowReady ? 'Ready' : 'Enter a valid date, description, and amount.'}</td>
                    </tr>
                  )})}</tbody>
                </table>
              </div>
              <button className="primary-button" type="button" disabled={busy || !canImport || Boolean(savedImport)} onClick={() => void importStatement()}>
                {busy ? 'Importing…' : savedImport ? 'Import saved' : `Import ${selectedRows.length} transaction${selectedRows.length === 1 ? '' : 's'}`}
              </button>
              {savedImport && <div className="import-saved-panel" role="status">
                <strong>{savedImport.alreadyImported ? 'Already imported' : 'Import complete'}</strong>
                <span>{savedImport.importedTransactionCount} transactions · statement ending {savedImport.statementEndDate}</span>
                {savedImport.possibleDuplicateCount ? <span>{savedImport.possibleDuplicateCount} possible duplicate transaction(s) were included after your confirmation.</span> : null}
              </div>}
            </div>
          )}

          <div className="import-preview-section import-history-section">
            <h2>Imported statements</h2>
            {importHistory.length === 0 ? <p className="section-note">No statements have been imported for this household yet.</p> : (
              <div className="table-scroll">
                <table className="import-history-table">
                  <thead><tr><th>Account</th><th>Statement ending</th><th>Transactions</th><th>Imported</th></tr></thead>
                  <tbody>{importHistory.map((item) => (
                    <tr key={item.id}>
                      <td>{item.accountLabel}</td>
                      <td>{item.statementEndDate}</td>
                      <td>{item.importedTransactionCount}</td>
                      <td><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
      {message && <p className="form-message" role="status">{message}</p>}
    </section>
  )
}

type MonthlyBudgetCategory = {
  id: string
  name: string
  archivedAt: string | null
  editable: boolean
  budgetMinor: number | null
  actualMinor: number
  remainingMinor: number | null
  reviewNeededCount: number
}
type MonthlyBudgetSnapshot = {
  month: string
  currency: string
  budgetExists: boolean
  version: number
  hasTransactions: boolean
  transactionCount: number
  unsupportedCurrencyCount: number
  totals: { budgetMinor: number | null; actualMinor: number; remainingMinor: number | null; reviewNeededCount: number; uncategorizedCount: number }
  categories: MonthlyBudgetCategory[]
}
type CategoryTrend = {
  fromMonth: string | null
  toMonth: string | null
  currency: string
  months: string[]
  totals: { month: string; amountMinor: number }[]
  categories: { id: string; name: string; amounts: { month: string; amountMinor: number }[] }[]
}

function monthLabel(month: string, style: 'short' | 'long' = 'short'): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return new Intl.DateTimeFormat(undefined, { month: style, ...(style === 'short' ? {} : { year: 'numeric' }), timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, monthNumber - 1, 1)))
}

function CategoryTrendPanel({ householdId }: { householdId: string }) {
  const allCategoriesOption = '__all_categories__'
  const lineColors = ['#27805b', '#4267b2', '#b85a43', '#8056a8', '#bf861c', '#247d8a', '#a04471', '#687d3e']
  const [trend, setTrend] = useState<CategoryTrend | null>(null)
  const [selectedCategoryId, setSelectedCategoryId] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const response = await fetch(`/api/households/${householdId}/analytics/category-trends`, { credentials: 'include' })
        if (!response.ok) throw new Error(await responseError(response, 'Spending trends could not be loaded.'))
        const data = await response.json() as CategoryTrend
        if (active) {
          setTrend(data)
          setSelectedCategoryId((selected) => data.categories.some((category) => category.id === selected)
            ? selected
            : data.categories.find((category) => category.amounts.some((amount) => amount.amountMinor !== 0))?.id
              ?? data.categories[0]?.id ?? '')
          setError('')
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Spending trends could not be loaded.')
      }
    }
    void load()
    return () => { active = false }
  }, [householdId])

  const allCategories = selectedCategoryId === allCategoriesOption
  const category = trend?.categories.find((item) => item.id === selectedCategoryId)
  const displayedCategories = allCategories
    ? trend?.categories.filter((item) => item.amounts.some((amount) => amount.amountMinor !== 0)) ?? []
    : category ? [category] : []
  const values = displayedCategories.flatMap((item) => item.amounts.map((amount) => amount.amountMinor))
  const max = Math.max(100, ...values)
  const min = Math.min(0, ...values)
  const width = Math.max(640, (trend?.months.length ?? 0) * 104 + 92)
  const pointsByCategory = displayedCategories.map((item, categoryIndex) => ({
    category: item,
    color: lineColors[categoryIndex % lineColors.length],
    points: item.amounts.map((itemAmount, index) => ({
      x: trend && trend.months.length > 1 ? 52 + index * ((width - 80) / (trend.months.length - 1)) : 326,
      y: 224 - ((itemAmount.amountMinor - min) / (max - min)) * 178,
      amount: itemAmount.amountMinor,
      month: itemAmount.month,
    })),
  }))
  const money = (amountMinor: number) => new Intl.NumberFormat(undefined, {
    style: 'currency', currency: trend?.currency ?? 'USD', maximumFractionDigits: 0,
  }).format(amountMinor / 100)

  return (
    <section className="insight-card trend-insight-card" aria-labelledby="category-trend-title">
      <div className="review-section-heading insight-heading">
        <div><h2 id="category-trend-title">Category trend</h2><p>All available months · independent of the review month</p></div>
        {trend && trend.categories.length > 0 && <label className="trend-category-picker"><span className="sr-only">Choose category trends to display</span><select value={selectedCategoryId} onChange={(event) => setSelectedCategoryId(event.target.value)}><option value={allCategoriesOption}>All categories</option>{trend.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      </div>
      {error ? <p className="chart-empty" role="status">{error}</p> : !trend ? <p className="chart-empty" role="status">Loading category trends…</p> : displayedCategories.length === 0 || trend.months.length === 0 ? <p className="chart-empty">Import and review categorized transactions to build category trends.</p> : <>
        <div className="trend-chart-scroll"><svg className="trend-chart" style={{ width: `${width}px` }} viewBox={`0 0 ${width} 270`} role="img" aria-label={allCategories ? 'All household category spending trends across all available months' : `${category?.name} monthly spending trend across all available months`}>
          {[0, 1, 2, 3].map((line) => {
            const y = 46 + line * 58
            const axisValue = min + ((max - min) * (3 - line)) / 3
            return <g key={line}><line x1="50" x2={width - 20} y1={y} y2={y} className="trend-gridline" /><text x="42" y={y + 4} textAnchor="end" className="trend-axis-label">{money(Math.round(axisValue))}</text></g>
          })}
          {pointsByCategory.map(({ category: item, color, points }) => <g key={item.id}>
            {points.length > 1 && <polyline className="trend-line" style={{ stroke: color }} points={points.map((point) => `${point.x},${point.y}`).join(' ')} />}
            {points.map((point) => <circle key={point.month} className="trend-point" style={{ stroke: color }} cx={point.x} cy={point.y} r={allCategories ? 4 : 5}>
              <title>{`${item.name} · ${monthLabel(point.month, 'long')}: ${money(point.amount)}`}</title>
            </circle>)}
          </g>)}
          {trend.months.map((month, index) => {
            const x = trend.months.length > 1 ? 52 + index * ((width - 80) / (trend.months.length - 1)) : 326
            const amount = category?.amounts[index]?.amountMinor ?? 0
            return <g key={month}><text className="trend-value-label" x={x} y={(pointsByCategory[0]?.points[index]?.y ?? 224) - 12} textAnchor="middle">{!allCategories ? money(amount) : ''}</text><text className="trend-axis-label" x={x} y="253" textAnchor="middle">{monthLabel(month)}</text></g>
          })}
        </svg></div>
        {allCategories && <ul className="trend-legend" aria-label="Category legend">{pointsByCategory.map(({ category: item, color }) => <li key={item.id}><span className="trend-legend-swatch" style={{ backgroundColor: color }} aria-hidden="true" />{item.name}</li>)}</ul>}
        <p className="chart-footnote">Reviewed expenses only. Transfers are excluded; linked refunds reduce the category in the month the refund posts.</p>
      </>}
    </section>
  )
}

function MonthlyBudgetPage({ mode }: { mode: 'overview' | 'budget' }) {
  const [searchParams] = useSearchParams()
  const initialMonth = searchParams.get('month')
  const defaultMonth = (() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })()
  const [month, setMonth] = useState(initialMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(initialMonth) ? initialMonth : defaultMonth)
  const [household, setHousehold] = useState<HouseholdInfo | null>(null)
  const [householdMissing, setHouseholdMissing] = useState(false)
  const [snapshot, setSnapshot] = useState<MonthlyBudgetSnapshot | null>(null)
  const [targets, setTargets] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const isEditor = mode === 'budget'

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setSnapshot(null)
      try {
        const householdResponse = await fetch('/api/me/households', { credentials: 'include' })
        if (!householdResponse.ok) throw new Error(await responseError(householdResponse, 'Sign in with authenticator verification to view the monthly budget.'))
        const householdData = await householdResponse.json() as { households: HouseholdInfo[] }
        const current = householdData.households[0]
        if (!current) {
          if (active) { setHousehold(null); setSnapshot(null); setHouseholdMissing(true) }
          return
        }
        if (active) { setHousehold(current); setHouseholdMissing(false) }
        const budgetResponse = await fetch(`/api/households/${current.id}/budget?month=${encodeURIComponent(month)}`, { credentials: 'include' })
        if (!budgetResponse.ok) throw new Error(await responseError(budgetResponse, 'Monthly budget could not be loaded.'))
        const data = await budgetResponse.json() as MonthlyBudgetSnapshot
        if (active) {
          setSnapshot(data)
          setTargets(Object.fromEntries(data.categories.filter((category) => category.budgetMinor !== null)
            .map((category) => [category.id, inputAmount(category.budgetMinor)])))
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'Monthly budget could not be loaded.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [month, refreshKey, isEditor])

  function money(amountMinor: number | null) {
    if (amountMinor === null || !snapshot) return 'Not set'
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: snapshot.currency }).format(amountMinor / 100)
  }

  async function saveBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!household || !snapshot) return
    const allocations: { categoryId: string; targetAmountMinor: number }[] = []
    for (const category of snapshot.categories) {
      const value = targets[category.id]?.trim() ?? ''
      if (!value) continue
      const targetAmountMinor = parseInputAmount(value)
      if (targetAmountMinor === null || targetAmountMinor < 0) {
        setMessage(`Enter a valid non-negative amount for ${category.name}.`)
        return
      }
      if (!category.editable && targetAmountMinor !== category.budgetMinor) {
        setMessage('Archived categories cannot be changed. Their existing targets will be kept.')
        return
      }
      allocations.push({ categoryId: category.id, targetAmountMinor })
    }
    if (!allocations.length && !snapshot.budgetExists) {
      setMessage('Enter at least one category target to create a budget. Enter 0 for an explicit zero target.')
      return
    }
    setSaving(true)
    setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/budget`, {
        method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, expectedVersion: snapshot.version, allocations }),
      })
      if (response.status === 409) throw new Error('This month’s budget changed in another session. Reload the page before saving your edits.')
      if (!response.ok) throw new Error(await responseError(response, 'Monthly budget could not be saved.'))
      setMessage(`Budget for ${month} saved for the household.`)
      setRefreshKey((key) => key + 1)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Monthly budget could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  const totalProgress = snapshot?.totals.budgetMinor && snapshot.totals.budgetMinor > 0
    ? Math.max(0, Math.min(100, (snapshot.totals.actualMinor / snapshot.totals.budgetMinor) * 100))
    : snapshot && snapshot.totals.actualMinor > 0 ? 100 : 0
  const currentCategorySpending = snapshot?.categories.filter((category) => category.actualMinor !== 0)
    .sort((left, right) => Math.abs(right.actualMinor) - Math.abs(left.actualMinor)) ?? []
  const currentCategoryMax = Math.max(1, ...currentCategorySpending.map((category) => Math.abs(category.actualMinor)))
  const chartMoney = (amountMinor: number) => new Intl.NumberFormat(undefined, {
    style: 'currency', currency: snapshot?.currency ?? 'USD', maximumFractionDigits: 0,
  }).format(amountMinor / 100)

  return (
    <section className="page-card monthly-budget-page" aria-labelledby="monthly-budget-title">
      <p className="eyebrow">Shared household finances</p>
      <div className="monthly-budget-heading">
        <div>
          <h1 id="monthly-budget-title">{isEditor ? 'Shared monthly budget' : 'Monthly overview'}</h1>
          <p className="page-description">{isEditor ? 'Set shared spending targets by expense category.' : 'Explore reviewed household spending by category and month, with or without a budget.'}</p>
        </div>
        <label className="month-picker">Review month<input type="month" value={month} onChange={(event) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) { setMessage(''); setMonth(event.target.value) } }} /></label>
      </div>
      {isEditor && <p className="monthly-budget-switch"><Link to={`/overview?month=${month}`}>View monthly overview</Link></p>}
      {!isEditor && <p className="monthly-budget-switch"><Link to={`/budget?month=${month}`}>Edit this month’s budget</Link></p>}
      {!isEditor && household && <CategoryTrendPanel householdId={household.id} />}
      {loading ? <p role="status">Loading monthly budget…</p> : !household ? householdMissing ? (
        <div className="budget-empty-state"><h2>Set up your household first</h2><p>Create a household before setting a shared budget.</p><Link className="primary-button" to="/onboarding/household">Set up household</Link></div>
      ) : <p className="form-message" role="status">{message || 'Household budget data could not be loaded.'}</p> : !snapshot ? <p className="form-message" role="status">{message || 'Monthly budget data could not be loaded.'}</p> : <>
        {!snapshot.hasTransactions && <div className="budget-empty-state"><strong>No transactions imported for {month}.</strong><span>You can set a budget now or <Link to="/imports">import a statement</Link> to see actual spending.</span></div>}
        {!snapshot.budgetExists && <div className="budget-empty-state"><strong>No budget saved for {month} yet.</strong><span>Targets are shared with everyone in {household.name}.</span></div>}
        {snapshot.unsupportedCurrencyCount > 0 && <p className="budget-notice" role="note">{snapshot.unsupportedCurrencyCount} transaction(s) in a currency other than {snapshot.currency} are excluded from spending totals because currency conversion is not supported yet.</p>}
        {isEditor && <form className="budget-editor" onSubmit={(event) => void saveBudget(event)}>
          <div className="review-section-heading"><div><h2>Category targets</h2><p>Amounts use {snapshot.currency}. Leave a target blank to remove it; enter 0 for an explicit zero target.</p></div></div>
          {snapshot.categories.length === 0 ? <div className="budget-empty-state"><strong>No expense categories yet.</strong><span>Create expense categories in <Link to="/transactions">Transactions</Link> first.</span></div> : <div className="budget-editor-list">
            {snapshot.categories.map((category) => <label className={`budget-editor-row${category.editable ? '' : ' budget-editor-row--archived'}`} key={category.id}>
              <span><strong>{category.name}</strong>{!category.editable && <small>Archived · existing target is read-only</small>}<small>Reviewed actual: {money(category.actualMinor)}</small></span>
              <span className="budget-input-wrap"><span>{snapshot.currency}</span><input aria-label={`${category.name} monthly target`} type="number" min="0" step="0.01" placeholder="No target" value={targets[category.id] ?? ''} disabled={!category.editable} onChange={(event) => setTargets((current) => ({ ...current, [category.id]: event.target.value }))} /></span>
            </label>)}
          </div>}
          {snapshot.categories.length > 0 && <div className="budget-editor-footer"><span>Budget version {snapshot.version} · shared with household members</span><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving budget…' : 'Save monthly budget'}</button></div>}
          {message && <p className="form-message" role="status">{message}</p>}
        </form>}
        {!isEditor && <>
          <div className="budget-summary-grid">
            <article><span>Budgeted</span><strong>{money(snapshot.totals.budgetMinor)}</strong></article>
            <article><span>Reviewed spending</span><strong>{money(snapshot.totals.actualMinor)}</strong></article>
            <article><span>{snapshot.totals.remainingMinor === null ? 'Budget remaining' : snapshot.totals.remainingMinor < 0 ? 'Over budget' : 'Remaining'}</span><strong>{money(snapshot.totals.remainingMinor)}</strong></article>
            <article><span>Needs review</span><strong>{snapshot.totals.reviewNeededCount}</strong><small>{snapshot.totals.uncategorizedCount} uncategorized</small></article>
          </div>
          {snapshot.budgetExists && <div className="budget-total-progress"><div><strong>Total budget used</strong><span>{snapshot.totals.budgetMinor && snapshot.totals.budgetMinor > 0 ? `${totalProgress.toFixed(0)}%` : 'No positive target'}</span></div><progress max="100" value={totalProgress} aria-label="Overall reviewed spending compared with the budget" /></div>}
          <div className="insights-grid">
            <section className="insight-card" aria-labelledby="category-spending-title">
              <div className="review-section-heading"><div><h2 id="category-spending-title">Spending by category</h2><p>{monthLabel(month, 'long')} · reviewed expenses in {snapshot.currency}</p></div></div>
              {currentCategorySpending.length === 0 ? <p className="chart-empty">No categorized, reviewed spending to chart for this month yet.</p> : <div className="category-bars">
                {currentCategorySpending.map((category) => <div className="category-bar-row" key={category.id}>
                  <span className="category-bar-label">{category.name}</span>
                  <span className="category-bar-track"><span className={`category-bar-fill${category.actualMinor < 0 ? ' category-bar-fill--refund' : ''}`} style={{ width: `${Math.max(2, (Math.abs(category.actualMinor) / currentCategoryMax) * 100)}%` }} /></span>
                  <strong>{chartMoney(category.actualMinor)}</strong>
                </div>)}
              </div>}
            </section>
          </div>
          <p className="budget-method-note">Actuals include reviewed expense transactions in {snapshot.currency}; confirmed transfers are excluded and linked refunds reduce the original category in the month the refund posts. Unreviewed and uncategorized rows are listed separately.</p>
          {snapshot.categories.length === 0 ? <div className="budget-empty-state"><strong>No expense categories yet.</strong><span>Add expense categories under <Link to="/transactions">Transactions</Link>.</span></div> : <div className="table-scroll budget-table-wrap">
            <table className="budget-table">
              <thead><tr><th>Category</th><th>Budget</th><th>Reviewed actual</th><th>Remaining / variance</th><th>Progress</th><th>Needs review</th></tr></thead>
              <tbody>{snapshot.categories.map((category) => {
                const variance = category.budgetMinor === null ? null : category.budgetMinor - category.actualMinor
                const percent = category.budgetMinor && category.budgetMinor > 0 ? Math.max(0, Math.min(100, (category.actualMinor / category.budgetMinor) * 100)) : category.actualMinor > 0 ? 100 : 0
                const varianceLabel = variance === null ? 'No target set' : variance < 0 ? `Over by ${money(-variance)}` : variance === 0 ? 'At budget' : `Under by ${money(variance)}`
                const varianceClass = variance === null ? 'neutral' : variance < 0 ? 'over' : 'under'
                return <tr key={category.id}>
                  <th scope="row">{category.name}{!category.editable && <small className="budget-archived-label">Archived</small>}</th>
                  <td>{money(category.budgetMinor)}</td><td>{money(category.actualMinor)}</td>
                  <td><span className={`budget-variance budget-variance--${varianceClass}`}>{varianceLabel}</span></td>
                  <td><progress max="100" value={percent} aria-label={`${category.name}: ${percent.toFixed(0)} percent of budget used`} /></td>
                  <td>{category.reviewNeededCount}</td>
                </tr>
              })}</tbody>
              <tfoot><tr><th scope="row">Total</th><td>{money(snapshot.totals.budgetMinor)}</td><td>{money(snapshot.totals.actualMinor)}</td><td>{snapshot.totals.remainingMinor === null ? 'No budget' : snapshot.totals.remainingMinor < 0 ? `Over by ${money(-snapshot.totals.remainingMinor)}` : snapshot.totals.remainingMinor === 0 ? 'At budget' : `Under by ${money(snapshot.totals.remainingMinor)}`}</td><td><progress max="100" value={totalProgress} aria-label={`Total spending: ${totalProgress.toFixed(0)} percent of budget used`} /></td><td>{snapshot.totals.reviewNeededCount}</td></tr></tfoot>
            </table>
          </div>}
          {snapshot.totals.uncategorizedCount > 0 && <p className="budget-notice">{snapshot.totals.uncategorizedCount} uncategorized transaction(s) need attention. <Link to="/transactions">Review transactions</Link></p>}
          {message && <p className="form-message" role="status">{message}</p>}
        </>}
      </>}
    </section>
  )
}

function SectionPage({ section, apiStatus }: { section: Section; apiStatus: ApiStatus }) {
  return (
    <section className="page-card" aria-labelledby="page-title">
      <p className="eyebrow">Monthly household review</p>
      <h1 id="page-title">{section.title}</h1>
      <p className="page-description">{section.description}</p>
      <div className="feature-placeholder">
        <div className="placeholder-icon" aria-hidden="true">{section.label.slice(0, 1)}</div>
        <div>
          <h2>Getting started</h2>
          <p>This destination is ready. Its data and actions will be added in upcoming implementation stories.</p>
        </div>
      </div>
      <ApiIndicator status={apiStatus} />
    </section>
  )
}

type HouseholdInfo = { id: string; name: string; role: 'owner' | 'member'; reportingCurrency: string; timezone: string }
type HouseholdMember = { userId: string; displayName: string; email: string; role: 'owner' | 'member'; joinedAt: string }
type HouseholdInvite = { id: string; invitedEmail: string; createdAt: string; expiresAt: string; status: 'pending' | 'accepted' | 'revoked' | 'expired' }
type ReviewCategory = { id: string; name: string; categoryType: 'expense' | 'income' | 'transfer'; archivedAt: string | null }
type ReviewTransaction = {
  id: string; accountId: string; accountLabel: string; importBatchId: string; date: string; description: string
  amountMinor: number; currency: string; categoryId: string | null; categoryName: string | null
  categoryType: 'expense' | 'income' | 'transfer' | null
  financialType: 'unclassified' | 'expense' | 'income' | 'transfer' | 'refund' | 'mortgage_payment'
  transferLinked: boolean
  status: 'needs_review' | 'reviewed'
  reviewNote: string | null; version: number; updatedByUserId: string | null; updatedByName: string | null; updatedAt: string
}
type SimilarUncategorizedTransaction = Pick<ReviewTransaction, 'id' | 'accountId' | 'accountLabel' | 'date' | 'description' | 'amountMinor' | 'currency' | 'version'> & {
  score: number; matchKind: 'exact' | 'similar'; matchedTransactions: number
}
type SimilarMatchReview = { sourceTransactionId: string; categoryId: string; categoryName: string; candidates: SimilarUncategorizedTransaction[] }
type RefundCandidate = Pick<ReviewTransaction, 'id' | 'accountId' | 'accountLabel' | 'date' | 'description' | 'amountMinor' | 'currency' | 'version'> & { categories: { id: string; name: string; remainingMinor: number }[] }
type FinancialPanel =
  | { kind: 'refund'; refundId: string; refundDescription: string; refundAmountMinor: number; refundCurrency: string; candidates: RefundCandidate[] }

function TransactionsPage() {
  const [household, setHousehold] = useState<HouseholdInfo | null>(null)
  const [accounts, setAccounts] = useState<ImportAccount[]>([])
  const [categories, setCategories] = useState<ReviewCategory[]>([])
  const [transactions, setTransactions] = useState<ReviewTransaction[]>([])
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [month, setMonth] = useState('')
  const [accountFilter, setAccountFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [financialTypeFilter, setFinancialTypeFilter] = useState('')
  const [minimumAmount, setMinimumAmount] = useState('')
  const [maximumAmount, setMaximumAmount] = useState('')
  const [offset, setOffset] = useState(0)
  const [includeArchived, setIncludeArchived] = useState(false)
  const [categoryName, setCategoryName] = useState('')
  const [categoryType, setCategoryType] = useState<ReviewCategory['categoryType']>('expense')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [similarMatches, setSimilarMatches] = useState<SimilarMatchReview | null>(null)
  const [selectedSimilarIds, setSelectedSimilarIds] = useState<string[]>([])
  const [similarLoadingId, setSimilarLoadingId] = useState('')
  const [applyingSimilar, setApplyingSimilar] = useState(false)
  const [financialPanel, setFinancialPanel] = useState<FinancialPanel | null>(null)
  const [financialBusy, setFinancialBusy] = useState(false)
  const [selectedTransferRows, setSelectedTransferRows] = useState<ReviewTransaction[]>([])
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setMessage('')
      try {
        const householdResponse = await fetch('/api/me/households', { credentials: 'include' })
        if (!householdResponse.ok) throw new Error(await responseError(householdResponse, 'Sign in with authenticator verification to review transactions.'))
        const householdData = await householdResponse.json() as { households: HouseholdInfo[] }
        const current = householdData.households[0]
        if (!current) throw new Error('Create or join a household before reviewing transactions.')
        const params = new URLSearchParams({ limit: '50', offset: String(offset) })
        if (search.trim()) params.set('search', search.trim())
        if (month) params.set('month', month)
        if (accountFilter) params.set('accountId', accountFilter)
        if (categoryFilter) params.set('categoryId', categoryFilter)
        if (statusFilter) params.set('status', statusFilter)
        if (financialTypeFilter) params.set('financialType', financialTypeFilter)
        if (minimumAmount) params.set('minAmount', minimumAmount)
        if (maximumAmount) params.set('maxAmount', maximumAmount)
        const [accountResponse, categoryResponse, transactionResponse] = await Promise.all([
          fetch(`/api/households/${current.id}/accounts`, { credentials: 'include' }),
          fetch(`/api/households/${current.id}/categories${includeArchived ? '?includeArchived=true' : ''}`, { credentials: 'include' }),
          fetch(`/api/households/${current.id}/transactions?${params}`, { credentials: 'include' }),
        ])
        if (!accountResponse.ok) throw new Error(await responseError(accountResponse, 'Household accounts could not be loaded.'))
        if (!categoryResponse.ok) throw new Error(await responseError(categoryResponse, 'Categories could not be loaded.'))
        if (!transactionResponse.ok) throw new Error(await responseError(transactionResponse, 'Transactions could not be loaded.'))
        const accountData = await accountResponse.json() as { accounts: ImportAccount[] }
        const categoryData = await categoryResponse.json() as { categories: ReviewCategory[] }
        const transactionData = await transactionResponse.json() as { transactions: ReviewTransaction[]; total: number }
        if (!active) return
        setHousehold(current)
        setAccounts(accountData.accounts)
        setCategories(categoryData.categories)
        setTransactions(transactionData.transactions)
        setTotal(transactionData.total)
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'Transactions could not be loaded.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [search, month, accountFilter, categoryFilter, statusFilter, financialTypeFilter, minimumAmount, maximumAmount, offset, includeArchived, refreshKey])

  async function createCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!household) return
    setBusyId('category')
    setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/categories`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: categoryName, categoryType }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Category could not be created.'))
      setCategoryName('')
      setMessage('Category created.')
      setRefreshKey((key) => key + 1)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Category could not be created.')
    } finally {
      setBusyId('')
    }
  }

  async function changeCategoryArchive(category: ReviewCategory) {
    if (!household) return
    setBusyId(category.id)
    setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/categories/${category.id}`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: !category.archivedAt }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Category could not be updated.'))
      setRefreshKey((key) => key + 1)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Category could not be updated.')
    } finally {
      setBusyId('')
    }
  }

  async function saveTransaction(transaction: ReviewTransaction, form: HTMLFormElement) {
    if (!household) return
    const values = new FormData(form)
    const categoryValue = String(values.get('categoryId') ?? '')
    const categoryChanged = categoryValue !== (transaction.categoryId ?? '')
    setBusyId(transaction.id)
    setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/transactions/${transaction.id}`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: transaction.version,
          date: values.get('date'),
          description: values.get('description'),
          categoryId: categoryValue || null,
          status: values.get('status'),
          reviewNote: String(values.get('reviewNote') ?? '').trim() || null,
        }),
      })
      if (response.status === 409) throw new Error('This transaction was changed since you loaded it. Refresh the list before editing it again.')
      if (!response.ok) throw new Error(await responseError(response, 'Transaction could not be saved.'))
      setMessage('Transaction saved. Last edited details appear below the row.')
      setRefreshKey((key) => key + 1)
      if (categoryChanged && categoryValue) await findSimilarUncategorized(transaction.id)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Transaction could not be saved.')
    } finally {
      setBusyId('')
    }
  }

  async function findSimilarUncategorized(transactionId: string) {
    if (!household) return
    setSimilarLoadingId(transactionId)
    setSimilarMatches(null)
    setSelectedSimilarIds([])
    setMessage('Looking for similar uncategorized transactions in this household…')
    try {
      const response = await fetch(`/api/households/${household.id}/transactions/${transactionId}/similar-uncategorized`, {
        method: 'POST', credentials: 'include',
      })
      if (!response.ok) throw new Error(await responseError(response, 'Similar uncategorized transactions could not be found.'))
      const data = await response.json() as { category: { id: string; name: string }; candidates: SimilarUncategorizedTransaction[] }
      if (!data.candidates.length) {
        setMessage(`No strong, unambiguous uncategorized matches were found for ${data.category.name}.`)
        return
      }
      setSimilarMatches({ sourceTransactionId: transactionId, categoryId: data.category.id, categoryName: data.category.name, candidates: data.candidates })
      setMessage(`Found ${data.candidates.length} possible match${data.candidates.length === 1 ? '' : 'es'} for ${data.category.name}. Review and select the ones to categorize.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Similar uncategorized transactions could not be found.')
    } finally {
      setSimilarLoadingId('')
    }
  }

  async function assignSelectedSimilar() {
    if (!household || !similarMatches || !selectedSimilarIds.length) return
    setApplyingSimilar(true)
    setMessage('')
    const selected = similarMatches.candidates.filter((candidate) => selectedSimilarIds.includes(candidate.id))
    try {
      const response = await fetch(`/api/households/${household.id}/transactions/category-assignments`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceTransactionId: similarMatches.sourceTransactionId,
          transactions: selected.map((candidate) => ({ id: candidate.id, version: candidate.version })),
        }),
      })
      if (response.status === 409) throw new Error('Some suggestions changed or were already categorized. Refresh the list and find matches again.')
      if (!response.ok) throw new Error(await responseError(response, 'Selected transactions could not be categorized.'))
      setMessage(`${selected.length} transaction${selected.length === 1 ? '' : 's'} categorized as ${similarMatches.categoryName}.`)
      setSimilarMatches(null)
      setSelectedSimilarIds([])
      setRefreshKey((key) => key + 1)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Selected transactions could not be categorized.')
    } finally {
      setApplyingSimilar(false)
    }
  }

  function moneyText(amountMinor: number, currency: string) {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amountMinor / 100)
  }

  async function linkSelectedTransferRows() {
    if (!household || selectedTransferRows.length !== 2) return
    setFinancialBusy(true); setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/transactions/transfers`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firstTransactionId: selectedTransferRows[0].id, secondTransactionId: selectedTransferRows[1].id }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'These transactions could not be marked as the same transfer.'))
      setMessage('Transfer linked. Both rows remain categorized and are excluded from income and spending.')
      setSelectedTransferRows([])
      setRefreshKey((key) => key + 1)
    } catch (error) { setMessage(error instanceof Error ? error.message : 'These transactions could not be marked as the same transfer.') }
    finally { setFinancialBusy(false) }
  }

  async function unlinkTransfer(transaction: ReviewTransaction) {
    if (!household) return
    setFinancialBusy(true); setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/transactions/${transaction.id}/transfer`, { method: 'DELETE', credentials: 'include' })
      if (!response.ok) throw new Error(await responseError(response, 'Transfer could not be unlinked.'))
      setMessage('Transfer unlinked. Both rows are back in review so you can correct the classification.'); setRefreshKey((key) => key + 1)
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Transfer could not be unlinked.') }
    finally { setFinancialBusy(false) }
  }

  async function findRefundCandidates(transaction: ReviewTransaction) {
    if (!household) return
    setFinancialBusy(true); setMessage(''); setFinancialPanel(null)
    try {
      const response = await fetch(`/api/households/${household.id}/transactions/${transaction.id}/refund-candidates`, { method: 'POST', credentials: 'include' })
      if (!response.ok) throw new Error(await responseError(response, 'Refund matches could not be found.'))
      const data = await response.json() as { candidates: RefundCandidate[] }
      setFinancialPanel({ kind: 'refund', refundId: transaction.id, refundDescription: transaction.description, refundAmountMinor: transaction.amountMinor, refundCurrency: transaction.currency, candidates: data.candidates })
      if (!data.candidates.length) setMessage('No eligible earlier purchase was found. The refund remains in review and is not netted against a category.')
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Refund matches could not be found.') }
    finally { setFinancialBusy(false) }
  }

  async function linkRefund(candidate: RefundCandidate, categoryId: string) {
    if (!household || financialPanel?.kind !== 'refund') return
    setFinancialBusy(true); setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/transactions/refunds`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refundTransactionId: financialPanel.refundId, originalTransactionId: candidate.id, categoryId }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Refund could not be linked.'))
      setFinancialPanel(null); setMessage('Refund linked to the purchase category.'); setRefreshKey((key) => key + 1)
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Refund could not be linked.') }
    finally { setFinancialBusy(false) }
  }

  return (
    <section className="page-card transaction-page" aria-labelledby="page-title">
      <p className="eyebrow">Shared household ledger</p>
      <h1 id="page-title">Transactions</h1>
      <p className="page-description">Review imported activity, assign household categories, and keep a shared note about anything that needs attention.</p>
      {loading ? <p role="status">Loading household transactions…</p> : !household ? <p className="form-message" role="status">{message}</p> : <>
        <section className="review-card" aria-labelledby="category-title">
          <div className="review-section-heading"><div><h2 id="category-title">Custom categories</h2><p>Categories are shared across this household. Used categories can be archived without changing past transactions.</p></div></div>
          <form className="category-create-form" onSubmit={(event) => void createCategory(event)}>
            <label>Category name<input required maxLength={80} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} /></label>
            <label>Type<select value={categoryType} onChange={(event) => setCategoryType(event.target.value as ReviewCategory['categoryType'])}><option value="expense">Expense</option><option value="income">Income</option><option value="transfer">Transfer</option></select></label>
            <button className="primary-button" disabled={busyId === 'category'}>{busyId === 'category' ? 'Saving…' : 'Add category'}</button>
          </form>
          <div className="category-list">
            {categories.map((category) => <span className={`category-chip${category.archivedAt ? ' category-chip--archived' : ''}`} key={category.id}>
              <span>{category.name} · {category.categoryType}{category.archivedAt ? ' · archived' : ''}</span>
              <button type="button" disabled={busyId === category.id} onClick={() => void changeCategoryArchive(category)}>{category.archivedAt ? 'Restore' : 'Archive'}</button>
            </span>)}
            {categories.length === 0 && <p className="section-note">No categories yet. Add one above to start categorizing.</p>}
          </div>
          <label className="checkbox-label"><input type="checkbox" checked={includeArchived} onChange={(event) => setIncludeArchived(event.target.checked)} /> Show archived categories</label>
        </section>

        <section className="review-card" aria-labelledby="ledger-title">
          <div className="review-section-heading"><div><h2 id="ledger-title">Ledger</h2><p>{total} matching transaction{total === 1 ? '' : 's'} · newest first</p></div></div>
          {selectedTransferRows.length > 0 && <div className="similar-review-actions" role="status">
            <span>{selectedTransferRows.length} Transfer transaction{selectedTransferRows.length === 1 ? '' : 's'} selected. Select exactly two rows that represent the same payment.</span>
            <button type="button" onClick={() => setSelectedTransferRows([])}>Clear selection</button>
            <button className="primary-button" type="button" disabled={selectedTransferRows.length !== 2 || financialBusy} onClick={() => void linkSelectedTransferRows()}>
              {financialBusy ? 'Linking…' : 'Mark selected as same transfer'}
            </button>
          </div>}
          <div className="transaction-filters">
            <label>Search description<input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0) }} placeholder="Search payee or details" /></label>
            <label>Month<input type="month" value={month} onChange={(event) => { setMonth(event.target.value); setOffset(0) }} /></label>
            <label>Account<select value={accountFilter} onChange={(event) => { setAccountFilter(event.target.value); setOffset(0) }}><option value="">All accounts</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label>
            <label>Category<select value={categoryFilter} onChange={(event) => { setCategoryFilter(event.target.value); setOffset(0) }}><option value="">All categories</option><option value="uncategorized">Uncategorized</option>{categories.filter((item) => !item.archivedAt).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>Review status<select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setOffset(0) }}><option value="">All statuses</option><option value="needs_review">Needs review</option><option value="reviewed">Reviewed</option></select></label>
            <label>Financial type<select value={financialTypeFilter} onChange={(event) => { setFinancialTypeFilter(event.target.value); setOffset(0) }}><option value="">All types</option><option value="unclassified">Unclassified</option><option value="expense">Expense</option><option value="income">Income</option><option value="transfer">Transfer</option><option value="refund">Refund</option><option value="mortgage_payment">Mortgage payment</option></select></label>
            <label>Minimum amount<input type="number" step="0.01" value={minimumAmount} onChange={(event) => { setMinimumAmount(event.target.value); setOffset(0) }} /></label>
            <label>Maximum amount<input type="number" step="0.01" value={maximumAmount} onChange={(event) => { setMaximumAmount(event.target.value); setOffset(0) }} /></label>
          </div>
          {similarMatches && <section className="similar-review-panel" aria-labelledby="similar-review-title">
            <div className="review-section-heading"><div>
              <h3 id="similar-review-title">Similar uncategorized transactions</h3>
              <p>{similarMatches.candidates.length} strong, unambiguous match{similarMatches.candidates.length === 1 ? '' : 'es'} found for <strong>{similarMatches.categoryName}</strong>. Select only the transactions that belong in this category.</p>
            </div></div>
            <div className="similar-review-actions"><span>Select up to 100 at a time.</span><button type="button" onClick={() => setSelectedSimilarIds(similarMatches.candidates.slice(0, 100).map((candidate) => candidate.id))}>Select up to 100</button><button type="button" onClick={() => setSelectedSimilarIds([])}>Clear selection</button></div>
            <div className="similar-candidate-list">{similarMatches.candidates.map((candidate) => <label className="similar-candidate" key={candidate.id}>
              <input type="checkbox" checked={selectedSimilarIds.includes(candidate.id)} onChange={(event) => {
                if (!event.target.checked) setSelectedSimilarIds((current) => current.filter((id) => id !== candidate.id))
                else if (selectedSimilarIds.length >= 100) setMessage('Apply up to 100 transactions at a time.')
                else setSelectedSimilarIds((current) => [...current, candidate.id])
              }} />
              <span><strong>{candidate.description}</strong><small>{candidate.accountLabel} · {candidate.date} · {new Intl.NumberFormat(undefined, { style: 'currency', currency: candidate.currency }).format(candidate.amountMinor / 100)}</small><small>{candidate.matchKind === 'exact' ? 'Exact description match' : 'Similar description'} · {candidate.matchedTransactions} categorized historical match{candidate.matchedTransactions === 1 ? '' : 'es'}</small></span>
            </label>)}</div>
            <div className="transaction-edit-footer"><span>{selectedSimilarIds.length} selected</span><button className="primary-button" type="button" disabled={!selectedSimilarIds.length || applyingSimilar} onClick={() => void assignSelectedSimilar()}>{applyingSimilar ? 'Applying…' : `Assign selected to ${similarMatches.categoryName}`}</button></div>
          </section>}
          {financialPanel?.kind === 'refund' && <section className="similar-review-panel" aria-labelledby="refund-title">
            <div className="review-section-heading"><div><h3 id="refund-title">Link refund to purchase</h3><p>Choose the earlier purchase and category. Refunds reduce that category, up to the original amount.</p></div></div>
            {financialPanel.candidates.length === 0 ? <p className="section-note">No eligible purchases found. The refund stays unclassified until it can be reviewed.</p> : <div className="similar-candidate-list">{financialPanel.candidates.map((candidate) => <div className="similar-candidate" key={candidate.id}>
              <span><strong>{candidate.description}</strong><small>{candidate.accountLabel} · {candidate.date} · {moneyText(candidate.amountMinor, candidate.currency)}</small><small>{candidate.categories.map((category) => `${category.name} (${moneyText(category.remainingMinor, candidate.currency)} remaining)`).join(' · ')}</small></span>
              <span className="transaction-row-actions">{candidate.categories.map((category) => <button type="button" key={category.id} disabled={financialBusy} onClick={() => void linkRefund(candidate, category.id)}>Link to {category.name}</button>)}</span>
            </div>)}</div>}
          </section>}
          {transactions.length === 0 ? <p className="empty-ledger">No transactions match these filters. Import a statement or adjust the filters.</p> : (
            <div className="transaction-list">
              {transactions.map((transaction) => <form className="transaction-edit-card" key={`${transaction.id}-${transaction.version}`} onSubmit={(event) => { event.preventDefault(); void saveTransaction(transaction, event.currentTarget) }}>
                <div className="transaction-summary">
                  <strong>{new Intl.NumberFormat(undefined, { style: 'currency', currency: transaction.currency }).format(transaction.amountMinor / 100)}</strong>
                  <span>{transaction.accountLabel} · {transaction.date} · {transaction.financialType.replace('_', ' ')}</span>
                  {transaction.categoryType === 'transfer' && !transaction.transferLinked && <label className="checkbox-label">
                    <input type="checkbox" checked={selectedTransferRows.some((row) => row.id === transaction.id)} onChange={(event) => {
                      if (event.target.checked) setSelectedTransferRows((current) => current.some((row) => row.id === transaction.id) ? current : [...current, transaction])
                      else setSelectedTransferRows((current) => current.filter((row) => row.id !== transaction.id))
                    }} /> Select to pair with another Transfer
                  </label>}
                </div>
                <div className="transaction-edit-grid">
                  <label>Date<input name="date" type="date" required defaultValue={transaction.date} /></label>
                  <label className="transaction-description-field">Description<input name="description" type="text" required maxLength={500} defaultValue={transaction.description} /></label>
                  <label>Category<select name="categoryId" defaultValue={transaction.categoryId ?? ''}><option value="">Uncategorized</option>{categories.filter((item) => !item.archivedAt || item.id === transaction.categoryId).map((item) => <option key={item.id} value={item.id}>{item.name}{item.archivedAt ? ' · archived' : ''}</option>)}</select></label>
                  <label>Status<select name="status" defaultValue={transaction.status}><option value="needs_review">Needs review</option><option value="reviewed">Reviewed</option></select></label>
                  <label className="transaction-note-field">Shared review note<textarea name="reviewNote" maxLength={1000} rows={2} defaultValue={transaction.reviewNote ?? ''} /></label>
                </div>
                <div className="transaction-edit-footer">
                  <span>{transaction.updatedByName ? `Last edited by ${transaction.updatedByName} · ${new Date(transaction.updatedAt).toLocaleString()}` : 'Not edited yet'}</span>
                  <span className="transaction-row-actions">
                    {transaction.categoryId && (
                      <button type="button" disabled={similarLoadingId === transaction.id} onClick={() => void findSimilarUncategorized(transaction.id)}>
                        {similarLoadingId === transaction.id ? 'Finding matches…' : 'Find similar uncategorized'}
                      </button>
                    )}
                    {transaction.transferLinked && (
                      <button type="button" disabled={financialBusy} onClick={() => void unlinkTransfer(transaction)}>Unlink transfer</button>
                    )}

                    {!['transfer', 'refund', 'mortgage_payment'].includes(transaction.financialType) && (
                      <button type="button" disabled={financialBusy} onClick={() => void findRefundCandidates(transaction)}>Link refund</button>
                    )}
                    <button className="primary-button" type="submit" disabled={busyId === transaction.id}>{busyId === transaction.id ? 'Saving…' : 'Save review'}</button>
                  </span>
                </div>
              </form>)}
            </div>
          )}
          {total > 50 && <div className="ledger-pagination"><span>Showing {offset + 1}–{Math.min(offset + 50, total)} of {total}</span><div><button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous</button><button type="button" disabled={offset + 50 >= total} onClick={() => setOffset(offset + 50)}>Next</button></div></div>}
        </section>
      </>}
      {message && household && <p className="form-message" role="status">{message}</p>}
    </section>
  )
}

function HouseholdSettingsPage() {
  const [household, setHousehold] = useState<HouseholdInfo | null>(null)
  const [members, setMembers] = useState<HouseholdMember[]>([])
  const [invitations, setInvitations] = useState<HouseholdInvite[]>([])
  const [email, setEmail] = useState('')
  const [shareLink, setShareLink] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setMessage('')
      try {
        const response = await fetch('/api/me/households', { credentials: 'include' })
        if (!response.ok) throw new Error(await responseError(response, 'Sign in with authenticator verification before opening household settings.'))
        const data = await response.json() as { households: HouseholdInfo[] }
        const current = data.households[0]
        if (!current) throw new Error('No active household is linked to this account.')
        const memberResponse = await fetch(`/api/households/${current.id}/members`, { credentials: 'include' })
        if (!memberResponse.ok) throw new Error(await responseError(memberResponse, 'Household members could not be loaded.'))
        const memberData = await memberResponse.json() as { members: HouseholdMember[] }
        let inviteData: HouseholdInvite[] = []
        if (current.role === 'owner') {
          const inviteResponse = await fetch(`/api/households/${current.id}/invitations`, { credentials: 'include' })
          if (!inviteResponse.ok) throw new Error(await responseError(inviteResponse, 'Invitations could not be loaded.'))
          inviteData = (await inviteResponse.json() as { invitations: HouseholdInvite[] }).invitations
        }
        if (active) {
          setHousehold(current)
          setMembers(memberData.members)
          setInvitations(inviteData)
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'Household settings could not be loaded.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [refreshKey])

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!household) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/invitations`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Invitation could not be created.'))
      const data = await response.json() as { invitation: { invitedEmail: string; emailSent: boolean; acceptanceUrl?: string } }
      setEmail('')
      setShareLink(data.invitation.acceptanceUrl ?? '')
      setMessage(data.invitation.emailSent
        ? `Invitation email sent to ${data.invitation.invitedEmail}.`
        : 'The invitation email could not be sent. Copy the one-time link below and share it privately.')
      setRefreshKey((key) => key + 1)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Invitation could not be created.')
    } finally {
      setBusy(false)
    }
  }

  async function invitationAction(invitation: HouseholdInvite, action: 'resend' | 'revoke') {
    if (!household) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(`/api/households/${household.id}/invitations/${invitation.id}${action === 'resend' ? '/resend' : ''}`, {
        method: action === 'resend' ? 'POST' : 'DELETE',
        credentials: 'include',
      })
      if (!response.ok) throw new Error(await responseError(response, `Invitation could not be ${action === 'resend' ? 'resent' : 'revoked'}.`))
      if (action === 'resend') {
        const data = await response.json() as { invitation: { invitedEmail: string; emailSent: boolean; acceptanceUrl?: string } }
        setShareLink(data.invitation.acceptanceUrl ?? '')
        setMessage(data.invitation.emailSent
          ? `A new invitation email was sent to ${data.invitation.invitedEmail}.`
          : 'The replacement email could not be sent. Copy the new one-time link below and share it privately.')
      } else {
        setShareLink('')
        setMessage('Invitation revoked. Its link can no longer be used.')
      }
      setRefreshKey((key) => key + 1)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Invitation update failed.')
    } finally {
      setBusy(false)
    }
  }

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(shareLink)
      setMessage('Invitation link copied. Share it only with the invited person.')
    } catch {
      setMessage('Copy is unavailable in this browser. Select and copy the link directly.')
    }
  }

  return (
    <section className="page-card household-settings" aria-labelledby="household-title">
      <p className="eyebrow">Household settings</p>
      <h1 id="household-title">Members and invitations</h1>
      {loading ? <p role="status">Loading household settings…</p> : household && (
        <>
          <p className="page-description">{household.name} · {household.reportingCurrency} · {household.timezone}</p>
          <h2>Members</h2>
          <ul className="household-list">
            {members.map((member) => (
              <li key={member.userId}>
                <span><strong>{member.displayName || member.email}</strong><small>{member.email}</small></span>
                <span className="member-role">{member.role}</span>
              </li>
            ))}
          </ul>
          {household.role === 'owner' && (
            <>
              <h2>Invite someone</h2>
              <p className="section-note">There is no fixed member count. HomeFinance emails each invitation. Links expire after seven days; if email delivery fails, you can copy the one-time link and share it privately.</p>
              <form className="invite-form" onSubmit={createInvitation}>
                <label htmlFor="invite-email">Email address</label>
                <div className="invite-form-row">
                  <input id="invite-email" type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
                  <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</button>
                </div>
              </form>
              {shareLink && (
                <div className="share-link-panel">
                  <label htmlFor="new-invitation-link">One-time invitation link (email fallback)</label>
                  <div className="invite-form-row">
                    <input id="new-invitation-link" type="text" readOnly value={shareLink} onFocus={(event) => event.currentTarget.select()} />
                    <button className="primary-button" type="button" onClick={() => void copyShareLink()}>Copy link</button>
                  </div>
                  <p className="field-hint">This token is not stored in readable form. If you lose the link, resend the invitation.</p>
                </div>
              )}
              <h2>Invitations</h2>
              {invitations.length === 0 ? <p className="section-note">No invitations yet.</p> : (
                <ul className="household-list">
                  {invitations.map((invitation) => (
                    <li key={invitation.id}>
                      <span><strong>{invitation.invitedEmail}</strong><small>{invitation.status} · expires {new Date(invitation.expiresAt).toLocaleDateString()}</small></span>
                      {invitation.status === 'pending' && (
                        <span className="invitation-actions">
                          <button className="text-button" type="button" disabled={busy} onClick={() => void invitationAction(invitation, 'resend')}>Resend</button>
                          <button className="text-button" type="button" disabled={busy} onClick={() => void invitationAction(invitation, 'revoke')}>Revoke</button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
      {message && <p className="form-message" role="status">{message}</p>}
    </section>
  )
}

function SignInPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedNextPath = searchParams.get('next')
  const nextPath = safeNextRoute(requestedNextPath)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [awaitingSecondFactor, setAwaitingSecondFactor] = useState(false)
  const [usingBackupCode, setUsingBackupCode] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Sign-in failed. Check your email and password, and verify your email address.'))
      const data = await response.json().catch(() => null) as { twoFactorRedirect?: boolean } | null
      if (data?.twoFactorRedirect) {
        setPassword('')
        setAwaitingSecondFactor(true)
        setMessage('Enter the current code from your authenticator app.')
        return
      }
      const user = await getCurrentUser()
      if (user?.twoFactorEnabled) navigate(nextPath)
      else navigate(`/security/setup?next=${encodeURIComponent(nextPath)}`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign-in failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSecondFactor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const endpoint = usingBackupCode ? 'verify-backup-code' : 'verify-totp'
      const response = await fetch(`/api/auth/two-factor/${endpoint}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'That code could not be verified. Try the latest code from your authenticator app.'))
      navigate(nextPath)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Code verification failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="sign-in-page">
      <section className="page-card sign-in-card" aria-labelledby="sign-in-title">
        <Link className="brand sign-in-brand" to="/overview">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </Link>
        <p className="eyebrow">Private household finance</p>
        <h1 id="sign-in-title">Sign in</h1>
        <p className="page-description">Sign in to continue to your household’s monthly review.</p>
        {awaitingSecondFactor ? (
          <form className="auth-form" onSubmit={handleSecondFactor}>
            <p className="page-description factor-description">{usingBackupCode ? 'Enter one unused recovery code.' : 'Enter the six-digit code currently shown in your authenticator app.'}</p>
            <label htmlFor="signin-code">{usingBackupCode ? 'Recovery code' : 'Authenticator code'}</label>
            <input id="signin-code" name="code" inputMode={usingBackupCode ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={usingBackupCode ? 64 : 6} required value={code} onChange={(event) => setCode(event.target.value)} />
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify and sign in'}</button>
            <button className="text-button" type="button" onClick={() => { setUsingBackupCode(!usingBackupCode); setCode(''); setMessage('') }}>
              {usingBackupCode ? 'Use authenticator code' : 'Use a recovery code'}
            </button>
            {message && <p className="form-message" role="status">{message}</p>}
          </form>
        ) : (
          <form className="auth-form" onSubmit={handleSubmit}>
            <label htmlFor="signin-email">Email address</label>
            <input id="signin-email" name="email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
            <label htmlFor="signin-password">Password</label>
            <input id="signin-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            {message && <p className="form-message" role="status">{message}</p>}
          </form>
        )}
        <p className="auth-switch">Setting up this app for the first time? <Link to="/create-account">Create the owner account</Link></p>
      </section>
    </main>
  )
}

function CreateAccountPage() {
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [bootstrapToken, setBootstrapToken] = useState('')
  const [message, setMessage] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/auth/sign-up/email', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-HF-Bootstrap-Token': bootstrapToken,
        },
        body: JSON.stringify({
          name: displayName,
          email,
          password,
          callbackURL: `${window.location.origin}/security/setup?next=%2Fonboarding%2Fhousehold`,
        }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Owner account setup failed. Check the one-time setup code and try again.'))
      setSubmitted(true)
      setBootstrapToken('')
      setMessage('Account created. Check your email for a verification link. If email delivery is not configured locally, check the backend terminal. Then set up your authenticator and household.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Account setup failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="sign-in-page">
      <section className="page-card sign-in-card" aria-labelledby="create-account-title">
        <Link className="brand sign-in-brand" to="/overview">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </Link>
        <p className="eyebrow">One-time first-owner setup</p>
        <h1 id="create-account-title">Create the owner account</h1>
        <p className="page-description">Use the one-time setup code configured on the server. It is sent only with this request and is not saved in this browser.</p>
        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="owner-name">Your name</label>
          <input id="owner-name" name="name" autoComplete="name" required maxLength={120} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
          <label htmlFor="owner-email">Email address</label>
          <input id="owner-email" name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          <label htmlFor="owner-password">Password</label>
          <input id="owner-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} />
          <span className="field-hint">Use at least 12 characters.</span>
          <label htmlFor="bootstrap-token">One-time setup code</label>
          <input id="bootstrap-token" name="bootstrapToken" type="password" autoComplete="off" required value={bootstrapToken} onChange={(event) => setBootstrapToken(event.target.value)} />
          <button className="primary-button" type="submit" disabled={busy || submitted}>{busy ? 'Creating account…' : submitted ? 'Account created' : 'Create owner account'}</button>
          {message && <p className="form-message" role="status">{message}</p>}
        </form>
        <p className="auth-switch">Already set up? <Link to="/sign-in">Sign in</Link></p>
      </section>
    </main>
  )
}

function HouseholdSetupPage() {
  const navigate = useNavigate()
  const [checkingSession, setCheckingSession] = useState(true)
  const [name, setName] = useState('')
  const [reportingCurrency, setReportingCurrency] = useState('USD')
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch('/api/auth/get-session', { credentials: 'include' })
      .then(async (response) => {
        const data = await response.json().catch(() => null) as { user?: { twoFactorEnabled?: boolean } } | null
        if (!response.ok || !data?.user) navigate('/sign-in', { replace: true })
        else if (!data.user.twoFactorEnabled) navigate('/security/setup?next=%2Fonboarding%2Fhousehold', { replace: true })
      })
      .catch(() => setMessage('Could not check your sign-in. Make sure the API is running, then try again.'))
      .finally(() => setCheckingSession(false))
  }, [navigate])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/onboarding/household', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, reportingCurrency, timezone }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Household setup failed. Please try again.'))
      navigate('/overview', { replace: true })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Household setup failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="sign-in-page">
      <section className="page-card sign-in-card" aria-labelledby="household-setup-title">
        <Link className="brand sign-in-brand" to="/overview">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </Link>
        <p className="eyebrow">Your household</p>
        <h1 id="household-setup-title">Set up your household</h1>
        <p className="page-description">Choose the shared name, currency, and timezone used for monthly reviews.</p>
        {checkingSession ? <p role="status">Checking your sign-in…</p> : (
          <form className="auth-form" onSubmit={handleSubmit}>
            <label htmlFor="household-name">Household name</label>
            <input id="household-name" name="name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
            <label htmlFor="household-currency">Reporting currency</label>
            <select id="household-currency" name="reportingCurrency" value={reportingCurrency} onChange={(event) => setReportingCurrency(event.target.value)}>
              <option value="USD">USD — US dollar</option>
              <option value="CAD">CAD — Canadian dollar</option>
              <option value="EUR">EUR — Euro</option>
              <option value="GBP">GBP — Pound sterling</option>
              <option value="INR">INR — Indian rupee</option>
            </select>
            <label htmlFor="household-timezone">Timezone</label>
            <input id="household-timezone" name="timezone" required maxLength={64} value={timezone} onChange={(event) => setTimezone(event.target.value)} />
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving household…' : 'Create household'}</button>
            {message && <p className="form-message" role="status">{message}</p>}
          </form>
        )}
      </section>
    </main>
  )
}

function SecuritySetupPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const nextPath = safeNextRoute(searchParams.get('next'))
  const [checkingSession, setCheckingSession] = useState(true)
  const [phase, setPhase] = useState<'password' | 'enroll' | 'recovery'>('password')
  const [password, setPassword] = useState('')
  const [totpSecret, setTotpSecret] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [backupCodes, setBackupCodes] = useState<string[]>([])
  const [savedCodes, setSavedCodes] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getCurrentUser()
      .then((user) => {
        if (!user) navigate('/sign-in', { replace: true })
        else if (user.twoFactorEnabled) navigate(nextPath, { replace: true })
      })
      .catch(() => setMessage('Could not check your sign-in. Make sure the API is running, then try again.'))
      .finally(() => setCheckingSession(false))
  }, [navigate, nextPath])

  async function handleEnable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/auth/two-factor/enable', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, method: 'totp' }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Authenticator setup could not start. Check your password and try again.'))
      const data = await response.json().catch(() => null) as { totpURI?: string; backupCodes?: string[] } | null
      if (!data?.totpURI || !Array.isArray(data.backupCodes)) throw new Error('The authenticator setup response was incomplete. Please try again.')
      const parsedSecret = new URL(data.totpURI).searchParams.get('secret')
      if (!parsedSecret) throw new Error('The authenticator setup key was missing. Please try again.')
      setTotpSecret(parsedSecret)
      setBackupCodes(data.backupCodes)
      setPassword('')
      setPhase('enroll')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Authenticator setup could not start.')
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifyAuthenticator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/auth/two-factor/verify-totp', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: totpCode.trim() }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'That code did not verify. Enter the latest code from your authenticator app.'))
      setTotpSecret('')
      setTotpCode('')
      setPhase('recovery')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Code verification failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value)
      setMessage(`${label} copied. Store it somewhere private.`)
    } catch {
      setMessage('Copy is unavailable in this browser. Select and copy the text directly.')
    }
  }

  async function finishSetup() {
    setBackupCodes([])
    setSavedCodes(false)
    navigate(`/sign-in?next=${encodeURIComponent(nextPath)}`, { replace: true })
  }

  return (
    <main className="sign-in-page">
      <section className="page-card sign-in-card" aria-labelledby="security-setup-title">
        <Link className="brand sign-in-brand" to="/overview">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </Link>
        <p className="eyebrow">Account security</p>
        <h1 id="security-setup-title">Set up your authenticator</h1>
        <p className="page-description">HomeFinance requires an authenticator code before your account can access household data.</p>
        {checkingSession ? <p role="status">Checking your sign-in…</p> : phase === 'password' ? (
          <form className="auth-form" onSubmit={handleEnable}>
            <p className="security-note">Use an authenticator app that supports standard TOTP codes. We’ll show a setup key and recovery codes once.</p>
            <label htmlFor="mfa-password">Confirm your password</label>
            <input id="mfa-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Preparing setup…' : 'Get authenticator setup key'}</button>
            {message && <p className="form-message" role="status">{message}</p>}
          </form>
        ) : phase === 'enroll' ? (
          <form className="auth-form" onSubmit={handleVerifyAuthenticator}>
            <p className="security-note">In your authenticator app, add an account named HomeFinance and enter this setup key. The key is a secret; don’t share or screenshot it.</p>
            <label htmlFor="totp-secret">Private setup key</label>
            <code id="totp-secret" className="secret-value">{totpSecret}</code>
            <button className="text-button" type="button" onClick={() => void copyText(totpSecret, 'Setup key')}>Copy setup key</button>
            <label htmlFor="totp-code">Current six-digit authenticator code</label>
            <input id="totp-code" name="totpCode" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={totpCode} onChange={(event) => setTotpCode(event.target.value)} />
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify authenticator'}</button>
            {message && <p className="form-message" role="status">{message}</p>}
          </form>
        ) : (
          <div className="auth-form">
            <p className="security-note">Save these recovery codes somewhere private. Each code can be used once if you lose access to your authenticator. After this, sign in again with your password and authenticator code.</p>
            <div className="backup-code-list" aria-label="Recovery codes">
              {backupCodes.map((backupCode) => <code key={backupCode}>{backupCode}</code>)}
            </div>
            <button className="text-button" type="button" onClick={() => void copyText(backupCodes.join('\n'), 'Recovery codes')}>Copy recovery codes</button>
            <label className="checkbox-label">
              <input type="checkbox" checked={savedCodes} onChange={(event) => setSavedCodes(event.target.checked)} />
              I saved these recovery codes somewhere private.
            </label>
            <button className="primary-button" type="button" disabled={!savedCodes} onClick={finishSetup}>Continue to sign in</button>
            {message && <p className="form-message" role="status">{message}</p>}
          </div>
        )}
      </section>
    </main>
  )
}

type InvitationPreview = { id: string; invitedEmail: string; householdName: string; expiresAt: string }
type PendingInvitation = { id: string; invitedEmail: string; householdName: string; expiresAt: string }

function InvitationAcceptancePage() {
  const navigate = useNavigate()
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '')
  const returnPath = invitationRoute(token)
  const [invitation, setInvitation] = useState<InvitationPreview | null>(null)
  const [currentUser, setCurrentUser] = useState<{ email?: string; twoFactorEnabled?: boolean } | null>(null)
  const [pendingInvitations, setPendingInvitations] = useState<PendingInvitation[]>([])
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [accountCreated, setAccountCreated] = useState(false)

  useEffect(() => {
    let active = true
    async function loadInvitation() {
      try {
        if (window.location.hash) {
          window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
        }
        let preview: InvitationPreview | null = null
        if (token) {
          if (!returnPath) throw new Error('This invitation link is not valid.')
          const previewResponse = await fetch('/api/invitations/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({ token }),
          })
          if (!previewResponse.ok) throw new Error(await responseError(previewResponse, 'This invitation has expired, been accepted, or been revoked.'))
          preview = (await previewResponse.json() as { invitation: InvitationPreview }).invitation
        }
        const user = await getCurrentUser()
        if (!active) return
        setInvitation(preview)
        setCurrentUser(user)
        if (user && !user.twoFactorEnabled) {
          navigate('/security/setup?next=%2Faccept-invitation', { replace: true })
          return
        }
        if (user) {
          const invitesResponse = await fetch('/api/me/invitations', { credentials: 'include' })
          if (!invitesResponse.ok) throw new Error(await responseError(invitesResponse, 'Your pending invitations could not be loaded.'))
          const invitesData = await invitesResponse.json() as { invitations: PendingInvitation[] }
          if (active) {
            setPendingInvitations(invitesData.invitations)
            if (preview) setInvitation(preview)
          }
        } else if (preview) {
          setEmail(preview.invitedEmail)
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'This invitation could not be loaded.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInvitation()
    return () => { active = false }
  }, [navigate, returnPath, token])

  async function acceptInvitation(invitationId: string) {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/invitations/accept', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invitationId }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Invitation could not be accepted.'))
      navigate('/overview', { replace: true })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Invitation could not be accepted.')
    } finally {
      setBusy(false)
    }
  }

  async function createInvitedAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!returnPath) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/auth/sign-up/email', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-HF-Invitation-Token': token,
        },
        body: JSON.stringify({
          name: displayName,
          email,
          password,
          callbackURL: `${window.location.origin}/accept-invitation`,
        }),
      })
      if (!response.ok) throw new Error(await responseError(response, 'Account creation failed. Check that this invitation is current and for this email address.'))
      setPassword('')
      setAccountCreated(true)
      setMessage('Account created. Check your email for a verification link. If email delivery is not configured locally, check the backend terminal. Then set up your authenticator to finish joining the household.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Account creation failed.')
    } finally {
      setBusy(false)
    }
  }

  async function signOutWrongAccount() {
    setBusy(true)
    try {
      await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'include' })
      navigate('/sign-in?next=%2Faccept-invitation', { replace: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="sign-in-page">
      <section className="page-card sign-in-card" aria-labelledby="invitation-title">
        <Link className="brand sign-in-brand" to="/overview">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </Link>
        <p className="eyebrow">Household invitation</p>
        <h1 id="invitation-title">Join a household</h1>
        {loading ? <p role="status">Checking invitation…</p> : invitation ? (
          <>
            <p className="page-description">You’re invited to join <strong>{invitation.householdName}</strong> as <strong>{invitation.invitedEmail}</strong>.</p>
            {currentUser ? currentUser.email?.toLowerCase() === invitation.invitedEmail.toLowerCase() ? (
              <div className="auth-form">
                <p className="security-note">You’re signed in as the invited email. Accepting adds this account to the household and shares its household finance data.</p>
                {pendingInvitations.filter((item) => item.id === invitation.id).map((item) => (
                  <button key={item.id} className="primary-button" type="button" disabled={busy} onClick={() => void acceptInvitation(item.id)}>{busy ? 'Accepting…' : `Accept ${item.householdName} invitation`}</button>
                ))}
              </div>
            ) : (
              <div className="auth-form">
                <p className="security-note">You’re signed in as {currentUser.email ?? 'another account'}. This invitation is for {invitation.invitedEmail}.</p>
                <button className="primary-button" type="button" disabled={busy} onClick={() => void signOutWrongAccount()}>Sign out and use invited email</button>
              </div>
            ) : (
              <>
                <p className="section-note">Already have a HomeFinance account? <Link to="/sign-in?next=%2Faccept-invitation">Sign in to accept</Link>.</p>
                {!accountCreated && (
                  <form className="auth-form" onSubmit={createInvitedAccount}>
                    <label htmlFor="invitee-name">Your name</label>
                    <input id="invitee-name" name="name" autoComplete="name" required maxLength={120} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
                    <label htmlFor="invitee-email">Invited email</label>
                    <input id="invitee-email" name="email" type="email" autoComplete="email" required readOnly value={email} />
                    <label htmlFor="invitee-password">Create a password</label>
                    <input id="invitee-password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
                    <span className="field-hint">Use at least 12 characters.</span>
                    <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account and continue'}</button>
                  </form>
                )}
              </>
            )}
          </>
        ) : currentUser ? (
          <>
            <p className="page-description">Choose an invitation for <strong>{currentUser.email}</strong>.</p>
            {pendingInvitations.length ? (
              <ul className="household-list">
                {pendingInvitations.map((item) => (
                  <li key={item.id}>
                    <span><strong>{item.householdName}</strong><small>Invited as {item.invitedEmail} · expires {new Date(item.expiresAt).toLocaleDateString()}</small></span>
                    <button className="primary-button" type="button" disabled={busy} onClick={() => void acceptInvitation(item.id)}>{busy ? 'Accepting…' : 'Accept'}</button>
                  </li>
                ))}
              </ul>
            ) : <p className="section-note">There are no pending invitations for this account.</p>}
          </>
        ) : (
          <>
            <p className="section-note">Sign in to see invitations sent to your verified email address.</p>
            <Link className="primary-button invite-signin-button" to="/sign-in?next=%2Faccept-invitation">Sign in</Link>
          </>
        )}
        {message && <p className="form-message" role="status">{message}</p>}
        <p className="auth-switch">Invitation links are private and expire after seven days.</p>
      </section>
    </main>
  )
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/create-account" element={<CreateAccountPage />} />
        <Route path="/security/setup" element={<SecuritySetupPage />} />
        <Route path="/onboarding/household" element={<HouseholdSetupPage />} />
        <Route path="/accept-invitation" element={<InvitationAcceptancePage />} />
        <Route path="/*" element={<AppLayout />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
