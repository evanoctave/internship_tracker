# Gmail-Powered Internship Tracker — Design

**Date:** 2026-12-01
**Status:** Approved
**Stack:** Vite 8, React 19, TypeScript 6, no backend

## Goal

A single-page app at `localhost:5173` that signs into the user's Gmail (read-only), finds internship application confirmation and status emails, parses them into structured applications, and renders a tracker. All state lives in the browser. No server.

## Non-goals (v1)

- Manual "add application" form
- Backend, database, or multi-device sync
- LLM-based extraction
- Auto-marking applications as ghosted after N days
- Writing to Gmail (labels, archive, etc.)

## Findings from the real inbox

Sampled one year of mail. Six shapes appear:

| Shape | Example | Where the company name lives |
|---|---|---|
| Company in subject | "Thank you for applying to SpaceX", "Your Application to Anduril", "Thanks for applying to Google", "Thank you for Applying to Amazon!" | subject |
| ATS sender, company in subject and From display name | `Western Digital <notification@smartrecruiters.com>`, subject "Thank you for applying to Western Digital" | subject, From name |
| ATS sender, generic subject | `notify@dayforce.com`, subject "Thank you for applying", snippet "Thank you for applying for a position with Associated Students, CSUF, Inc." | snippet only |
| Ambiguous "interest" wording | "Evan Thank you for your interest in Tesla", "Thank you for your interest in NVIDIA" via `nvidia@myworkday.com` | subject; status must be decided from snippet (confirmation vs. rejection) |
| Status update from a human | `hbarzily@meta.com`, "Meta Next Steps: Online Assessments" | subject keyword, matched to an existing application by company |
| Noise | reddit digests, Medium, hackathons (Cal Hacks, LA Hacks, Freetail), college admissions (`.edu`, `educomms.com`), job newsletters (Unstop, Runway), Sallie | must be filtered |

The Gmail `snippet` field (~200 chars) contained enough text in every sampled case. The parser therefore works on `From`, `Subject`, `Date`, and `snippet` only. No body decoding.

## Architecture

```
┌──────────┐   token    ┌──────────┐  list/get   ┌───────────┐
│ SignIn   │──────────▶ │ gmail.ts │───────────▶ │ Gmail API │
└──────────┘            └────┬─────┘             └───────────┘
                             │ raw messages
                             ▼
                        ┌──────────┐  ParsedEmail[]  ┌──────────┐
                        │ parse.ts │───────────────▶ │ sync.ts  │
                        └──────────┘                 └────┬─────┘
                                                          │ merge
                                                          ▼
                        ┌──────────┐   Store         ┌──────────┐
                        │ React UI │◀──────────────▶ │ store.ts │◀──▶ localStorage
                        └──────────┘                 └──────────┘
```

### Module responsibilities

| File | Does | Depends on |
|---|---|---|
| `src/lib/gmail.ts` | Google Identity Services token client; `listMessageIds(query)` with pagination; `getMessageMeta(id)`; retry/backoff | GIS script, `fetch` |
| `src/lib/parse.ts` | Pure: `parseEmail(raw) → ParsedEmail \| null`. Noise filter, classification, company/role extraction | nothing |
| `src/lib/store.ts` | `loadStore()`, `saveStore()`, `mergeParsed(store, parsed[]) → { store, summary }` | `localStorage` |
| `src/lib/sync.ts` | `runSync(token, store) → { store, summary }`: build query → list → fetch → parse → merge | gmail, parse, store |
| `src/components/*` | SignIn, SyncButton, StatsBar, ApplicationTable, StatusBadge, NeedsReview | store types |
| `src/App.tsx` | Holds token + store in state, wires components | all above |

Each module is testable alone. `parse.ts` has zero imports and is the only module with unit tests in v1.

## 1. Auth

- Load `https://accounts.google.com/gsi/client` via a `<script>` tag in `index.html`.
- Use `google.accounts.oauth2.initTokenClient` with scope `https://www.googleapis.com/auth/gmail.readonly`.
- Client ID comes from `import.meta.env.VITE_GOOGLE_CLIENT_ID`. Store it in `.env.local` (gitignored).
- Access token is kept in React state only. Never written to `localStorage`.
- Any `401` from the API clears the token and returns the UI to the sign-in state.

**One-time Google Cloud setup (user does this once):**

