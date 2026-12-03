import { describe, it, expect } from 'vitest'
import { parseEmail, cleanCompany, decodeEntities } from './parse'
import type { RawEmail } from './parse'

// Real emails from the inbox (Dec 2026). When a new email is mis-parsed,
// copy its From / Subject / snippet here as a new fixture, then fix parse.ts.
function email(from: string, subject: string, snippet = ''): RawEmail {
  return { id: 'msg1', threadId: 'thr1', from, subject, snippet, date: '2026-12-01T00:00:00.000Z' }
}

describe('parseEmail: confirmations', () => {
  const cases: Array<[string, RawEmail, string, 'high' | 'medium' | 'low', string | null]> = [
    ['SpaceX', email('no-reply-recruiting@spacex.com', 'Thank you for applying to SpaceX'), 'SpaceX', 'high', null],
    ['Anduril', email('no-reply@anduril.com', 'Your Application to Anduril'), 'Anduril', 'high', null],
    ['Amazon', email('noreply@mail.amazon.jobs', 'Thank you for Applying to Amazon!'), 'Amazon', 'high', null],
    ['Google', email('noreply@google.com', 'Thanks for applying to Google'), 'Google', 'high', null],
    [
      'Western Digital via SmartRecruiters',
      email(
        'Western Digital <notification@smartrecruiters.com>',
        'Thank you for applying to Western Digital',
        'Dear Evan Barreau, Thank you for your interest and submitting your application for the position of Summer 2027 Intern - Software Engineering. Our team will review your application, and we will reach',
      ),
      'Western Digital',
      'high',
      'Summer 2027 Intern - Software Engineering',
    ],
    [
      'Dayforce, company only in snippet',
      email(
        'notify@dayforce.com',
        'Thank you for applying',
        'Thank you for applying for a position with Associated Students, CSUF, Inc. Your application will be reviewed based on the job requirements for the position you have applied for, and you will be',
      ),
      'Associated Students, CSUF',
      'medium',
      null,
    ],
    [
      'Tesla, leading first name',
      email(
        'Tesla <noreply@tesla.com>',
        'Evan Thank you for your interest in Tesla',
        'Hello Evan, Thank you for your interest in the Professional Engineering Trainee, PEAK Program (Fall 2026) position at Tesla. We were fortunate to have received a high volume of applications, resulting',
      ),
      'Tesla',
      'high',
      'Professional Engineering Trainee, PEAK Program (Fall 2026)',
    ],
    [
      'NVIDIA via Workday',
      email(
        'NVIDIA HR <nvidia@myworkday.com>',
        'Thank you for your interest in NVIDIA',
        'Dear Evan Barreau - We want to confirm that your application for the JR2026958 NVIDIA 2027 Ignite Internships: Software Engineering role has been received. We are always looking for amazing people to',
      ),
      'NVIDIA',
      'high',
      'NVIDIA 2027 Ignite Internships: Software Engineering',
    ],
    [
      'Pinterest, "for <role> at <company>"',
      email(
        'no-reply@us.greenhouse-mail.io',
        'Your application for Software Engineer Intern 2027 (USA) at Pinterest',
        'Hi Evan, Thank you for your interest in joining the Pinterest team! We appreciate the time you took to apply for a role with us and are excited to learn about your skills and experience. We are',
      ),
      'Pinterest',
      'high',
      'Software Engineer Intern 2027 (USA)',
    ],
    [
      'Inversion, "<company>: Thank You"',
      email(
        'no-reply@us.greenhouse-mail.io',
        'Inversion Space: Thank You for Applying!',
        'Evan, Thank you for your interest in working with us at Inversion. We&#39;re always looking for top talent so we&#39;re thrilled to receive your application! What happens next? We review all submitted',
      ),
      'Inversion Space',
      'high',
      null,
    ],
    [
      'Lever, role in subject, company in From name',
      email(
        'Match Group <no-reply@hire.lever.co>',
        'Thanks for applying to iOS Engineer Intern',
        'Hi Evan, We&#39;re excited to have your application for iOS Engineer Intern! You can manage your candidate data at any time using the following link: Consent link. Thank you, The Match Group Recruiting',
      ),
      'Match Group',
      'high',
      'iOS Engineer Intern',
    ],
    [
      'Garmin via iCIMS',
      email(
        'Garmin International, Inc. @ icims <garmin+autoreply@talent.icims.com>',
        'Thank you for applying at Garmin',
        'Dear Evan, Thank you for submitting your application for Software Engineer Intern position at Garmin International, Inc.. Your application will be reviewed and if there is interest in moving forward',
      ),
      'Garmin',
      'high',
      'Software Engineer Intern',
    ],
    [
      'Apple, trailing period',
      email(
        'Apple Worldwide Recruiting <appleworldwiderecruiting@email.apple.com>',
        'Thanks for your interest in Apple.',
        'Hi Evan, We just received your resume for the following role: Software Undergrad Engineering Internships 200664785. Thanks for thinking of us. Here&#39;s what happens next: If you&#39;re a potential',
      ),
      'Apple',
      'high',
      'Software Undergrad Engineering Internships',
    ],
    [
      'Varda via Greenhouse',
      email(
        'no-reply@us.greenhouse-mail.io',
        'Thank you for applying to Varda Space Industries',
        'Evan, Thanks for applying to Varda Space Industries. Your application has been received and we will review it right away. If your application seems like a good fit for the position we will contact you',
      ),
      'Varda Space Industries',
      'high',
      null,
    ],
  ]

  it.each(cases)('%s', (_name, raw, company, confidence, role) => {
    const result = parseEmail(raw)
    expect(result).not.toBeNull()
    expect(result!.kind).toBe('confirmation')
    expect(result!.company).toBe(company)
    expect(result!.confidence).toBe(confidence)
    expect(result!.role).toBe(role)
  })
})

