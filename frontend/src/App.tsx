import { useEffect, useState } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes } from 'react-router-dom'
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
  return (
    <main className="sign-in-page">
      <section className="page-card sign-in-card" aria-labelledby="sign-in-title">
        <Link className="brand sign-in-brand" to="/overview">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </Link>
        <p className="eyebrow">Private household finance</p>
        <h1 id="sign-in-title">Sign in</h1>
        <p className="page-description">Secure sign-in and authenticator verification will be added in the account setup story.</p>
        <Link className="back-link" to="/overview">Back to overview</Link>
      </section>
    </main>
  )
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/*" element={<AppLayout />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
