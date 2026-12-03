import { useState } from 'react'
import type { ParsedEmail } from '../lib/parse'
import { shortDate } from '../lib/time'

interface Props {
  items: ParsedEmail[]
  onResolve: (emailId: string, company: string) => void
  onIgnore: (emailId: string) => void
}

export function NeedsReview({ items, onResolve, onIgnore }: Props) {
  if (items.length === 0) return null
  return (
    <details className="review">
      <summary>
        {items.length} email{items.length === 1 ? '' : 's'} need review
      </summary>
      <p className="muted">
        These look like application emails, but the company couldn't be matched. Type the company to keep one, or ignore it.
      </p>
      <ul>
        {items.map((e) => (
          <ReviewItem key={e.id} item={e} onResolve={onResolve} onIgnore={onIgnore} />
        ))}
      </ul>
    </details>
  )
}

function ReviewItem({ item, onResolve, onIgnore }: { item: ParsedEmail } & Omit<Props, 'items'>) {
  const [company, setCompany] = useState(item.company ?? '')
  return (
    <li className="review-item">
      <div className="review-meta">
        <span className={`kind kind-${item.kind}`}>{item.kind}</span>
        <a href={item.gmailUrl} target="_blank" rel="noreferrer">
          {item.subject}
        </a>
        <span className="muted"> · {item.from} · {shortDate(item.date)}</span>
      </div>
      <p className="snippet">{item.snippet}</p>
      <form
        className="review-form"
        onSubmit={(ev) => {
          ev.preventDefault()
          onResolve(item.id, company)
        }}
      >
        <input value={company} onChange={(ev) => setCompany(ev.target.value)} placeholder="Company" aria-label="Company" />
        <button type="submit" disabled={!company.trim()}>
          Save
        </button>
        <button type="button" className="link" onClick={() => onIgnore(item.id)}>
          Ignore
        </button>
      </form>
    </li>
  )
}
