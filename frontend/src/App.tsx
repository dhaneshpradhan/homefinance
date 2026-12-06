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
                element={section.path === '/household' ? <HouseholdSettingsPage /> : <SectionPage section={section} apiStatus={apiStatus} />}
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

type HouseholdInfo = { id: string; name: string; role: 'owner' | 'member'; reportingCurrency: string; timezone: string }
type HouseholdMember = { userId: string; displayName: string; email: string; role: 'owner' | 'member'; joinedAt: string }
type HouseholdInvite = { id: string; invitedEmail: string; createdAt: string; expiresAt: string; status: 'pending' | 'accepted' | 'revoked' | 'expired' }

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
      const data = await response.json() as { invitation: { acceptanceUrl: string } }
      setEmail('')
      setShareLink(data.invitation.acceptanceUrl)
      setMessage('Invitation created. Copy the link below and share it with the invited person. The link is shown only once.')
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
        const data = await response.json() as { invitation: { acceptanceUrl: string } }
        setShareLink(data.invitation.acceptanceUrl)
        setMessage('A replacement link was created. Copy and share the new link below.')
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
              <p className="section-note">There is no fixed member count. Invitation links expire after seven days. Share each one-time link only with its invited email address.</p>
              <form className="invite-form" onSubmit={createInvitation}>
                <label htmlFor="invite-email">Email address</label>
                <div className="invite-form-row">
                  <input id="invite-email" type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
                  <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create invitation'}</button>
                </div>
              </form>
              {shareLink && (
                <div className="share-link-panel">
                  <label htmlFor="new-invitation-link">One-time invitation link</label>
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
      setMessage('Account created. Verify your email using the link printed in the backend terminal. Then set up your authenticator to finish joining the household.')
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
