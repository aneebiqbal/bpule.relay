/**
 * Upwork interview preparation — deterministic and grounded.
 *
 * The brief never invents answers. It assembles:
 *   - the client's own screening questions (verbatim),
 *   - one production question per required skill no approved proof covers,
 *   - the standing logistics questions every client asks,
 * each mapped to the approved portfolio item that answers it, or explicitly
 * marked as a gap the rep must prepare without a citable project.
 */
import type { UpworkJob } from '@/lib/domain/types'
import type { UpworkJobFacts } from './facts'
import type { ApprovedPortfolioItem } from './portfolio'

export interface InterviewQuestion {
  question: string
  why: string
  proofId: string | null
  proofClaim: string | null
}

export interface InterviewPrepBrief {
  jobId: string
  title: string
  status: UpworkJob['status']
  questions: InterviewQuestion[]
  approvedProof: Array<{ id: string; title: string; claim: string; url: string | null }>
  gaps: string[]
  logistics: Array<{ label: string; value: string }>
  generatedAt: string
}

const SKILL_QUESTION = (skill: string) => `How have you delivered ${skill} in a production project?`
const STANDING_QUESTIONS: Array<{ question: string; why: string }> = [
  { question: 'When can you start, and how many hours per week can you commit?', why: 'Availability changes the plan and the price.' },
  { question: 'What is your rate for this engagement?', why: 'The client must be able to budget; quote only what the profile supports.' },
  { question: 'Walk me through a project similar to this one.', why: 'The strongest evidence is a real, permitted project.' },
]

function proofFor(skill: string, proof: ApprovedPortfolioItem[]): ApprovedPortfolioItem | null {
  const target = skill.toLowerCase()
  return proof.find((item) => {
    const haystack = [item.title, item.claim, ...item.tags].join(' ').toLowerCase()
    return haystack.includes(target) || target.split(/\s+/).some((word) => word.length >= 4 && haystack.includes(word))
  }) ?? null
}

export function buildInterviewPrep(
  job: Pick<UpworkJob, 'id' | 'title' | 'status' | 'screeningQuestions'>,
  facts: UpworkJobFacts,
  approvedProof: ApprovedPortfolioItem[],
  now: Date = new Date(),
): InterviewPrepBrief {
  const questions: InterviewQuestion[] = []

  for (const question of (job.screeningQuestions ?? []).slice(0, 4)) {
    questions.push({
      question,
      why: 'The client asked this on the posting — answer it exactly.',
      proofId: null,
      proofClaim: null,
    })
  }

  for (const skill of facts.skills.slice(0, 6)) {
    const proof = proofFor(skill, approvedProof)
    questions.push({
      question: SKILL_QUESTION(skill),
      why: proof ? `Required skill with approved proof: ${proof.title}.` : 'No approved proof covers this skill — prepare an honest answer.',
      proofId: proof?.id ?? null,
      proofClaim: proof?.claim ?? null,
    })
  }

  for (const standing of STANDING_QUESTIONS) {
    questions.push({ question: standing.question, why: standing.why, proofId: null, proofClaim: null })
  }

  const covered = new Set<string>()
  for (const item of approvedProof) {
    const haystack = [item.title, item.claim, ...item.tags].join(' ').toLowerCase()
    for (const skill of facts.skills) {
      if (haystack.includes(skill.toLowerCase())) covered.add(skill)
    }
  }
  const gaps = facts.skills.filter((skill) => !covered.has(skill))

  const logistics: Array<{ label: string; value: string }> = []
  if (facts.rate.type === 'hourly') logistics.push({ label: 'Rate', value: `$${facts.rate.hourlyMin ?? '?'}–$${facts.rate.hourlyMax ?? '?'}/hr` })
  else if (facts.rate.type === 'fixed') logistics.push({ label: 'Budget', value: `$${facts.rate.fixedBudget?.toLocaleString() ?? '?'} fixed` })
  else if (facts.rate.type === 'monthly') logistics.push({ label: 'Retainer', value: `$${facts.rate.monthlyBudget?.toLocaleString() ?? '?'}/month` })
  if (facts.proposals.count != null) logistics.push({ label: 'Proposals', value: facts.proposals.evidence ?? String(facts.proposals.count) })
  if (facts.connects != null) logistics.push({ label: 'Connects', value: String(facts.connects) })

  return {
    jobId: job.id,
    title: job.title,
    status: job.status,
    questions,
    approvedProof: approvedProof.map((item) => ({ id: item.id, title: item.title, claim: item.claim, url: item.url })),
    gaps,
    logistics,
    generatedAt: now.toISOString(),
  }
}
