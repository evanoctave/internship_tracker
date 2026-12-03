import { useEffect, useState } from 'react'
import { Header } from './components/Header'
import { StatsBar } from './components/StatsBar'
import { ApplicationTable } from './components/ApplicationTable'
import { NeedsReview } from './components/NeedsReview'
import { clientId, isGisLoaded, requestToken } from './lib/gmail'
import { runSync } from './lib/sync'
import {
  deleteApplication,
  ignoreReview,
  loadStore,
  resolveReview,
  saveStore,
  setStatus,
} from './lib/store'
import type { MergeSummary, Status, Store } from './lib/store'
import './App.css'

const initial = loadStore()

function App() {
  const [token, setToken] = useState<string | null>(null)
  const [store, setStore] = useState<Store>(initial.store)
  const [resetWarning, setResetWarning] = useState(initial.resetWarning)
  const [syncing, setSyncing] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [summary, setSummary] = useState<MergeSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Status | null>(null)
  const [gisReady, setGisReady] = useState(isGisLoaded())
  const [gisFailed, setGisFailed] = useState(false)

  useEffect(() => saveStore(store), [store])

  // The Google sign-in script loads async from index.html; wait up to 10 s.
  useEffect(() => {
    if (gisReady) return
    const started = Date.now()
    const timer = setInterval(() => {
      if (isGisLoaded()) {
        setGisReady(true)
        clearInterval(timer)
      } else if (Date.now() - started > 10_000) {
        setGisFailed(true)
        clearInterval(timer)
      }
    }, 200)
    return () => clearInterval(timer)
  }, [gisReady])

  async function signIn() {
    setError(null)
    try {
      setToken(await requestToken())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function sync() {
    if (!token) return
    setSyncing(true)
    setError(null)
    setProgress(null)
    const result = await runSync(token, store, (done, total) => setProgress({ done, total }))
    setStore(result.store)
    setSummary(result.summary)
    if (result.error) setError(result.authExpired ? result.error : `Sync incomplete: ${result.error}`)
    if (result.authExpired) setToken(null)
    setSyncing(false)
    setProgress(null)
  }

  const visible = filter ? store.applications.filter((a) => a.status === filter) : store.applications
  const neverSynced = store.lastSyncAt === null && store.applications.length === 0

  return (
    <main className="app">
      <Header
        signedIn={!!token}
        gisReady={gisReady}
        gisFailed={gisFailed}
        syncing={syncing}
        progress={progress}
        lastSyncAt={store.lastSyncAt}
        summary={summary}
        onSignIn={signIn}
        onSync={sync}
      />

      {!clientId() && (
        <p className="banner warn">
          Missing <code>VITE_GOOGLE_CLIENT_ID</code>. Add it to <code>.env.local</code> and restart <code>npm run dev</code>. See README.
        </p>
      )}
      {resetWarning && (
        <p className="banner warn">
          Saved data was unreadable and has been reset.{' '}
          <button className="link" onClick={() => setResetWarning(false)}>
            Dismiss
          </button>
        </p>
      )}
      {error && <p className="banner error">{error}</p>}

      {neverSynced ? (
        <section className="empty-state">
          <p>
            Site will be used to track my internships automatically, using the confirmation emails that all companies
            send after you finish applying to a j*b.
          </p>
          <p className="muted">
            Sign in with Google (read-only), then hit Sync. It scans the last year of mail. Nothing leaves this browser.
          </p>
        </section>
      ) : (
        <>
          <StatsBar applications={store.applications} filter={filter} onFilter={setFilter} />
          <NeedsReview
            items={store.needsReview}
            onResolve={(id, company) => setStore((s) => resolveReview(s, id, company))}
            onIgnore={(id) => setStore((s) => ignoreReview(s, id))}
          />
          <ApplicationTable
            applications={visible}
            onStatus={(id, status) => setStore((s) => setStatus(s, id, status))}
            onDelete={(id) => setStore((s) => deleteApplication(s, id))}
          />
        </>
      )}
    </main>
  )
}

export default App
