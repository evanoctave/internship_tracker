import type { MergeSummary } from '../lib/store'
import { relativeTime } from '../lib/time'

interface Props {
  signedIn: boolean
  gisReady: boolean
  gisFailed: boolean
  syncing: boolean
  progress: { done: number; total: number } | null
  lastSyncAt: string | null
  summary: MergeSummary | null
  onSignIn: () => void
  onSync: () => void
}

export function Header(p: Props) {
  return (
    <header className="header">
      <div>
        <h1>Internship tracker</h1>
        <p className="muted">
          {p.lastSyncAt ? `Last synced ${relativeTime(p.lastSyncAt)}` : 'Not synced yet'}
          {p.summary &&
            ` · added ${p.summary.added}, updated ${p.summary.updated}, ${p.summary.review} to review`}
        </p>
      </div>
      <div className="header-actions">
        {!p.signedIn ? (
          <button className="primary" onClick={p.onSignIn} disabled={!p.gisReady}>
            {p.gisFailed ? 'Google sign-in unavailable' : p.gisReady ? 'Sign in with Google' : 'Loading…'}
          </button>
        ) : (
          <button className="primary" onClick={p.onSync} disabled={p.syncing}>
            {p.syncing
              ? p.progress && p.progress.total > 0
                ? `Syncing ${p.progress.done}/${p.progress.total}…`
                : 'Syncing…'
              : 'Sync'}
          </button>
        )}
      </div>
    </header>
  )
}