1. Create a project at console.cloud.google.com.
2. APIs & Services → Library → enable **Gmail API**.
3. OAuth consent screen → External → Testing → add `evanoctav3@gmail.com` as a test user.
4. Credentials → Create OAuth client ID → Web application → Authorized JavaScript origin `http://localhost:5173`.
5. Copy the client ID into `.env.local` as `VITE_GOOGLE_CLIENT_ID=...`.

## 2. Fetch

**Endpoints**

```
GET https://gmail.googleapis.com/gmail/v1/users/me/messages?q={query}&maxResults=100[&pageToken=...]
GET https://gmail.googleapis.com/gmail/v1/users/me/messages/{id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date
```

`format=metadata` returns `snippet`, `internalDate`, and the requested headers. Cheap, no base64.

**Full-sync query** (first run or when `lastSyncAt` is null):

```
newer_than:1y
(subject:(applying OR application OR "your interest" OR "next steps" OR interview OR assessment)
 OR from:(smartrecruiters.com OR dayforce.com OR myworkday.com OR greenhouse.io OR lever.co OR ashbyhq.com OR icims.com))
-from:redditmail.com -from:linkedin.com -from:indeed.com -category:promotions
```

**Incremental sync:** replace `newer_than:1y` with `after:YYYY/MM/DD` where the date is `lastSyncAt` minus one day. Already-seen message IDs are skipped at merge time, so the overlap is harmless.

**Concurrency:** fetch message metadata in batches of 10 parallel requests. On `429` or `5xx`, exponential backoff (500 ms, 1 s, 2 s), three attempts, then throw. `sync.ts` surfaces the error; partial results from earlier batches are still merged.

## 3. Parser

```ts
interface RawEmail {
  id: string
  threadId: string
  from: string        // full header, e.g. "Western Digital <notification@smartrecruiters.com>"
  subject: string
  snippet: string
  date: string        // ISO, from internalDate
}

type EmailKind = 'confirmation' | 'rejection' | 'interview' | 'offer'

interface ParsedEmail {
  id: string
  threadId: string
  kind: EmailKind
  company: string | null
  companyKey: string | null
  role: string | null
  date: string
  confidence: 'high' | 'medium' | 'low'
  subject: string
  snippet: string
  gmailUrl: string    // https://mail.google.com/mail/u/0/#all/{threadId}
}

function parseEmail(raw: RawEmail): ParsedEmail | null
```

Returns `null` for noise. Returns a `ParsedEmail` with `company: null` when the kind is recognized but no company could be extracted (goes to `needsReview`).

### Step 1 — Noise filter (return null)

- Sender domain ends with `.edu` or `educomms.com`.
- Sender domain in blocklist: `redditmail.com`, `medium.com`, `substack.com`, `unstop.news`, `joinrunway.io`, `getcracked.io`, `linkedin.com`, `indeed.com`, `handshake.com`, `glassdoor.com`.
- Subject or snippet contains (case-insensitive): `hackathon`, `hacks`, `newsletter`, `digest`, `daily dose`, `unsubscribe from`, `webinar`, `scholarship`, `financial aid`, `housing`.
- Sender is the user's own address.

### Step 2 — Classify kind

Evaluate in this order; first match wins. Rejection is checked before confirmation so that "Thank you for your interest" rejections are not misread.

| Kind | Regex (case-insensitive) | Applied to |
|---|---|---|
| `rejection` | `unfortunately\|not (be )?moving forward\|other candidates\|regret to\|decided to (pursue\|move forward with) other\|not selected\|will not be (proceeding\|moving)\|no longer under consideration` | snippet |
| `offer` | `\boffer\b.*\b(congratulations\|pleased\|excited)\|(congratulations\|pleased\|excited).*\boffer\b` | subject + snippet |
| `interview` | `\binterview\b\|online assessment\|coding challenge\|hackerrank\|codesignal\|next steps\|phone screen\|take-home` | subject + snippet |
| `confirmation` | `thank(s\| you) for (applying\|your (interest\|application))\|your application (to\|for\|has been)\|application (received\|confirmation\|submitted)\|we('ve\| have) received your application\|successfully (applied\|submitted)` | subject |

No match → return `null`.

### Step 3 — Extract company

Ordered fallbacks; stop at the first hit. Record which rung hit as `confidence`.

