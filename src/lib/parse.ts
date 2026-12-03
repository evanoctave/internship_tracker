// Turns one Gmail message (From, Subject, snippet) into a structured
// application event, or null if it's not about a job application.
// Pure functions only: no imports, no I/O. Rules are documented in
// docs/superpowers/specs/2026-12-01-gmail-internship-tracker-design.md §3.

export interface RawEmail {
  id: string
  threadId: string
  from: string // full header, e.g. "Western Digital <notification@smartrecruiters.com>"
  subject: string
  snippet: string
  date: string // ISO
}

export type EmailKind = 'confirmation' | 'rejection' | 'interview' | 'offer'
export type Confidence = 'high' | 'medium' | 'low'

export interface ParsedEmail {
  id: string
  threadId: string
  kind: EmailKind
  company: string | null
  companyKey: string | null
  role: string | null
  date: string
  confidence: Confidence
  subject: string
  snippet: string
  from: string
  gmailUrl: string
}

export interface ParseOptions {
  selfEmail?: string
}

// ---------- Lists ----------

const NOISE_DOMAINS = [
  'redditmail.com',
  'medium.com',
  'substack.com',
  'unstop.news',
  'joinrunway.io',
  'getcracked.io',
  'linkedin.com',
  'indeed.com',
  'handshake.com',
  'glassdoor.com',
  'educomms.com',
  'educative.io',
  'datacamp.com',
  'smartymeapp.com',
]

const NOISE_WORDS =
  /hackathon|\bhacks\b|newsletter|digest|daily dose|unsubscribe from|webinar|scholarship|financial aid|housing|security code|verification code|time off request/i

// Applicant-tracking systems: they send mail on behalf of the real company,
// so their domain and display name never are the company.
const ATS_DOMAINS = [
  'smartrecruiters.com',
  'dayforce.com',
  'dayforcehcm.com',
  'myworkday.com',
  'greenhouse.io',
  'greenhouse-mail.io',
  'lever.co',
  'ashbyhq.com',
  'icims.com',
  'workablemail.com',
  'jobvite.com',
  'successfactors.com',
  'oraclecloud.com',
  'codesignal.com',
  'hackerrank.com',
]

const PERSONAL_DOMAINS = ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com']

const ATS_NAME = /smartrecruiters|dayforce|workday|greenhouse|lever|ashby|icims|codesignal|hackerrank|no-?reply|notification|notify/i

// ---------- Classification ----------

const REJECTION =
  /unfortunately|not (be )?moving forward|other candidates|regret to|decided to (pursue|move forward with) other|not selected|will not be (proceeding|moving)|no longer under consideration/i
const OFFER = /\boffer\b.*\b(congratulations|pleased|excited)|(congratulations|pleased|excited).*\boffer\b/i
const INTERVIEW =
  /\binterview\b|online assessment|coding (challenge|assessment)|hackerrank|codesignal|next steps|phone screen|take-home/i
