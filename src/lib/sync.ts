// One sync run: build query → list ids → fetch metadata → parse → merge.

import { GmailAuthError, getMessageMeta, getProfileEmail, listMessageIds } from './gmail'
import { parseEmail } from './parse'
import type { ParsedEmail } from './parse'
import { mergeParsed } from './store'
import type { MergeSummary, Store } from './store'

const BATCH_SIZE = 10

const QUERY_BODY =
  '(subject:(applying OR application OR "your interest" OR "next steps" OR interview OR assessment) ' +
  'OR from:(smartrecruiters.com OR dayforce.com OR myworkday.com OR greenhouse.io OR greenhouse-mail.io OR lever.co OR ashbyhq.com OR icims.com OR codesignal.com)) ' +
  '-from:redditmail.com -from:linkedin.com -from:indeed.com -category:promotions'

export function buildQuery(lastSyncAt: string | null): string {
  if (!lastSyncAt) return `newer_than:1y ${QUERY_BODY}`
  // One day of overlap; already-seen ids are skipped, so it's harmless.
  const d = new Date(new Date(lastSyncAt).getTime() - 24 * 60 * 60 * 1000)
  const date = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
  return `after:${date} ${QUERY_BODY}`
}

export interface SyncResult {
  store: Store
  summary: MergeSummary
  error: string | null // set when the sync stopped early; partial results are still merged
  authExpired: boolean
}

export async function runSync(
  token: string,
  store: Store,
  onProgress?: (done: number, total: number) => void,
): Promise<SyncResult> {
  const parsed: ParsedEmail[] = []
  let error: string | null = null
  let authExpired = false

  try {
    const selfEmail = await getProfileEmail(token)
    const known = new Set([
      ...store.applications.flatMap((a) => a.emailIds),
      ...store.needsReview.map((r) => r.id),
      ...store.ignoredIds,
    ])
    const ids = (await listMessageIds(token, buildQuery(store.lastSyncAt))).filter((id) => !known.has(id))
    onProgress?.(0, ids.length)

    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const batch = await Promise.all(ids.slice(i, i + BATCH_SIZE).map((id) => getMessageMeta(token, id)))
      for (const raw of batch) {
        const p = parseEmail(raw, { selfEmail })
        if (p) parsed.push(p)
      }
      onProgress?.(Math.min(i + BATCH_SIZE, ids.length), ids.length)
    }
  } catch (e) {
    authExpired = e instanceof GmailAuthError
    error = e instanceof Error ? e.message : String(e)
  }

  const merged = mergeParsed(store, parsed)
  // Only advance lastSyncAt on a complete run, so a failed sync is retried in full.
  if (!error) merged.store.lastSyncAt = new Date().toISOString()
  return { ...merged, error, authExpired }
}
