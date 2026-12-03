# Internship tracker

Reads internship confirmation and status emails from Gmail (read-only) and turns them into a tracker. Runs entirely in the browser: no backend, no AI. Company names and statuses are extracted with plain regex rules in `src/lib/parse.ts`.

Design: `docs/superpowers/specs/2026-12-01-gmail-internship-tracker-design.md`

## One-time Google setup (~10 min)

1. Go to https://console.cloud.google.com and create a project.
2. **APIs & Services → Library** → search "Gmail API" → **Enable**.
3. **APIs & Services → OAuth consent screen** → External → fill in app name + your email → under **Test users** add your Gmail address. Leave it in Testing mode.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID** → type **Web application** → under **Authorized JavaScript origins** add `http://localhost:5173` → Create.
5. Copy the client ID, then:
   ```
   cp .env.example .env.local
   ```
   and paste it into `.env.local`.

## Run

```
npm install
npm run dev        # http://localhost:5173
npm test           # parser + store tests
```

Click **Sign in with Google**, then **Sync**. The first sync scans the last year; later syncs only fetch new mail. Data is saved in localStorage. The Google token stays in memory only, so you sign in again after a page refresh.

## When an email is mis-parsed

1. Copy its From, Subject and snippet into a new case in `src/lib/parse.test.ts`.
2. Run `npm run test:watch` and adjust the regexes in `src/lib/parse.ts` until it passes.

## Layout

| File | Does |
|---|---|
| `src/lib/parse.ts` | Email → `{ kind, company, role }` or null. Pure, tested. |
| `src/lib/store.ts` | Data model, localStorage, merge rules. Tested. |
| `src/lib/gmail.ts` | Google sign-in + Gmail REST calls with retry. |
| `src/lib/sync.ts` | Query → fetch → parse → merge. |
| `src/components/*` | Header, stats tiles, table, needs-review list. |
