import { useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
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
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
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
      const data = await response.json().catch(() => null) as { twoFactorRedirect?: boolean; message?: string; error?: { message?: string } } | null
      if (!response.ok) throw new Error(data?.message ?? data?.error?.message ?? 'Sign-in failed. Check your email and password, and verify your email address.')
      if (data?.twoFactorRedirect) {
        setMessage('This account needs an authenticator verification screen, which is coming in the next security step.')
        return
      }
      navigate('/onboarding/household')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign-in failed. Please try again.')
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
        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="signin-email">Email address</label>
          <input id="signin-email" name="email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
          <label htmlFor="signin-password">Password</label>
          <input id="signin-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          {message && <p className="form-message" role="status">{message}</p>}
        </form>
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
          callbackURL: `${window.location.origin}/onboarding/household`,
        }),
      })
      const data = await response.json().catch(() => null) as { message?: string; error?: { message?: string } } | null
      if (!response.ok) throw new Error(data?.message ?? data?.error?.message ?? 'Owner account setup failed. Check the one-time setup code and try again.')
      setSubmitted(true)
      setBootstrapToken('')
      setMessage('Account created. Verify your email using the link printed in the backend terminal, then sign in to finish household setup.')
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
        const data = await response.json().catch(() => null) as { user?: unknown } | null
        if (!response.ok || !data?.user) navigate('/sign-in', { replace: true })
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
      const data = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(data?.error ?? 'Household setup failed. Please try again.')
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

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/create-account" element={<CreateAccountPage />} />
        <Route path="/onboarding/household" element={<HouseholdSetupPage />} />
        <Route path="/*" element={<AppLayout />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
