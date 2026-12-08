/**
 * BD onboarding curriculum — the eight-day program.
 *
 * Approved, versioned content lives here (the same pattern as
 * `sales/company-knowledge.ts`): a change is a reviewable diff, never a silent
 * AI rewrite. Every exercise is grounded in a real Relay workflow and uses
 * synthetic or approved examples only. Progress is stored per rep; the
 * curriculum is editable and versioned in the database (`curriculum-service.ts`)
 * with this static program as its published v1 seed.
 */

export type TrainingExerciseKind = 'reading' | 'practice' | 'scenario' | 'quiz' | 'assessment'

export interface TrainingExercise {
  id: string
  kind: TrainingExerciseKind
  prompt: string
  /** What a strong answer contains. Used for self-check and manager review. */
  expectedPoints: string[]
}

export interface TrainingDay {
  id: string
  day: number
  title: string
  summary: string
  skills: string[]
  durationMinutes: number
  exercises: TrainingExercise[]
}

export const TRAINING_CURRICULUM_VERSION = 'bd-onboarding-v1-2026-12-09'

/** Program key used by the editable, versioned curriculum tables. */
export const TRAINING_CURRICULUM_KEY = 'bd-onboarding'

const ex = (
  id: string,
  kind: TrainingExerciseKind,
  prompt: string,
  expectedPoints: string[],
): TrainingExercise => ({ id, kind, prompt, expectedPoints })