describe('parseEmail: status updates', () => {
  it('Meta next steps → interview, company from sender domain', () => {
    const r = parseEmail(
      email(
        'hbarzily@meta.com',
        'Meta Next Steps: Online Assessments',
        'Hi Evan, I am excited to move you forward to the screen stage of the hiring process, which will consist of two online assessments (no live interview). Please make sure to read this email in its',
      ),
    )
    expect(r?.kind).toBe('interview')
    expect(r?.company).toBe('Meta')
    expect(r?.confidence).toBe('low')
  })

  it('CodeSignal assessment → interview, company from subject', () => {
    const r = parseEmail(
      email(
        'CodeSignal <no-reply@codesignal.com>',
        'Assessment completed: Meta Coding Assessment',
        'Assessment completed: Meta Coding Assessment Hi Evan, You have completed the Meta Coding Assessment on November 7th, 10:34 pm PST. Your score and assessment report will be shared with Meta soon. Want',
      ),
    )
    expect(r?.kind).toBe('interview')
    expect(r?.company).toBe('Meta')
  })

  it('rejection beats confirmation wording', () => {
    const r = parseEmail(
      email(
        'careers@acme.com',
        'Update on your application to Acme',
        'Hi Evan, after careful review we have decided to move forward with other candidates for this role.',
      ),
    )
    expect(r?.kind).toBe('rejection')
    expect(r?.company).toBe('Acme')
    expect(r?.confidence).toBe('high')
  })

  it('offer', () => {
    const r = parseEmail(
      email('recruiting@acme.com', 'Your offer from Acme', 'Congratulations! We are pleased to extend you an offer for the Software Engineering Intern role.'),
    )
    expect(r?.kind).toBe('offer')
  })

  it('confirmation that mentions an interview stays a confirmation', () => {
    const r = parseEmail(
      email('jobs@acme.com', 'Thank you for applying to Acme', 'If you are selected for an interview, a recruiter will reach out.'),
    )
    expect(r?.kind).toBe('confirmation')
  })

  it('recognized kind with no company → company null', () => {
    const r = parseEmail(email('notify@dayforce.com', 'Thank you for applying', 'We will review your materials.'))
    expect(r?.kind).toBe('confirmation')
    expect(r?.company).toBeNull()
    expect(r?.companyKey).toBeNull()
  })
})

describe('parseEmail: noise', () => {
  const noise: Array<[string, RawEmail]> = [
    ['hackathon (Freetail)', email('hello@freetailhackers.com', 'We received your application')],
    ['hackathon (HackPrinceton)', email('noreply@hackprinceton.com', 'HackPrinceton Application Submitted')],
    ['hackathon (Cal Hacks)', email('edward@hackberkeley.org', "We've Received Your Cal Hacks 13.0 Application!")],
    ['reddit', email('noreply@redditmail.com', 'Finally got an Internship')],
    ['college admissions', email('admissions@whittier.educomms.com', 'Your Fall 2026 application checklist and next steps')],
    ['.edu', email('someone@fullerton.edu', 'Your application has been received')],
    ['job newsletter', email('noreply@unstop.news', 'Intern at Adobe | ₹1.1 Lakh/Month Stipend')],
    ['interview-prep course', email('support@educative.io', 'New: FDE interview prep for Google, OpenAI, and Palantir')],
    ['newsletter mentioning interview', email('dan@tldrnewsletter.com', 'Mistral Large 4 OSS , agent swarm behavior , Sam Altman interview f')],
    ['ATS security code', email('no-reply@us.greenhouse-mail.io', 'Security code for your application to Varda Space Industries')],
    ['app upgrade', email('SmartyMe <info@smartymeapp.com>', 'Your application has been upgraded')],
    ['dayforce time off', email('notify@dayforce.com', 'Time off request for Tuesday, October 6, 2026 has been approved')],
    ['GitHub OAuth app', email('noreply@github.com', '[GitHub] A third-party OAuth application has been added to your account')],
    ['Amazon reminder', email('noreply@mail.amazon.jobs', 'Keep track of your application')],
  ]

  it.each(noise)('%s → null', (_name, raw) => {
    expect(parseEmail(raw)).toBeNull()
  })

  it('own address → null', () => {
    const raw = email('Evan <evanoctav3@gmail.com>', 'Thank you for applying to Acme')
    expect(parseEmail(raw, { selfEmail: 'evanoctav3@gmail.com' })).toBeNull()
  })
})

describe('parseEmail: output fields', () => {
  it('builds companyKey and gmailUrl, decodes entities', () => {
    const r = parseEmail(email('noreply@acme.com', 'Thank you for applying to Acme &amp; Co.', 'We&#39;ve got it'))
    expect(r?.company).toBe('Acme & Co')
    expect(r?.companyKey).toBe('acmeco')
    expect(r?.snippet).toBe("We've got it")
    expect(r?.gmailUrl).toBe('https://mail.google.com/mail/u/0/#all/thr1')
  })
})

describe('cleanCompany', () => {
  it.each([
    ['Garmin International, Inc.', 'Garmin International'],
    ['Acme Corp', 'Acme'],
    ['Apple Worldwide Recruiting', 'Apple Worldwide'],
    ['Stripe Hiring Team', 'Stripe'],
    ['Amazon!', 'Amazon'],
    ['Garmin International, Inc. @ icims', 'Garmin International'],
  ])('%s → %s', (input, out) => {
    expect(cleanCompany(input)).toBe(out)
  })
})

describe('decodeEntities', () => {
  it('decodes common entities', () => {
    expect(decodeEntities('We&#39;re &quot;happy&quot; &amp; &lt;ok&gt;')).toBe('We\'re "happy" & <ok>')
  })
})