| Rung | Confidence | Rule |
|---|---|---|
| a | high | Subject regex: `(?:applying\|application\|interest in\|apply\|thank you from)\s+(?:to\|for\|with\|in\|at)?\s*([A-Z][\w&.'\- ]+?)\s*[!.:]?\s*$`. Also strip a leading first name if the subject starts with the user's name (Tesla case). |
| b | high | **Confirmation kind only.** From display name, if present and not in the ATS name list (`SmartRecruiters`, `Dayforce`, `Workday`, `Greenhouse`, `Lever`, `Ashby`, `iCIMS`, `no-reply`, `noreply`, `notification`, `notify`). Skipped for interview/offer/rejection emails because those are often sent by a named recruiter, and the display name would be a person. |
| c | medium | Snippet regex: `(?:position (?:with\|at)\|applying (?:to\|for a position with)\|interest in\|application (?:to\|with\|at))\s+([A-Z][\w&.,'\- ]+?)(?:,? Inc\.?\|,? LLC\|,? Corp\.?\|\.\|,\|!)` |
| d | low | Sender domain, second-level label, title-cased (`anduril.com` → `Anduril`, `mail.amazon.jobs` → `Amazon`). Skipped if the domain is in the ATS domain list (`smartrecruiters.com`, `dayforce.com`, `dayforcehcm.com`, `myworkday.com`, `greenhouse.io`, `lever.co`, `ashbyhq.com`, `icims.com`, `workablemail.com`, `jobvite.com`, `successfactors.com`, `oraclecloud.com`). |

Post-process every hit with `cleanCompany()`: trim, strip trailing `!`, `.`, `,`, strip suffixes `Inc`, `Inc.`, `LLC`, `Corp`, `Corporation`, `Ltd`, strip trailing `Hiring Team`, `Recruiting`, `Careers`, `Talent`.

`companyKey = cleanCompany(name).toLowerCase().replace(/[^a-z0-9]/g, '')`.

### Step 4 — Extract role (optional)

Snippet regexes, first match wins, else `null`:

- `position of (.+?)\.`
- `for the (.+?(?:Intern|Internship|Analyst|Co-op)[^.]*?)(?:\.| position| role)`
- `(?:role|position):?\s+(.+?)[.\n]`
- `applied (?:to|for) (?:the )?(.+?(?:Intern|Internship)[^.]*?)\.`

Trim and cap at 80 chars.

### Fixtures (must pass)

Build `parse.test.ts` with these real cases. Snippets abbreviated here; copy actual snippet text from Gmail.

| From | Subject | Expected |
|---|---|---|
| `no-reply-recruiting@spacex.com` | Thank you for applying to SpaceX | confirmation, SpaceX, high |
| `no-reply@anduril.com` | Your Application to Anduril | confirmation, Anduril, high |
| `noreply@mail.amazon.jobs` | Thank you for Applying to Amazon! | confirmation, Amazon, high |
| `noreply@google.com` | Thanks for applying to Google | confirmation, Google, high |
| `Western Digital <notification@smartrecruiters.com>` | Thank you for applying to Western Digital | confirmation, Western Digital, high, role "Summer 2027 Intern - Software Engineering" |
| `notify@dayforce.com` | Thank you for applying | confirmation, Associated Students, CSUF, medium (from snippet) |
| `noreply@tesla.com` | Evan Thank you for your interest in Tesla | confirmation, Tesla, high (leading name stripped) |
| `nvidia@myworkday.com` | Thank you for your interest in NVIDIA | confirmation, NVIDIA, high |
| `hbarzily@meta.com` | Meta Next Steps: Online Assessments | interview, Meta (via domain, low) |
| `hello@freetailhackers.com` | We received your application | null (hackathon) |
| `noreply@redditmail.com` | "Finally got an Internship" | null (blocklist) |
| `admissions@whittier.educomms.com` | Your Fall 2026 application checklist and next steps | null (edu) |
| `noreply@unstop.news` | Intern at Adobe \| ₹1.1 Lakh/Month Stipend | null (blocklist) |

Add a synthetic rejection fixture: subject "Update on your application to Acme", snippet "…we have decided to move forward with other candidates…" → rejection, Acme, high.

## 4. Data model and store

