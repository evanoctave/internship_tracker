import { describe, it, expect, beforeEach } from 'vitest'
import {
  emptyStore,
  mergeParsed,
  loadStore,
  saveStore,
  resolveReview,
  ignoreReview,
  setStatus,
  STORAGE_KEY,
} from './store'
import type { ParsedEmail, EmailKind } from './parse'

function pe(id: string, kind: EmailKind, company: string | null, date: string, role: string | null = null): ParsedEmail {
  return {
    id,
    threadId: `t-${id}`,
    kind,
    company,
    companyKey: company ? company.toLowerCase().replace(/[^a-z0-9]/g, '') : null,
    role,
    date,
    confidence: 'high',
    subject: `subject ${id}`,
    snippet: '',
    from: 'x@example.com',
    gmailUrl: `https://mail.google.com/mail/u/0/#all/t-${id}`,
  }
}

describe('mergeParsed', () => {
  it('creates an application from a confirmation', () => {
    const { store, summary } = mergeParsed(emptyStore(), [pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z', 'SWE Intern')])
    expect(store.applications).toHaveLength(1)
    expect(store.applications[0]).toMatchObject({ company: 'Acme', status: 'applied', role: 'SWE Intern', emailIds: ['1'] })
    expect(summary).toEqual({ added: 1, updated: 0, review: 0 })
  })

  it('dedupes by message id', () => {
    const first = mergeParsed(emptyStore(), [pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z')]).store
    const { store, summary } = mergeParsed(first, [pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z')])
    expect(store.applications).toHaveLength(1)
    expect(summary).toEqual({ added: 0, updated: 0, review: 0 })
  })

  it('second confirmation within 30 days attaches and fills missing role', () => {
    const { store } = mergeParsed(emptyStore(), [
      pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z'),
      pe('2', 'confirmation', 'Acme', '2026-10-10T00:00:00Z', 'Data Intern'),
    ])
    expect(store.applications).toHaveLength(1)
    expect(store.applications[0].emailIds).toEqual(['1', '2'])
    expect(store.applications[0].role).toBe('Data Intern')
  })

  it('confirmation more than 30 days later is a new application', () => {
    const { store } = mergeParsed(emptyStore(), [
      pe('1', 'confirmation', 'Acme', '2026-01-01T00:00:00Z'),
      pe('2', 'confirmation', 'Acme', '2026-06-01T00:00:00Z'),
    ])
    expect(store.applications).toHaveLength(2)
  })

  it('status moves forward only', () => {
    const { store, summary } = mergeParsed(emptyStore(), [
      pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z'),
      pe('2', 'offer', 'Acme', '2026-10-20T00:00:00Z'),
      pe('3', 'interview', 'Acme', '2026-10-25T00:00:00Z'),
    ])
    expect(store.applications[0].status).toBe('offer')
    expect(store.applications[0].emailIds).toEqual(['1', '2', '3'])
    expect(summary.updated).toBe(1)
  })

  it('rejection always applies, and is terminal', () => {
    const { store } = mergeParsed(emptyStore(), [
      pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z'),
      pe('2', 'interview', 'Acme', '2026-10-05T00:00:00Z'),
      pe('3', 'rejection', 'Acme', '2026-10-10T00:00:00Z'),
      pe('4', 'offer', 'Acme', '2026-10-15T00:00:00Z'),
    ])
    expect(store.applications[0].status).toBe('rejected')
  })

  it('status email attaches to the latest application at that company', () => {
    const { store } = mergeParsed(emptyStore(), [
      pe('1', 'confirmation', 'Acme', '2026-01-01T00:00:00Z'),
      pe('2', 'confirmation', 'Acme', '2026-06-01T00:00:00Z'),
      pe('3', 'interview', 'Acme', '2026-06-10T00:00:00Z'),
    ])
    const byId = Object.fromEntries(store.applications.map((a) => [a.id, a]))
    expect(byId['1'].status).toBe('applied')
    expect(byId['2'].status).toBe('interview')
  })

  it('manualOverride blocks sync status changes', () => {
    let store = mergeParsed(emptyStore(), [pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z')]).store
    store = setStatus(store, '1', 'applied')
    store = mergeParsed(store, [pe('2', 'rejection', 'Acme', '2026-10-10T00:00:00Z')]).store
    expect(store.applications[0].status).toBe('applied')
    expect(store.applications[0].emailIds).toContain('2')
  })

  it('no company → needsReview', () => {
    const { store, summary } = mergeParsed(emptyStore(), [pe('1', 'confirmation', null, '2026-10-01T00:00:00Z')])
    expect(store.needsReview.map((r) => r.id)).toEqual(['1'])
    expect(summary.review).toBe(1)
  })

  it('status email with no matching application → needsReview', () => {
    const { store } = mergeParsed(emptyStore(), [pe('1', 'interview', 'Meta', '2026-10-01T00:00:00Z')])
    expect(store.applications).toHaveLength(0)
    expect(store.needsReview).toHaveLength(1)
  })

  it('processes in date order regardless of input order', () => {
    const { store } = mergeParsed(emptyStore(), [
      pe('2', 'interview', 'Acme', '2026-10-05T00:00:00Z'),
      pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z'),
    ])
    expect(store.applications[0].status).toBe('interview')
    expect(store.needsReview).toHaveLength(0)
  })

  it('skips ignored ids and items already in review', () => {
    let store = mergeParsed(emptyStore(), [pe('1', 'confirmation', null, '2026-10-01T00:00:00Z')]).store
    store = mergeParsed(store, [pe('1', 'confirmation', null, '2026-10-01T00:00:00Z')]).store
    expect(store.needsReview).toHaveLength(1)
    store = ignoreReview(store, '1')
    store = mergeParsed(store, [pe('1', 'confirmation', null, '2026-10-01T00:00:00Z')]).store
    expect(store.needsReview).toHaveLength(0)
    expect(store.ignoredIds).toEqual(['1'])
  })
})

describe('resolveReview', () => {
  it('confirmation → creates a manual application', () => {
    let store = mergeParsed(emptyStore(), [pe('1', 'confirmation', null, '2026-10-01T00:00:00Z')]).store
    store = resolveReview(store, '1', 'Associated Students')
    expect(store.needsReview).toHaveLength(0)
    expect(store.applications[0]).toMatchObject({ company: 'Associated Students', manualOverride: true, status: 'applied' })
  })

  it('status email → attaches to existing application and applies status', () => {
    let store = mergeParsed(emptyStore(), [
      pe('1', 'confirmation', 'Meta Platforms', '2026-10-01T00:00:00Z'),
      pe('2', 'interview', 'Meta', '2026-10-05T00:00:00Z'),
    ]).store
    expect(store.needsReview).toHaveLength(1)
    store = resolveReview(store, '2', 'Meta Platforms')
    expect(store.applications).toHaveLength(1)
    expect(store.applications[0]).toMatchObject({ status: 'interview', manualOverride: true })
    expect(store.applications[0].emailIds).toEqual(['1', '2'])
  })

  it('status email with no application → creates one with that status', () => {
    let store = mergeParsed(emptyStore(), [pe('1', 'interview', 'Meta', '2026-10-05T00:00:00Z')]).store
    store = resolveReview(store, '1', 'Meta')
    expect(store.applications[0]).toMatchObject({ company: 'Meta', status: 'interview' })
  })
})

describe('loadStore / saveStore', () => {
  beforeEach(() => {
    const mem: Record<string, string> = {}
    globalThis.localStorage = {
      getItem: (k: string) => mem[k] ?? null,
      setItem: (k: string, v: string) => void (mem[k] = v),
      removeItem: (k: string) => void delete mem[k],
      clear: () => Object.keys(mem).forEach((k) => delete mem[k]),
      key: () => null,
      length: 0,
    } as Storage
  })

  it('round-trips', () => {
    const store = mergeParsed(emptyStore(), [pe('1', 'confirmation', 'Acme', '2026-10-01T00:00:00Z')]).store
    saveStore(store)
    expect(loadStore()).toEqual({ store, resetWarning: false })
  })

  it('empty when nothing saved, no warning', () => {
    expect(loadStore()).toEqual({ store: emptyStore(), resetWarning: false })
  })

  it('corrupt data → empty store with warning', () => {
    localStorage.setItem(STORAGE_KEY, '{not json')
    expect(loadStore()).toEqual({ store: emptyStore(), resetWarning: true })
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 99 }))
    expect(loadStore().resetWarning).toBe(true)
  })
})
