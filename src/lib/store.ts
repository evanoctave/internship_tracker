// Application data model, localStorage persistence, and the rules for
// merging parsed emails into applications (spec §4).

import type { Confidence, EmailKind, ParsedEmail } from './parse'

export type Status = 'applied' | 'interview' | 'offer' | 'rejected'

export interface Application {
  id: string // Gmail message id of the first confirmation
  company: string
  companyKey: string
  role: string | null
  status: Status
  appliedAt: string
  updatedAt: string
  emailIds: string[]
  gmailUrl: string
  confidence: Confidence
  manualOverride: boolean // true once the user edits anything; sync won't change status
}

export interface Store {
  version: 1
  lastSyncAt: string | null
  applications: Application[]
  needsReview: ParsedEmail[]
  ignoredIds: string[]
}

export interface MergeSummary {
  added: number
  updated: number
  review: number
}

export const STORAGE_KEY = 'internship-tracker:v1'
const DAY_MS = 24 * 60 * 60 * 1000
const REAPPLY_WINDOW_MS = 30 * DAY_MS

const RANK: Record<Status, number> = { applied: 0, interview: 1, offer: 2, rejected: 3 }

const KIND_STATUS: Record<EmailKind, Status> = {
  confirmation: 'applied',
  interview: 'interview',
  offer: 'offer',
  rejection: 'rejected',
}

export function emptyStore(): Store {
  return { version: 1, lastSyncAt: null, applications: [], needsReview: [], ignoredIds: [] }
}

export function toCompanyKey(company: string): string {
  return company.toLowerCase().replace(/[^a-z0-9]/g, '')
}

// ---------- Persistence ----------

export function loadStore(): { store: Store; resetWarning: boolean } {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (raw === null) return { store: emptyStore(), resetWarning: false }
  try {
    const data = JSON.parse(raw) as Store
    if (data?.version !== 1 || !Array.isArray(data.applications) || !Array.isArray(data.needsReview) || !Array.isArray(data.ignoredIds)) {
      return { store: emptyStore(), resetWarning: true }
    }
    return { store: data, resetWarning: false }
  } catch {
    return { store: emptyStore(), resetWarning: true }
  }
}

export function saveStore(store: Store): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
}

// ---------- Merge ----------

function time(iso: string): number {
  return new Date(iso).getTime()
}

// Latest application at this company that was applied on or before `date`;
// falls back to the latest one overall.
function findForStatus(apps: Application[], key: string, date: string): Application | undefined {
  const same = apps.filter((a) => a.companyKey === key).sort((a, b) => time(b.appliedAt) - time(a.appliedAt))
  return same.find((a) => time(a.appliedAt) <= time(date)) ?? same[0]
}

function findForConfirmation(apps: Application[], key: string, date: string): Application | undefined {
  return apps.find((a) => a.companyKey === key && Math.abs(time(a.appliedAt) - time(date)) <= REAPPLY_WINDOW_MS)
}

// Sync may only move status forward; rejected is terminal.
function canAdvance(current: Status, next: Status): boolean {
  if (current === 'rejected') return false
  return RANK[next] > RANK[current]
}

function newApplication(e: ParsedEmail, company: string, status: Status, manual: boolean): Application {
  return {
    id: e.id,
    company,
    companyKey: toCompanyKey(company),
    role: e.role,
    status,
    appliedAt: e.date,
    updatedAt: e.date,
    emailIds: [e.id],
    gmailUrl: e.gmailUrl,
    confidence: manual ? 'high' : e.confidence,
    manualOverride: manual,
  }
}

export function mergeParsed(store: Store, parsed: ParsedEmail[]): { store: Store; summary: MergeSummary } {
  const next: Store = structuredClone(store)
  const summary: MergeSummary = { added: 0, updated: 0, review: 0 }
  const seen = new Set<string>([
    ...next.applications.flatMap((a) => a.emailIds),
    ...next.ignoredIds,
    ...next.needsReview.map((r) => r.id),
  ])
  const updatedIds = new Set<string>()

  const sorted = [...parsed].sort((a, b) => time(a.date) - time(b.date))
  for (const e of sorted) {
    if (seen.has(e.id)) continue
    seen.add(e.id)

    if (!e.company || !e.companyKey) {
      next.needsReview.push(e)
      summary.review++
      continue
    }

    if (e.kind === 'confirmation') {
      const match = findForConfirmation(next.applications, e.companyKey, e.date)
      if (!match) {
        next.applications.push(newApplication(e, e.company, 'applied', false))
        summary.added++
      } else {
        match.emailIds.push(e.id)
        if (!match.role && e.role) match.role = e.role
      }
      continue
    }

    const match = findForStatus(next.applications, e.companyKey, e.date)
    if (!match) {
      next.needsReview.push(e)
      summary.review++
      continue
    }
    match.emailIds.push(e.id)
    const status = KIND_STATUS[e.kind]
    if (!match.manualOverride && canAdvance(match.status, status)) {
      match.status = status
      match.updatedAt = e.date
      if (!updatedIds.has(match.id)) {
        updatedIds.add(match.id)
        summary.updated++
      }
    }
  }

  return { store: next, summary }
}

// ---------- User actions ----------

export function setStatus(store: Store, appId: string, status: Status): Store {
  return {
    ...store,
    applications: store.applications.map((a) =>
      a.id === appId ? { ...a, status, updatedAt: new Date().toISOString(), manualOverride: true } : a,
    ),
  }
}

export function updateApplication(store: Store, appId: string, patch: Partial<Pick<Application, 'company' | 'role'>>): Store {
  return {
    ...store,
    applications: store.applications.map((a) => {
      if (a.id !== appId) return a
      const company = patch.company?.trim() || a.company
      return { ...a, ...patch, company, companyKey: toCompanyKey(company), manualOverride: true }
    }),
  }
}

export function deleteApplication(store: Store, appId: string): Store {
  const app = store.applications.find((a) => a.id === appId)
  return {
    ...store,
    applications: store.applications.filter((a) => a.id !== appId),
    // Remember its emails so the next sync doesn't recreate it.
    ignoredIds: [...store.ignoredIds, ...(app?.emailIds ?? [])],
  }
}

export function ignoreReview(store: Store, emailId: string): Store {
  return {
    ...store,
    needsReview: store.needsReview.filter((r) => r.id !== emailId),
    ignoredIds: [...store.ignoredIds, emailId],
  }
}

// User typed a company name for a needs-review email.
export function resolveReview(store: Store, emailId: string, companyName: string): Store {
  const e = store.needsReview.find((r) => r.id === emailId)
  const company = companyName.trim()
  if (!e || !company) return store

  const next: Store = structuredClone(store)
  next.needsReview = next.needsReview.filter((r) => r.id !== emailId)
  const key = toCompanyKey(company)
  const status = KIND_STATUS[e.kind]

  const match =
    e.kind === 'confirmation'
      ? findForConfirmation(next.applications, key, e.date)
      : findForStatus(next.applications, key, e.date)

  if (!match) {
    next.applications.push(newApplication(e, company, status, true))
    return next
  }
  match.emailIds.push(e.id)
  match.manualOverride = true
  if (!match.role && e.role) match.role = e.role
  if (canAdvance(match.status, status)) {
    match.status = status
    match.updatedAt = e.date
  }
  return next
}
