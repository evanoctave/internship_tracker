import type { Application, Status } from '../lib/store'
import { relativeTime, shortDate } from '../lib/time'

const STATUSES: Status[] = ['applied', 'interview', 'offer', 'rejected']

interface Props {
  applications: Application[]
  onStatus: (id: string, status: Status) => void
  onDelete: (id: string) => void
}

export function ApplicationTable({ applications, onStatus, onDelete }: Props) {
  const rows = [...applications].sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
  if (rows.length === 0) return <p className="muted empty">No applications match.</p>

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Company</th>
            <th>Role</th>
            <th>Status</th>
            <th>Applied</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="company">
                {a.company}
                {a.confidence === 'low' && !a.manualOverride && (
                  <span className="low-conf" title="Company guessed from the sender's domain. Double-check.">
                    ?
                  </span>
                )}
              </td>
              <td className="role">{a.role ?? <span className="muted">—</span>}</td>
              <td>
                <select
                  className={`status status-${a.status}`}
                  value={a.status}
                  onChange={(e) => onStatus(a.id, e.target.value as Status)}
                  aria-label={`Status for ${a.company}`}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </td>
              <td title={shortDate(a.appliedAt)}>{relativeTime(a.appliedAt)}</td>
              <td className="actions">
                <a href={a.gmailUrl} target="_blank" rel="noreferrer" title="Open in Gmail">
                  ✉︎
                </a>
                <button
                  className="link danger"
                  title="Remove (won't come back on sync)"
                  onClick={() => {
                    if (confirm(`Remove ${a.company}?`)) onDelete(a.id)
                  }}
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