```ts
type Status = 'applied' | 'interview' | 'offer' | 'rejected'

interface Application {
  id: string              // Gmail message id of the first confirmation
  company: string
  companyKey: string
  role: string | null
  status: Status
  appliedAt: string       // ISO
  updatedAt: string       // ISO, last status change
  emailIds: string[]      // every message merged into this application
  gmailUrl: string
  confidence: 'high' | 'medium' | 'low'
  manualOverride: boolean // true once the user edits anything; sync will not change company/role/status
}

interface Store {
  version: 1
  lastSyncAt: string | null
  applications: Application[]
  needsReview: ParsedEmail[]   // kind recognized, company null or no matching application
  ignoredIds: string[]         // Gmail ids the user dismissed from needsReview
}
```

- `localStorage` key: `internship-tracker:v1`.
- `loadStore()` validates `version === 1`; on parse failure or wrong version it returns an empty store and sets a `storeResetWarning` flag the UI shows once.
- Status rank: `applied(0) < interview(1) < offer(2)`, `rejected` is terminal. Sync only moves status upward or to `rejected`. The user can set anything via the UI.

### Merge rules (`mergeParsed`)

For each `ParsedEmail` in date order:

1. Skip if `id` is already in any `application.emailIds` or in `ignoredIds`.
2. If `company` is null → push to `needsReview`, continue.
3. Find an existing application with the same `companyKey`. For `confirmation`, also require `|appliedAt − date| ≤ 30 days`; otherwise treat as a new application (re-applied).
4. `confirmation`, no match → create `Application` with `status: 'applied'`.
5. `confirmation`, match → append `id` to `emailIds`. Fill in `role` if it was null.
6. `interview` / `offer` / `rejection`, match → append `id`; if not `manualOverride` and the new status outranks the current one (or is `rejected`), update `status` and `updatedAt`.
7. `interview` / `offer` / `rejection`, no match → push to `needsReview`. (A status email for an application never confirmed, e.g. applied via a form with no confirmation.)

Returns the updated store plus `{ added, updated, review }` counts for the UI.

### Resolving `needsReview`

The user can:

- **Assign to company:** type a name → creates a new application (if `kind` is confirmation) or attaches to the matching application by `companyKey`. Sets `manualOverride: true` on that application.
- **Ignore:** moves the id into `ignoredIds`.

## 5. UI (v1)

Single page.

- **Header:** title, sign-in button (when no token) or Sync button + "Last synced 3 min ago" + result of last sync ("added 4, updated 1, 2 to review").
- **StatsBar:** counts per status as four tiles. Clicking a tile filters the table.
- **ApplicationTable:** sorted by `appliedAt` desc. Columns: Company, Role, Status (a `<select>`; changing it sets `manualOverride`), Applied (relative + absolute on hover), Gmail link icon. Low-confidence rows show a subtle marker so the user can eyeball them.
- **NeedsReview:** collapsible section listing subject + snippet + sender, with a company text input, "Save", and "Ignore".
- Empty state before first sync: short explanation and the Sync button.

No routing, no global state library. `App.tsx` holds `token`, `store`, `syncing`, `error` in `useState` and passes down props.

## 6. Error handling

| Situation | Behavior |
|---|---|
| `401` from Gmail | clear token, show sign-in, keep store intact |
| `429` / `5xx` | backoff ×3 inside `gmail.ts`; if still failing, `sync.ts` merges what it has and surfaces "Sync incomplete: …" |
| Network offline | same as above; store untouched |
| Parser finds kind but no company | `needsReview`, never dropped |
| Corrupt `localStorage` | reset to empty store, show one-time warning |
| GIS script fails to load | sign-in button disabled with "Google sign-in unavailable" text |

## 7. Testing

- `vitest` for `parse.ts` using the fixture table above. Add a fixture every time a real email is mis-parsed.
- `store.ts` merge rules get unit tests for: dedupe by id, 30-day re-apply window, status only moves forward, `manualOverride` blocks sync changes.
- `gmail.ts` and UI are verified manually against the real inbox in v1.

## 8. Security notes

- Scope is read-only. The app can never send, delete, or label mail.
- Token lives in memory for the tab's lifetime (~1 hour). Refresh page → sign in again. Acceptable for a local tool.
- `.env.local` holds the client ID. A web OAuth client ID is not a secret, but keep it out of the repo anyway.
- Nothing leaves the browser except calls to `googleapis.com`.

## Open follow-ups (not v1)

- Auto-ghost after 45 days with no update.
- Manual add form for applications with no confirmation email.
- Export to CSV.
- LLM fallback for `needsReview` items.
