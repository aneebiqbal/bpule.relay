/**
 * Professional specialization taxonomy — ONE role authority for suitability.
 *
 * The matcher used to know only engineering, product and design roles, so a
 * digital-growth specialist fell through to "Individual contributor" and scored
 * like a weak engineer. This taxonomy adds the commercial specializations and
 * is consumed by requirement extraction and suitability scoring alike.
 *
 * Pure: no database, no clock, no model call.
 */

export type RoleKey =
  | 'fractional_cto'
  | 'head_of_engineering'
  | 'tech_lead'
  | 'architect'
  | 'engineering_manager'
  | 'product_manager'
  | 'designer'
  | 'data_scientist'
  | 'ml_engineer'
  | 'mobile_engineer'
  | 'devops_sre'
  | 'frontend_engineer'
  | 'backend_engineer'
  | 'fullstack_engineer'
  | 'qa_engineer'
  | 'growth_marketer'
  | 'seo_specialist'
  | 'content_marketer'
  | 'social_media_manager'
  | 'email_marketer'
  | 'brand_manager'
  | 'product_marketing_manager'
  | 'data_analyst'
  | 'business_development'
  | 'other'

export interface RoleRequirement {
  key: RoleKey
  label: string
  /** 0 = individual contributor, 1 = sets direction, 2 = owns the org. */
  leadership: number
  architecture: boolean
  peopleManagement: boolean
  domains: string[]
  /** Capabilities that must be evidenced, not merely named. */
  evidenceCapabilities: string[]
}

export interface RoleSpec extends RoleRequirement {
  re: RegExp
}

