/**
 * Proposal quality intelligence.
 *
 * Distinguishes automated critique from human review. Every issue carries an
 * actionable next step — not "does not cite proof in its own words", but "the
 * client needs technology leadership and this proposal only describes
 * infrastructure experience; add a verified architecture example or acknowledge
 * the gap".
 *
 * Pure: no model call, no database.
 */
import type { UpworkJob } from '@/lib/domain/types'
import type { UpworkJobFacts } from '@/lib/upwork/facts'
import { detectRole, type RoleRequirement } from './matching'

export type QualitySeverity = 'block' | 'warn' | 'info'

export interface ProposalQualityIssue {
  code: string
  message: string
  action: string
  severity: QualitySeverity
}

export interface ProposalQualityReview {
  scores: Record<string, number>
  issues: ProposalQualityIssue[]
  blocking: boolean
  /** One sentence a rep can act on. */
  summary: string
  automated: true
}

export interface ProposalQualityInput {
  text: string
  job: UpworkJob
  facts: UpworkJobFacts
  role: RoleRequirement
  /** Numbers the profile/proof/job actually support. */
  allowedNumbers?: string[]
  /** Terms (skills, companies, products) the profile may name. */
  knownTerms?: string[]
  screeningQuestions?: string[]
  screeningAnswers?: Array<{ question: string; answer: string }>
  /** Role suitability from the org match, when a candidate was chosen. */
  roleSuitability?: number | null
  evidence?: string[]
}

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'your', 'you', 'our', 'are', 'will', 'from', 'have', 'need', 'looking', 'want', 'into', 'about', 'should', 'must', 'able', 'who', 'can', 'all', 'any', 'job', 'project', 'work', 'developer', 'experience', 'team', 'build', 'using', 'based', 'client', 'clients'])

