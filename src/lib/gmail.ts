// Gmail access: Google Identity Services sign-in (read-only scope) and the
// two REST calls we need. The token lives in memory only, never localStorage.

import type { RawEmail } from './parse'

const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const API = 'https://gmail.googleapis.com/gmail/v1/users/me'

// Minimal types for the bits of the GIS library we use.
interface TokenResponse {
  access_token?: string
  error?: string
  error_description?: string
}
interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void
}
declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient(config: {
            client_id: string
            scope: string
            callback: (resp: TokenResponse) => void
            error_callback?: (err: { type: string; message?: string }) => void
          }): TokenClient
        }
      }
    }
  }
}

export class GmailAuthError extends Error {}

export function clientId(): string | undefined {
  return import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
}

export function isGisLoaded(): boolean {
  return !!window.google?.accounts?.oauth2
}

// Opens Google's consent popup and resolves with an access token.
export function requestToken(): Promise<string> {
  const id = clientId()
  if (!id) return Promise.reject(new Error('VITE_GOOGLE_CLIENT_ID is not set in .env.local'))
  if (!window.google) return Promise.reject(new Error('Google sign-in unavailable'))
  const google = window.google
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: id,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.access_token) resolve(resp.access_token)
        else reject(new Error(resp.error_description || resp.error || 'Sign-in failed'))
      },
      error_callback: (err) => reject(new Error(err.message || `Sign-in ${err.type}`)),
    })
    client.requestAccessToken()
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// GET with exponential backoff on 429/5xx: 500 ms, 1 s, 2 s, then give up.
async function gmailGet<T>(token: string, url: string): Promise<T> {
  const delays = [500, 1000, 2000]
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) return (await res.json()) as T
    if (res.status === 401) throw new GmailAuthError('Signed out: Google session expired')
    const retryable = res.status === 429 || res.status >= 500
    if (!retryable || attempt >= delays.length) {
      throw new Error(`Gmail API ${res.status}: ${(await res.text()).slice(0, 200)}`)
    }
    await sleep(delays[attempt])
  }
}

export async function getProfileEmail(token: string): Promise<string> {
  const p = await gmailGet<{ emailAddress: string }>(token, `${API}/profile`)
  return p.emailAddress
}

export async function listMessageIds(token: string, query: string): Promise<string[]> {
  const ids: string[] = []
  let pageToken: string | undefined
  do {
    const params = new URLSearchParams({ q: query, maxResults: '100' })
    if (pageToken) params.set('pageToken', pageToken)
    const page = await gmailGet<{ messages?: { id: string }[]; nextPageToken?: string }>(
      token,
      `${API}/messages?${params}`,
    )
    ids.push(...(page.messages ?? []).map((m) => m.id))
    pageToken = page.nextPageToken
  } while (pageToken)
  return ids
}

interface MessageMeta {
  id: string
  threadId: string
  snippet: string
  internalDate: string
  payload: { headers: { name: string; value: string }[] }
}

export async function getMessageMeta(token: string, id: string): Promise<RawEmail> {
  const params = new URLSearchParams({ format: 'metadata' })
  for (const h of ['From', 'Subject', 'Date']) params.append('metadataHeaders', h)
  const m = await gmailGet<MessageMeta>(token, `${API}/messages/${id}?${params}`)
  const header = (name: string) => m.payload.headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''
  return {
    id: m.id,
    threadId: m.threadId,
    from: header('From'),
    subject: header('Subject'),
    snippet: m.snippet ?? '',
    date: new Date(Number(m.internalDate)).toISOString(),
  }
}