export const TRAINING_CURRICULUM: readonly TrainingDay[] = [
  {
    id: 'day-1',
    day: 1,
    title: 'Company, services and Relay',
    summary: 'Who Breakthrough Pulse is, what we actually build, and how Relay runs the week.',
    skills: ['positioning', 'product knowledge'],
    durationMinutes: 45,
    exercises: [
      ex('d1-e1', 'reading', 'Read the approved company capabilities. Write, in your own words, the one sentence you would use to describe us to a founder — no revenue or customer-count claims.', ['Names custom software, product operations tooling and creator tooling', 'No invented metrics or named-client claims']),
      ex('d1-e2', 'quiz', 'A lead says they need a mobile app and an internal dashboard. Which approved capabilities are relevant, and which product would you mention first?', ['Custom software development', 'Relay only if the internal-operations angle is raised', 'Clipdesk only for a creator/content need']),
      ex('d1-e3', 'practice', 'Open Relay and find your assigned profile, today’s targets and the next action. Screenshot or note where each lives.', ['Profile and channel', 'Target lanes', 'Next action'],
      ),
    ],
  },
  {
    id: 'day-2',
    day: 2,
    title: 'Ideal customers and prospect research',
    summary: 'Who buys, what signals demand, and how to research a company without inventing facts.',
    skills: ['buyer intent', 'research'],
    durationMinutes: 60,
    exercises: [
      ex('d2-e1', 'reading', 'Review the buyer-intent signals Relay scores. List the difference between an explicit buyer, a strategic prospect and an indirect hiring signal.', ['Explicit buyer states a need', 'Strategic prospect is a fit but silent', 'Hiring signal is not a software budget']),
      ex('d2-e2', 'scenario', 'You have a prospect: a seed-stage fintech hiring two React developers and posting about a new checkout product. What is evidence, what is hypothesis, and what would you never claim?', ['Evidence: public post and job ad', 'Hypothesis: checkout rebuild', 'Never claim a budget or a signed intent']),
      ex('d2-e3', 'practice', 'Run one saved discovery search and write the provenance note for the best candidate: source, freshness, and why we are relevant.', ['Source link', 'Discovered date', 'Relevance reason']),
    ],
  },
  {
    id: 'day-3',
    day: 3,
    title: 'LinkedIn profile and outreach',
    summary: 'Set up a credible profile and send a personalised connection request.',
    skills: ['profile', 'connection requests'],
    durationMinutes: 50,
    exercises: [
      ex('d3-e1', 'reading', 'What makes a connection request credible? List the three things it must never do.', ['Relevant to the recipient', 'Short and specific', 'No pitch, no fake personalisation']),
      ex('d3-e2', 'practice', 'Write a connection request to a Head of Engineering at a target company. Have it reviewed against the banned-phrase list.', ['Under the length limit', 'One specific reason', 'No banned phrases']),
      ex('d3-e3', 'scenario', 'The prospect accepts but does not reply. What do you do next, and when?', ['Wait the follow-up window', 'Send one value-led follow-up', 'Log the outcome']),
    ],
  },
  {
    id: 'day-4',
    day: 4,
    title: 'Conversations, objections and follow-ups',
    summary: 'Read intent, handle the three common objections, and time the next touch.',
    skills: ['intent', 'objections', 'follow-up timing'],
    durationMinutes: 60,
    exercises: [
      ex('d4-e1', 'reading', 'Summarise the difference between a reply that is interested, not-now and not-interested-in-service.', ['Interested asks or agrees', 'Not-now gives a timing reason', 'Not-interested closes the service angle only']),
      ex('d4-e2', 'scenario', 'A prospect says “we already have a dev shop”. Write the reply. What permission and relationship angle do you protect?', ['No confrontation', 'Acknowledge the incumbent', 'Offer a no-pressure technical second opinion']),
      ex('d4-e3', 'practice', 'In Relay, record a real or synthetic reply, then read the recommended next action and its reason.', ['Reply stored', 'Next action matches the intent', 'Reason is evidence-based']),
    ],
  },
  {
    id: 'day-5',
    day: 5,
    title: 'Upwork qualification and proposals',
    summary: 'Score a job, match the right developer, and prepare a human-reviewed proposal.',
    skills: ['upwork scoring', 'profile match', 'proposals'],
    durationMinutes: 60,
    exercises: [
      ex('d5-e1', 'reading', 'Explain why the job score and the profile match are separate numbers.', ['Job score is the opportunity', 'Profile match is the sender fit', 'Neither changes the other']),
      ex('d5-e2', 'practice', 'Open an Upwork job, run the profile match, and choose the best developer with one reason from the ranking.', ['Best profile named', 'Reason is a ranking reason', 'Connects cost noted']),
      ex('d5-e3', 'scenario', 'A job has a strong budget but 40 proposals and a vague scope. Pursue, review or skip — and why?', ['Competition and clarity risk', 'Decision with reasoning', 'No invented client facts']),
    ],
  },
  {
    id: 'day-6',
    day: 6,
    title: 'Meetings, negotiation and closing',
    summary: 'Prepare for a discovery call, handle budget questions, and agree the next step.',
    skills: ['discovery calls', 'negotiation'],
    durationMinutes: 55,
    exercises: [
      ex('d6-e1', 'reading', 'List the four discovery questions that reveal budget, timeline, decision process and technical constraint.', ['Open, non-leading', 'Budget range', 'Timeline', 'Who decides']),
      ex('d6-e2', 'scenario', 'The client asks for a fixed price before scope is clear. Write your response.', ['No invented number', 'Ask for the decision criteria', 'Propose a scoped next step']),
      ex('d6-e3', 'practice', 'Write a meeting summary that separates what the client said from what you inferred.', ['Client statements verbatim', 'Inferences labelled', 'One next action with an owner']),
    ],
  },
  {
    id: 'day-7',
    day: 7,
    title: 'Pipeline ownership and daily execution',
    summary: 'Run Today, trust the queue, and keep the pipeline honest.',
    skills: ['pipeline hygiene', 'daily execution'],
    durationMinutes: 45,
    exercises: [
      ex('d7-e1', 'reading', 'What does Relay prioritise first, and why?', ['Replies first', 'Then due follow-ups', 'Then fresh research']),
      ex('d7-e2', 'practice', 'Complete three real actions from Today and record the outcome of each.', ['Action completed', 'Outcome recorded', 'Next action updated']),
      ex('d7-e3', 'quiz', 'A lead is suppressed. What must every surface do?', ['Never build outreach', 'Keep it readable', 'Respect opt-out']),
    ],
  },
  {
    id: 'day-8',
    day: 8,
    title: 'Practical assessment',
    summary: 'A scored, manager-reviewed assessment across the whole workflow.',
    skills: ['assessment'],
    durationMinutes: 90,
    exercises: [
      ex('d8-e1', 'assessment', 'End-to-end: take a synthetic brief from discovery to a qualified opportunity with a next action.', ['Evidence preserved', 'Score explained', 'Next action realistic']),
      ex('d8-e2', 'assessment', 'Write a personalised first message and a follow-up for the same opportunity.', ['Personalised with evidence', 'Human and specific', 'Follow-up timed']),
      ex('d8-e3', 'assessment', 'Manager review: present your pipeline, your weakest stage and your plan for week one.', ['Honest pipeline', 'Weakness named', 'Week-one plan']),
    ],
  },
]

export function trainingDay(day: number): TrainingDay | null {
  return TRAINING_CURRICULUM.find((entry) => entry.day === day) ?? null
}

export function trainingExercise(exerciseId: string): TrainingExercise | null {
  for (const day of TRAINING_CURRICULUM) {
    const found = day.exercises.find((item) => item.id === exerciseId)
    if (found) return found
  }
  return null
}

export const TRAINING_EXERCISE_COUNT = TRAINING_CURRICULUM.reduce((n, day) => n + day.exercises.length, 0)