const CONFIRMATION =
  /thank(s| you) for (applying|your (interest|application))|your application (to|for|has been)|application (received|confirmation|submitted)|we('ve| have) received your application|successfully (applied|submitted)/i

// Text that looks like a job title rather than a company name.
const ROLE_LIKE = /\b(intern(ship)?s?|engineer(ing)?|developer|analyst|co-?op|position|role|scientist|program)\b/i

function classify(subject: string, snippet: string): EmailKind | null {
  if (REJECTION.test(snippet)) return 'rejection'
  if (OFFER.test(`${subject} ${snippet}`)) return 'offer'
  const isConfirmationSubject = CONFIRMATION.test(subject)
  // Confirmation snippets often say "if selected for an interview…", so only
  // look at the snippet for interview words when the subject isn't a confirmation.
  if (INTERVIEW.test(subject) || (!isConfirmationSubject && INTERVIEW.test(snippet))) return 'interview'
  if (isConfirmationSubject) return 'confirmation'
  return null
}

// ---------- Helpers ----------

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function parseFrom(from: string): { name: string | null; address: string; domain: string } {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  const name = m ? m[1].trim() || null : null
  const address = (m ? m[2] : from).trim().toLowerCase()
  const domain = address.split('@')[1] ?? ''
  return { name, address, domain }
}

function domainIn(domain: string, list: string[]): boolean {
  return list.some((d) => domain === d || domain.endsWith(`.${d}`))
}

export function cleanCompany(name: string): string {
  let s = name.replace(/\s*@.*$/, '').trim()
  const suffix =
    /(?:[,\s]+(?:Inc\.?|LLC|Corp\.?|Corporation|Ltd\.?|Hiring Team|Recruiting|Careers|Talent(?: Acquisition)?|HR)|[!.,:])$/i
  let prev
  do {
    prev = s
    s = s.replace(suffix, '').trim()
  } while (s !== prev)
  return s
}

function toKey(company: string): string {
  return company.toLowerCase().replace(/[^a-z0-9]/g, '')
}

// ---------- Company extraction ----------

function extractCompany(
  kind: EmailKind,
  subject: string,
  snippet: string,
  fromName: string | null,
  domain: string,
): { company: string; confidence: Confidence } | null {
  const ok = (s: string | undefined) => s && !ROLE_LIKE.test(s)

  // a0: "Inversion Space: Thank You for Applying!"
  const prefix = subject.match(/^([A-Z][\w&.'\- ]*?)\s*:\s*[Tt]hank/)
  if (prefix && ok(prefix[1])) return { company: prefix[1], confidence: 'high' }

  // a: "Thank you for applying to SpaceX", "Your Application to Anduril"
  const after = subject.match(
    /(?:[Aa]pplying|[Aa]pplication|[Ii]nterest in|[Aa]pply|[Tt]hank you from)\s+(?:to|for|with|in|at)?\s*([A-Z][\w&.'\- ]+?)\s*[!.:]?\s*$/,
  )
  if (after && ok(after[1])) return { company: after[1], confidence: 'high' }

  // a1: "Your application for <role> at Pinterest"
  if (/[Aa]ppl(y|ying|ication)/.test(subject)) {
    const at = subject.match(/\bat\s+([A-Z][\w&.'\- ]+?)\s*[!.]?\s*$/)
    if (at && ok(at[1])) return { company: at[1], confidence: 'high' }
  }

  // b: From display name, confirmations only (status emails come from recruiters)
  if (kind === 'confirmation' && fromName && !ATS_NAME.test(fromName)) {
    return { company: fromName, confidence: 'high' }
  }

  // b2: "Meta Coding Assessment", "Your Meta Online Assessment"
  const assess = `${subject} ${snippet}`.match(/\b([A-Z][\w&'-]+) (?:Coding|Online) Assessment/)
  if (assess) return { company: assess[1], confidence: 'medium' }

  // c: snippet, "applying for a position with Associated Students, CSUF, Inc."
  const snip = snippet.match(
    /(?:position (?:with|at)|applying (?:to|for a position with)|interest in|application (?:to|with|at))\s+([A-Z][\w&.,'\- ]+?)(?:,? Inc\.?|,? LLC|,? Corp\.?|[.!]|$)/,
  )
  if (snip && ok(snip[1])) return { company: snip[1], confidence: 'medium' }

  // d: sender domain, "mail.amazon.jobs" → "Amazon"
  if (domain && !domainIn(domain, ATS_DOMAINS) && !domainIn(domain, PERSONAL_DOMAINS)) {
    const parts = domain.split('.')
    const label = parts.length >= 2 ? parts[parts.length - 2] : parts[0]
    if (label) return { company: label[0].toUpperCase() + label.slice(1), confidence: 'low' }
  }

  return null
}

// ---------- Role extraction ----------

function tidyRole(role: string): string | null {
  const r = role
    .replace(/^(?:JR|REQ|R)?-?\d{4,}\s+/i, '') // leading requisition id: "JR2026958 ..."
    .replace(/\s+\d{5,}$/, '') // trailing requisition id: "... 200664785"
    .trim()
    .slice(0, 80)
  return r || null
}

function extractRole(subject: string, snippet: string): string | null {
  const fromSubject =
    subject.match(/[Aa]pplication for (?:the )?(.+?) at [A-Z]/) ??
    subject.match(/[Aa]pplying (?:to|for) (?:the )?(.+?)\s*[!.]?$/)
  if (fromSubject && ROLE_LIKE.test(fromSubject[1])) return tidyRole(fromSubject[1])

  const patterns = [
    /position of (?:the )?(.+?)\.(?:\s|$)/,
    /\b(?:role|position):\s*(.+?)(?:\.\s|\.$|$)/,
    /interest in the (.+?) position/,
    /[Aa]pplication for (?:the )?(.+?)(?: position| role|!|\.\s|\.$)/,
    /applied (?:to|for) (?:the )?(.+?(?:Intern|Internship)[^.]*?)\./,
    /for the (.+?(?:Intern|Internship|Analyst|Co-op)[^.]*?)(?:\.| position| role)/,
  ]
  for (const p of patterns) {
    const m = snippet.match(p)
    if (m) return tidyRole(m[1])
  }
  return null
}

// ---------- Entry point ----------

export function parseEmail(raw: RawEmail, opts: ParseOptions = {}): ParsedEmail | null {
  const subject = decodeEntities(raw.subject).trim()
  const snippet = decodeEntities(raw.snippet).trim()
  const { name: fromName, address, domain } = parseFrom(decodeEntities(raw.from))

  // Step 1: noise
  if (opts.selfEmail && address === opts.selfEmail.toLowerCase()) return null
  if (domain.endsWith('.edu') || domainIn(domain, NOISE_DOMAINS)) return null
  if (domain.includes('newsletter') || /hack(?!errank)/i.test(domain)) return null
  if (/hack(?!errank)/i.test(subject)) return null
  if (NOISE_WORDS.test(subject) || NOISE_WORDS.test(snippet)) return null

  // Step 2: kind
  const kind = classify(subject, snippet)
  if (!kind) return null

  // Steps 3–4: company and role
  const hit = extractCompany(kind, subject, snippet, fromName, domain)
  const company = hit ? cleanCompany(hit.company) || null : null

  return {
    id: raw.id,
    threadId: raw.threadId,
    kind,
    company,
    companyKey: company ? toKey(company) : null,
    role: extractRole(subject, snippet),
    date: raw.date,
    confidence: hit?.confidence ?? 'low',
    subject,
    snippet,
    from: raw.from,
    gmailUrl: `https://mail.google.com/mail/u/0/#all/${raw.threadId}`,
  }
}