const tokens = (t: string) => t.toLowerCase().split(/[^a-z0-9.#+]+/).map((w) => w.replace(/\.+$/, '')).filter((w) => w.length >= 4 && !STOP.has(w))
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean)

const BANNED = [
  /\bi\s+came\s+across\s+your\b/i,
  /\bi(?:'d| would)\s+love\s+the\s+opportunity\b/i,
  /\bwith\s+\d+\+?\s+years?\s+of\s+experience\b/i,
  /\bi\s+am\s+confident\s+that\b/i,
  /\bas\s+you\s+can\s+see\s+from\s+my\s+profile\b/i,
  /\bgame[-\s]?chang/i,
  /\brevolutioniz/i,
  /\bcutting[-\s]?edge\b/i,
  /\bsynerg/i,
  /\bpassionate\s+about\b/i,
  /\b(?:thrilled|honou?red|excited)\s+to\b/i,
  /\bperfect\s+fit\s+for\s+this\s+(?:job|role|project)\b/i,
  /\blook\s+forward\s+to\s+hearing\s+from\s+you\b/i,
]

const GENERIC_SHAPES = [
  /\bworked\s+extensively\b/i,
  /\bi\s+understand\s+the\s+intricacies\b/i,
  /\bseamless(?:ly)?\b/i,
  /\bone\s+of\s+my\s+recent\s+projects?\b/i,
  /\bi\s+am\s+eager\s+to\b/i,
  /\bi'?m\s+(?:well[-\s]?)?equipped\b/i,
  /\bensures?\b/i,
  /\bscalable\s+(?:apps?|solutions?|platforms?|workflows?)\b/i,
  /\bstreamline\b/i,
  /\bleverage\b/i,
  /\bbest[-\s]?in[-\s]?class\b/i,
  /\bensure\s+success\b/i,
  /\brobust\s+(?:performance|solutions?|applications?)\b/i,
]

const LEADERSHIP_CLAIM = /\b(?:i|we)\b[^.]{0,50}\b(?:led|lead|managed|owned|architected|directed|headed|built\s+the\s+team|set\s+the\s+strategy)\b/i
const OFF_PLATFORM = /\b(?:whatsapp|telegram|signal\s+app|skype\s+me|contact\s+me\s+(?:outside|off)\b|off[-\s]?platform|outside\s+(?:of\s+)?upwork|pay(?:ment)?\s+(?:outside|off)\s+upwork)\b/i

export function reviewProposalQuality(input: ProposalQualityInput): ProposalQualityReview {
  const issues: ProposalQualityIssue[] = []
  const text = input.text ?? ''
  const lower = text.toLowerCase()
  const wc = words(text).length
  const role = input.role

  // Relevance: references to this job's skills/title/distinctive terms.
  const jobTerms = new Set([...(input.job.requiredSkills ?? []).map((s) => s.toLowerCase()), ...tokens(input.job.title ?? ''), ...tokens(input.job.description).filter((t) => t.length >= 6)])
  const letterTokens = new Set(tokens(text))
  const jobRefs = [...jobTerms].filter((t) => letterTokens.has(t) || lower.includes(t))
  const relevance = Math.min(100, jobRefs.length * 18)

  // Grounding / unsupported numbers.
  const allowed = new Set([...(input.allowedNumbers ?? []), ...(`${input.job.description} ${(input.evidence ?? []).join(' ')}`.match(/\d[\d,.]*\s*(?:%|k|x|\+)?/gi) ?? []).map((n) => n.replace(/\s+/g, '').toLowerCase())])
  const invented: string[] = []
  for (const n of text.match(/\d[\d,.]*\s*(?:%|k|x|\+)?/gi) ?? []) {
    const key = n.replace(/\s+/g, '').toLowerCase()
    if (!allowed.has(key) && !/^\d{1,2}$/.test(key)) invented.push(n.trim())
  }
  if (invented.length > 0) {
    issues.push({
      code: 'INVENTED_NUMBER',
      message: `Number(s) ${[...new Set(invented)].slice(0, 3).join(', ')} are not in the job, the profile or the approved proof.`,
      action: 'Delete the number or replace it with a verified metric from the proof block.',
      severity: 'block',
    })
  }

  // Role suitability: the specific defect the mission calls out.
  if (role.leadership > 0) {
    const leadershipClaim = LEADERSHIP_CLAIM.test(text)
    const evidence = (input.evidence ?? []).join(' ').toLowerCase()
    const hasEvidence = /\b(?:led|lead|managed|owned|architected|directed|headed|team|roadmap|architecture)\b/.test(evidence)
    if (leadershipClaim && !hasEvidence) {
      issues.push({
        code: 'UNSUPPORTED_LEADERSHIP',
        message: `The client needs a ${role.label}, but the proposal claims leadership without verified evidence.`,
        action: 'Add a verified example of architecture or delivery ownership, or acknowledge that leadership evidence is missing and let a better-suited profile apply.',
        severity: 'block',
      })
    } else if (!leadershipClaim && (input.roleSuitability ?? 0) < 45) {
      issues.push({
        code: 'ROLE_EVIDENCE_GAP',
        message: `This profile's suitability for a ${role.label} is ${input.roleSuitability ?? 'unknown'}/100. The proposal does not close that gap.`,
        action: 'Choose a profile with stronger role evidence, or state honestly which parts of the role you would partner on.',
        severity: 'warn',
      })
    }
  }

  // Banned / generic language.
  for (const re of BANNED) {
    const m = text.match(re)
    if (m) {
      issues.push({ code: 'BANNED_PHRASE', message: `Banned phrase: "${m[0]}".`, action: 'Rewrite the sentence around a specific detail from the job or proof.', severity: 'block' })
      break
    }
  }
  const genericHits = GENERIC_SHAPES.filter((re) => re.test(text)).length
  if (genericHits >= 2) {
    issues.push({ code: 'GENERIC_LANGUAGE', message: `${genericHits} generic marketing shapes — this reads as template output.`, action: 'Replace at least one generality with the client’s own problem or a named project from the proof.', severity: 'warn' })
  }

  // Natural language / length.
  if (wc < 40) issues.push({ code: 'TOO_SHORT', message: `${wc} words is too thin to be credible.`, action: 'Add one relevant example and a concrete first step.', severity: 'warn' })
  if (wc > 260) issues.push({ code: 'TOO_LONG', message: `${wc} words — a busy client will skim past this.`, action: 'Cut to the strongest proof and one useful next step.', severity: 'warn' })

  // Personalization.
  if (jobRefs.length < 2) {
    issues.push({ code: 'NOT_SPECIFIC', message: 'Fewer than two references to this specific job.', action: 'Name the client’s stack, problem or deliverable in your own words.', severity: 'block' })
  }

  // Screening completeness.
  const asked = (input.screeningQuestions ?? []).map((q) => q.trim().toLowerCase())
  const answered = new Set((input.screeningAnswers ?? []).map((a) => a.question.trim().toLowerCase()))
  const missingAnswers = asked.filter((q) => !answered.has(q))
  if (missingAnswers.length > 0) {
    issues.push({ code: 'MISSING_SCREENING', message: `${missingAnswers.length} screening question(s) unanswered.`, action: 'Answer every question the client asked, grounded in the proof.', severity: 'block' })
  }

  // Platform compliance.
  if (OFF_PLATFORM.test(text)) {
    issues.push({ code: 'OFF_PLATFORM', message: 'The proposal asks to move contact or payment off Upwork.', action: 'Remove it — pre-contract communication must stay on Upwork.', severity: 'block' })
  }

  // Technical depth: role-specific vocabulary.
  const depthTerms = role.evidenceCapabilities.filter((c) => lower.includes(c.toLowerCase()))
  const technicalDepth = Math.min(100, depthTerms.length * 25 + (jobRefs.length > 2 ? 20 : 0))

  // Commercial positioning: rate/availability only when asked.
  const asksRate = /\b(?:rate|budget|price|cost|hours per week|availability|start)\b/i.test(input.job.description)
  const statesCommercial = /\b(?:\$\s?\d|\d+\s*(?:hours?|hrs?)\b|per\s+hour|hourly|full[-\s]?time|part[-\s]?time|available|start)\b/i.test(text)
  const commercial = asksRate ? (statesCommercial ? 90 : 40) : 70
  if (asksRate && !statesCommercial) {
    issues.push({ code: 'COMMERCIAL_GAP', message: 'The client asked about rate or availability and the proposal does not answer it.', action: 'State a real range or availability the profile can meet, or say it depends on scope.', severity: 'warn' })
  }

  const scores: Record<string, number> = {
    relevance,
    grounding: invented.length === 0 ? 90 : 20,
    roleFit: input.roleSuitability ?? 50,
    evidence: Math.min(100, (input.evidence ?? []).length * 25),
    personalization: Math.min(100, jobRefs.length * 20),
    naturalLanguage: genericHits === 0 ? 90 : genericHits === 1 ? 70 : 40,
    technicalDepth,
    commercial,
    screening: asked.length === 0 ? 100 : Math.round(((asked.length - missingAnswers.length) / asked.length) * 100),
    compliance: OFF_PLATFORM.test(text) ? 10 : 100,
  }

  const blocking = issues.some((i) => i.severity === 'block')
  const warnings = issues.filter((i) => i.severity === 'warn')
  const summary = blocking
    ? `Blocked: ${issues.filter((i) => i.severity === 'block').slice(0, 2).map((i) => i.message).join(' ')}`
    : warnings.length > 0
      ? `Needs review: ${warnings.slice(0, 2).map((i) => i.message).join(' ')}`
      : 'Passes the automated quality review. A human should still confirm the facts.'

  return { scores, issues, blocking, summary, automated: true }
}

/** Role requirement for a job, exported for callers that already have facts. */
export function roleForJob(job: UpworkJob, facts: UpworkJobFacts): RoleRequirement {
  return detectRole(job.title, facts.title || job.description)
}
