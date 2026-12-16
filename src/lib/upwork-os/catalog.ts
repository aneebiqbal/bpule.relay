/**
 * Project Catalog preparation — deterministic and evidence-gated.
 *
 * A catalog project is proposed only when the professional has verified proof
 * for the capability and captured demand supports the positioning. The output
 * is a draft for human editing and approval; Relay never publishes to Upwork
 * and never invents project experience.
 *
 * Pure: no database, no model call.
 */

export interface CatalogProfileInput {
  title: string
  overview: string
  skills: string[]
  industries: string[]
  rate: number | null
  proof: Array<{ capability: string; safeClaim: string; tags: string[]; verified: boolean }>
}

export interface CatalogDemand {
  skill: Array<{ key: string; count: number }>
  role: Array<{ key: string; count: number }>
  industry: Array<{ key: string; count: number }>
}

export interface CatalogPackage {
  name: 'Starter' | 'Standard' | 'Advanced'
  price: number
  deliveryDays: number
  revisions: number
  deliverables: string[]
}

export interface CatalogRecommendation {
  key: string
  title: string
  description: string
  category: string
  skills: string[]
  tags: string[]
  packages: CatalogPackage[]
  clientRequirements: string[]
  faqs: Array<{ question: string; answer: string }>
  evidence: string[]
  coverBrief: string
  missing: string[]
  demand: Array<{ key: string; count: number }>
}

const CATEGORY_BY_ROLE: Record<string, string> = {
  fractional_cto: 'Management & Leadership',
  ai_engineer: 'AI & Machine Learning',
  fullstack_engineer: 'Web Development',
  frontend_engineer: 'Web Development',
  backend_engineer: 'Web Development',
  devops_engineer: 'DevOps & Cloud',
  mobile_engineer: 'Mobile Development',
  data_engineer: 'Data Engineering',
  product_manager: 'Product Management',
  designer: 'Design',
}

const SERVICE_BY_SKILL: Record<string, string> = {
  react: 'React application',
  nextjs: 'Next.js application',
  typescript: 'TypeScript application',
  node: 'Node.js service',
  openai: 'AI agent',
  rag: 'RAG assistant',
  aws: 'cloud migration',
  kubernetes: 'Kubernetes platform',
  terraform: 'infrastructure automation',
  figma: 'product design',
}

const normalize = (value: string) => value.toLowerCase().trim()
const titleCase = (value: string) => value.replace(/\b\w/g, (c) => c.toUpperCase())

function evidenceFor(skill: string, proof: CatalogProfileInput['proof']) {
  const target = normalize(skill)
  return proof.find((item) => {
    if (!item.verified) return false
    const haystack = [item.capability, item.safeClaim, ...item.tags].join(' ').toLowerCase()
    return haystack.includes(target) || target.split(/\s+/).some((word) => word.length >= 4 && haystack.includes(word))
  })
}

function price(rate: number | null, days: number): number {
  const daily = rate != null && rate > 0 ? rate * 6 : 120
  return Math.max(150, Math.round((daily * days) / 50) * 50)
}

/**
 * Propose catalog projects for the capabilities the profile can evidence and
 * the demand the organization has actually captured. Empty when nothing is
 * both evidenced and demanded — a catalog is not a place for unsupported work.
 */
export function recommendCatalogProjects(profile: CatalogProfileInput, demand: CatalogDemand): CatalogRecommendation[] {
  const demandedRoles = demand.role.map((row) => row.key)
  const demandedIndustries = demand.industry.map((row) => row.key)
  const out: CatalogRecommendation[] = []
  const seen = new Set<string>()

  for (const skillRow of demand.skill.slice(0, 8)) {
    const skill = skillRow.key
    const key = normalize(skill)
    if (seen.has(key)) continue
    const evidence = evidenceFor(skill, profile.proof)
    const profileSkill = profile.skills.find((candidate) => normalize(candidate) === key)
    if (!evidence && !profileSkill) continue
    seen.add(key)

    const service = SERVICE_BY_SKILL[key] ?? `${titleCase(skill)} development`
    const industry = demandedIndustries[0] ?? profile.industries[0] ?? 'SaaS'
    const tags = [...new Set([skill, ...(evidence?.tags ?? []).slice(0, 4)])].slice(0, 8)
    const roleKey = demandedRoles[0] ?? 'fullstack_engineer'
    const category = CATEGORY_BY_ROLE[roleKey] ?? 'Web Development'
    const rate = profile.rate

    const packages: CatalogPackage[] = [
      { name: 'Starter', price: price(rate, 3), deliveryDays: 5, revisions: 1, deliverables: [`${service} scope and plan`, 'One approved feature'] },
      { name: 'Standard', price: price(rate, 5), deliveryDays: 10, revisions: 2, deliverables: [`${service} build`, 'Testing and handover', '30 days of support'] },
      { name: 'Advanced', price: price(rate, 8), deliveryDays: 15, revisions: 3, deliverables: [`${service} build`, 'Architecture and delivery ownership', 'Knowledge transfer', '60 days of support'] },
    ]

    const missing: string[] = []
    if (!evidence) missing.push(`Verified proof for ${skill}`)
    if (profile.rate == null) missing.push('An hourly rate so packages can be priced')
    if (profile.overview.trim().length < 40) missing.push('A positioning overview')

    out.push({
      key,
      title: `${service} for ${titleCase(industry)} teams`,
      description: `A focused ${service.toLowerCase()} engagement for ${industry} teams. ${evidence ? `Built from verified work: ${evidence.safeClaim}` : `Positioned from the profile's ${skill} capability.`} The scope is fixed before work begins, with clear deliverables and a defined handover.`,
      category,
      skills: [skill, ...(profile.skills.filter((s) => normalize(s) !== key).slice(0, 4))].slice(0, 6),
      tags,
      packages,
      clientRequirements: ['Access to the relevant repository or platform', 'A clear point of contact for decisions', 'Timely feedback on each deliverable'],
      faqs: [
        { question: 'What do you need to start?', answer: 'A short discovery call and access to the systems named in the deliverables.' },
        { question: 'How is scope controlled?', answer: 'The package deliverables are fixed; changes are agreed in writing before they are built.' },
        { question: 'Do you offer support after delivery?', answer: 'Yes — the Standard and Advanced packages include 30 or 60 days of support.' },
      ],
      evidence: evidence ? [evidence.capability, evidence.safeClaim] : [],
      coverBrief: 'A clean, professional cover image that shows the outcome, not a logo. Use the client’s problem as the headline and one verified metric as proof.',
      missing,
      demand: [skillRow],
    })
  }

  return out.slice(0, 6)
}
