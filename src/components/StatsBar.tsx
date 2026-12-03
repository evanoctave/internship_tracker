import type { Application, Status } from '../lib/store'

const TILES: { status: Status; label: string }[] = [
  { status: 'applied', label: 'Applied' },
  { status: 'interview', label: 'Interview' },
  { status: 'offer', label: 'Offer' },
  { status: 'rejected', label: 'Rejected' },
]

interface Props {
  applications: Application[]
  filter: Status | null
  onFilter: (s: Status | null) => void
}

export function StatsBar({ applications, filter, onFilter }: Props) {
  return (
    <div className="stats">
      {TILES.map(({ status, label }) => {
        const count = applications.filter((a) => a.status === status).length
        const active = filter === status
        return (
          <button
            key={status}
            className={`tile tile-${status}${active ? ' active' : ''}`}
            aria-pressed={active}
            onClick={() => onFilter(active ? null : status)}
          >
            <span className="tile-count">{count}</span>
            <span className="tile-label">{label}</span>
          </button>
        )
      })}
    </div>
  )
}
