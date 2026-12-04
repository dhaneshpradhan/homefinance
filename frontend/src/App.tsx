import { useEffect, useState } from 'react'
import './App.css'

type ApiStatus = 'checking' | 'connected' | 'unavailable'

function App() {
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

  const statusLabel = {
    checking: 'Checking local API…',
    connected: 'Local API connected',
    unavailable: 'Local API unavailable',
  }[apiStatus]

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="HomeFinance home">
          <span className="brand-mark" aria-hidden="true">H</span>
          <span>HomeFinance</span>
        </a>
        <span className="environment-label">Development setup</span>
      </header>

      <section className="welcome-card" aria-labelledby="welcome-title">
        <p className="eyebrow">Private household finance</p>
        <h1 id="welcome-title">Your monthly review, in one place.</h1>
        <p className="intro">
          The project foundation is ready. The next steps will add household access,
          monthly transaction imports, categorization, and budget insights.
        </p>
        <div className={`api-status api-status--${apiStatus}`} role="status" aria-live="polite">
          <span className="status-dot" aria-hidden="true" />
          {statusLabel}
        </div>
      </section>

      <footer>HomeFinance · Local development</footer>
    </main>
  )
}

export default App