export const ROLES: readonly RoleSpec[] = [
  { key: 'fractional_cto', label: 'Fractional CTO', re: /\b(?:fractional|part[- ]time|interim)\s+(?:cto|chief\s+technology\s+officer|vp\s+of\s+engineering|head\s+of\s+engineering)\b|\bcto\b/i, leadership: 2, architecture: true, peopleManagement: true, domains: [], evidenceCapabilities: ['technology strategy', 'architecture ownership', 'team leadership', 'delivery ownership', 'security'] },
  { key: 'head_of_engineering', label: 'Head of Engineering', re: /\bhead\s+of\s+(?:engineering|technology|platform|product\s+engineering)\b|\bvp\s+of\s+engineering\b|\bchief\s+technology\s+officer\b/i, leadership: 2, architecture: true, peopleManagement: true, domains: [], evidenceCapabilities: ['team leadership', 'architecture ownership', 'delivery ownership', 'hiring'] },
  { key: 'engineering_manager', label: 'Engineering Manager', re: /\bengineering\s+manager\b|\bdevelopment\s+manager\b|\bteam\s+manager\b/i, leadership: 2, architecture: false, peopleManagement: true, domains: [], evidenceCapabilities: ['people management', 'delivery ownership', 'hiring'] },
  { key: 'tech_lead', label: 'Tech Lead', re: /\btech\s+lead\b|\btechnical\s+lead\b|\blead\s+(?:engineer|developer)\b|\bstaff\s+engineer\b|\bprincipal\s+engineer\b/i, leadership: 1, architecture: true, peopleManagement: false, domains: [], evidenceCapabilities: ['architecture ownership', 'mentoring', 'delivery ownership'] },
  { key: 'architect', label: 'Software Architect', re: /\b(?:solution|software|enterprise|system|cloud|data)\s+architect\b|\barchitecture\s+lead\b/i, leadership: 1, architecture: true, peopleManagement: false, domains: [], evidenceCapabilities: ['architecture ownership', 'system design', 'technical roadmap'] },
  { key: 'product_manager', label: 'Product Manager', re: /\bproduct\s+manager\b|\bproduct\s+owner\b|\bprogram\s+manager\b/i, leadership: 1, architecture: false, peopleManagement: false, domains: ['product'], evidenceCapabilities: ['product discovery', 'roadmap', 'stakeholder management'] },
  { key: 'designer', label: 'Product Designer', re: /\b(?:product|ui|ux|ui\/ux|visual|brand|graphic)\s+designer\b|\bdesign\s+lead\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['design'], evidenceCapabilities: ['design systems', 'user research', 'prototyping'] },
  { key: 'data_scientist', label: 'Data Scientist', re: /\bdata\s+scientist\b|\bquantitative\s+analyst\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['data'], evidenceCapabilities: ['statistics', 'modeling', 'experiment design'] },
  { key: 'ml_engineer', label: 'ML / AI Engineer', re: /\b(?:machine\s+learning|ml|ai)\s+engineer\b|\bai\s+researcher\b|\bllm\s+engineer\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['ai'], evidenceCapabilities: ['model deployment', 'llm', 'rag', 'pipeline'] },
  { key: 'mobile_engineer', label: 'Mobile Engineer', re: /\bmobile\s+(?:engineer|developer)\bios\s+(?:engineer|developer)\bandroid\s+(?:engineer|developer)\bflutter\s+developer\breact\s+native\s+developer/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['mobile'], evidenceCapabilities: ['ios', 'android', 'react native', 'flutter'] },
  { key: 'devops_sre', label: 'DevOps / SRE', re: /\b(?:devops|sre|site\s+reliability|platform\s+engineer|infrastructure\s+engineer|cloud\s+engineer)\b/i, leadership: 0, architecture: true, peopleManagement: false, domains: ['infrastructure'], evidenceCapabilities: ['ci/cd', 'kubernetes', 'terraform', 'aws', 'azure', 'gcp'] },
  { key: 'frontend_engineer', label: 'Frontend Engineer', re: /\bfront[-\s]?end\s+(?:engineer|developer)\b|\bui\s+engineer\b|\breact\s+developer\b|\bvue\s+developer\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['web'], evidenceCapabilities: ['react', 'typescript', 'css', 'accessibility'] },
  { key: 'backend_engineer', label: 'Backend Engineer', re: /\bback[-\s]?end\s+(?:engineer|developer)\b|\bapi\s+engineer\b|\bnode(?:js)?\s+developer\b|\bpython\s+developer\b/i, leadership: 0, architecture: true, peopleManagement: false, domains: ['backend'], evidenceCapabilities: ['api', 'database', 'node', 'python', 'queues'] },
  { key: 'fullstack_engineer', label: 'Full-Stack Engineer', re: /\bfull[-\s]?stack\s+(?:engineer|developer)\b|\bweb\s+developer\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['web'], evidenceCapabilities: ['react', 'node', 'database', 'api'] },
  { key: 'qa_engineer', label: 'QA / Test Engineer', re: /\b(?:qa|quality\s+assurance|test|automation)\s+(?:engineer|analyst)\b|\bsdet\b/i, leadership: 0, architecture: false, peopleManagement: false, domains: ['qa'], evidenceCapabilities: ['test automation', 'playwright', 'cypress'] },
  {
    key: 'growth_marketer', label: 'Growth Marketing Manager',
    re: /\bgrowth\s+(?:marketing|marketer|hacker|strategy|strategist|manager)\b|\b(?:digital|performance)\s+(?:marketer|marketing\s+(?:manager|specialist|lead))\b|\bcmo\b|\bchief\s+marketing\s+officer\b|\bhead\s+of\s+marketing\b/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['marketing'],
    evidenceCapabilities: ['seo', 'content marketing', 'paid acquisition', 'email marketing', 'analytics', 'conversion optimization'],
  },
  {
    key: 'seo_specialist', label: 'SEO Specialist',
    re: /\bseo\b|\bsearch\s+engine\s+optimization\b|\bgeo\b|\baeo\b|search\s+visibility/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['marketing'],
    evidenceCapabilities: ['technical seo', 'link building', 'search analytics', 'content optimization'],
  },
  {
    key: 'content_marketer', label: 'Content Marketer',
    re: /\bcontent\s+(?:marketer|marketing|writer|strategy|strategist|creator)\b|\bcopywriter\b|\beditorial\b/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['marketing'],
    evidenceCapabilities: ['content strategy', 'editorial', 'seo', 'storytelling'],
  },
  {
    key: 'social_media_manager', label: 'Social Media Manager',
    re: /\bsocial\s+media\b|\bsocial\s+media\s+(?:manager|strategy|specialist|executive)\b/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['marketing'],
    evidenceCapabilities: ['community management', 'content calendar', 'paid social', 'analytics'],
  },
  {
    key: 'email_marketer', label: 'Email Marketing Specialist',
    re: /\be[-\s]?mail\s+(?:marketing|automation|campaigns?|specialist|marketer)\b|\bcrm\s+(?:marketing|automation)\b/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['marketing'],
    evidenceCapabilities: ['email automation', 'segmentation', 'deliverability', 'a/b testing'],
  },
  {
    key: 'brand_manager', label: 'Brand Manager',
    re: /\bbrand\s+(?:manager|strategy|strategist|designer|marketing)\b/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['marketing'],
    evidenceCapabilities: ['brand strategy', 'positioning', 'campaigns', 'identity'],
  },
  {
    key: 'product_marketing_manager', label: 'Product Marketing Manager',
    re: /\bproduct\s+marketing\b|\bpmm\b|demand\s+generation/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['marketing', 'product'],
    evidenceCapabilities: ['positioning', 'messaging', 'go-to-market', 'competitive intelligence'],
  },
  {
    key: 'data_analyst', label: 'Data / Marketing Analyst',
    re: /\bdata\s+analyst\b|\bbusiness\s+analyst\b|business\s+intelligence|\bpower\s*bi\b|\btableau\b|marketing\s+analytics|product\s+analytics/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['data', 'marketing'],
    evidenceCapabilities: ['sql', 'dashboards', 'ga4', 'reporting', 'analysis'],
  },
  {
    key: 'business_development', label: 'Business Development',
    re: /\bbusiness\s+development\b|\baccount\s+executive\b|\bsales\s+(?:manager|representative|executive|development)\b/i,
    leadership: 0, architecture: false, peopleManagement: false, domains: ['sales'],
    evidenceCapabilities: ['pipeline', 'prospecting', 'negotiation', 'crm'],
  },
]

export function detectRole(title: string | null | undefined, description?: string | null): RoleRequirement {
  const text = `${title ?? ''}\n${description ?? ''}`
  for (const role of ROLES) if (role.re.test(text)) {
    return { key: role.key, label: role.label, leadership: role.leadership, architecture: role.architecture, peopleManagement: role.peopleManagement, domains: [...role.domains], evidenceCapabilities: [...role.evidenceCapabilities] }
  }
  return { key: 'other', label: 'Individual contributor', leadership: 0, architecture: false, peopleManagement: false, domains: [], evidenceCapabilities: [] }
}
