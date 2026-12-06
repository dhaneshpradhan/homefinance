import { useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom'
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
    description: 'Upload a monthly CSV export from a bank or card and review it before importing.',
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
    path: '/reports',
    label: 'Reports',
    title: 'Monthly reports',
    description: 'Download an Excel workbook for a completed monthly review.',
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

async function getCurrentUser(): Promise<{ twoFactorEnabled?: boolean } | null> {
  const response = await fetch('/api/auth/get-session', { credentials: 'include' })
  if (!response.ok) return null
  const data = await response.json().catch(() => null) as { user?: { twoFactorEnabled?: boolean } } | null
  return data?.user ?? null
}

function AppLayout() {
  const apiStatus = useApiStatus()

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link className="brand" to="/overview" aria-label="HomeFinance overview">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </Link>
        <div className="topbar-actions">
          <ApiIndicator status={apiStatus} />
          <Link className="sign-in-link" to="/security/setup">Security</Link>
          <Link className="sign-in-link" to="/sign-in">Sign in</Link>
          <Link className="sign-in-link" to="/create-account">First-time setup</Link>
        </div>
      </header>

      <div className="app-layout">
        <nav className="side-nav" aria-label="Main navigation">
          <p className="nav-heading">Household</p>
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
                element={<SectionPage section={section} apiStatus={apiStatus} />}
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

function SignInPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedNextPath = searchParams.get('next')
  const nextPath = requestedNextPath === '/onboarding/household' ? requestedNextPath : '/overview'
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
      setMessage('Account created. Verify your email using the link printed in the backend terminal, then set up your authenticator and household.')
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
  const requestedNextPath = searchParams.get('next')
  const nextPath = requestedNextPath === '/onboarding/household' ? requestedNextPath : '/overview'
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

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/create-account" element={<CreateAccountPage />} />
        <Route path="/security/setup" element={<SecuritySetupPage />} />
        <Route path="/onboarding/household" element={<HouseholdSetupPage />} />
        <Route path="/*" element={<AppLayout />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
