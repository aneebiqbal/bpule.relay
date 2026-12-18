/**
 * Locked owner-approved personas.
 *
 * A persona version is the canonical, human-approved professional positioning
 * for one person. The database migration with the same version applies it to
 * the canonical profile, identities, portfolio, dossier and catalog; this
 * module is the compile-time lock the tests and generation code read, so the
 * approved skills and exclusions cannot drift from what was validated.
 *
 * Pure data. No database, no model call.
 */

export const ANEEB_UPWORK_PERSONA_VERSION = 'ANEEB-UPWORK-V2.0'

export interface LockedPortfolioProject {
  name: string
  contribution: string
  skills: string[]
  technologies: string[]
}

export interface LockedCatalogPackage {
  category: string
  starter: number
  standard: number
  advanced: number
}

export const ANEEB_UPWORK_PERSONA = {
  version: ANEEB_UPWORK_PERSONA_VERSION,
  name: 'Muhammad Aneeb Iqbal',
  role: 'Founder & AI Product Engineer',
  title: 'AI Product Engineer | AI Agents, LLMs, RAG & Full-Stack Development',
  company: 'Breakthrough Pulse',
  location: 'Lahore, Pakistan',
  rate: 25,
  workingStyle: 'Accountable for Outcomes',
  commercialObjective: 'First five successful Upwork contracts, genuine reviews and recurring revenue.',
  primarySkills: [
    'AI agents',
    'Agentic systems',
    'LLM applications',
    'RAG',
    'Local LLMs',
    'Inference optimization',
    'Intelligent automation',
    'AI product engineering',
  ],
  secondarySkills: [
    'Python',
    'TypeScript',
    'Ruby on Rails',
    'React',
    'Next.js',
    'Node.js',
    'NestJS',
    'React Native',
    'PostgreSQL',
    'Redis',
    'AWS',
    'Docker',
    'Ollama',
    'MLX',
  ],
  technologies: [
    'Python',
    'TypeScript',
    'Ruby on Rails',
    'React',
    'Next.js',
    'Node.js',
    'NestJS',
    'React Native',
    'PostgreSQL',
    'Redis',
    'AWS',
    'Docker',
    'Ollama',
    'MLX',
    'LangFlow',
    'OpenAI API',
    'Pinecone',
  ],
  industries: ['AI/ML', 'SaaS', 'Healthcare', 'Fintech', 'E-commerce', 'Logistics'],
  serviceCapabilities: [
    'AI Agents & LLM Applications',
    'RAG & AI Knowledge Systems',
    'Local LLM Deployment',
  ],
  positioning:
    'Hands-on technical founder and AI product engineer for teams that need AI agents, RAG systems and LLM applications shipped, including local deployment and inference optimization.',
  differentiators: [
    'Technical founder who ships, not a sales layer',
    'Local-first and RAG depth for data-sensitive work',
    'Product engineering across the full stack',
  ],
  preferredOpportunityTypes: [
    'AI agent development',
    'RAG and knowledge retrieval',
    'LLM applications',
    'Local LLM deployment',
    'Agentic workflows',
    'Custom AI software products',
    'Inference optimization',
    'AI research systems',
    'AI SaaS development',
    'AI application modernization',
    'Backend architecture',
    'Complex API integrations',
    'Full-stack product development',
  ],
  deprioritized: [
    'Generic website development',
    'WordPress',
    'Basic mobile applications',
    'Simple no-code automation',
    'Unrelated Web3 work',
  ],
  proposalPositioning:
    "Open with the client's problem, connect the most relevant verified work, share one technical observation and invite a conversation. No generic introductions, no em dashes, no emojis, no exaggerated expertise, no guaranteed outcomes.",
  portfolio: [
    {
      name: 'Clipdesk',
      contribution:
        'Local-first AI creator intelligence platform, autonomous research, evidence retrieval, local LLM inference and personalized recommendations.',
      skills: ['ai-agents', 'rag', 'local-llm', 'research', 'nextjs', 'postgresql'],
      technologies: ['AI agents', 'RAG', 'Local LLM', 'Next.js', 'PostgreSQL'],
    },
    {
      name: 'Relay',
      contribution:
        'Agentic business operating system, opportunity discovery, contextual intelligence, lead qualification, CRM and human-in-the-loop automation.',
      skills: ['ai-agents', 'agentic-workflows', 'automation', 'crm', 'nextjs', 'postgresql'],
      technologies: ['AI agents', 'Agentic workflows', 'Automation', 'CRM', 'Next.js', 'PostgreSQL'],
    },
    {
      name: 'Sully.ai',
      contribution: 'AI healthcare platform, clinical workflows, full-stack engineering and AI integrations.',
      skills: ['healthcare-ai', 'clinical-workflows', 'full-stack', 'ai-integrations', 'react', 'nodejs'],
      technologies: ['Healthcare AI', 'Clinical workflows', 'Full-stack', 'AI integrations', 'React', 'Node.js'],
    },
    {
      name: 'TreeWallet',
      contribution:
        'Pre-launch environmental rewards platform, AI image verification, human review and merchant redemption.',
      skills: ['ai-image-verification', 'human-review', 'rewards', 'react-native', 'nodejs'],
      technologies: ['AI image verification', 'Human review', 'Rewards', 'React Native', 'Node.js'],
    },
    {
      name: 'Boolerize',
      contribution: 'AI-assisted Boolean search, Chrome extension, Svelte, TypeScript, WXT and Ruby on Rails APIs.',
      skills: ['boolean-search', 'chrome-extension', 'svelte', 'typescript', 'wxt', 'ruby-on-rails'],
      technologies: ['Boolean search', 'Chrome extension', 'Svelte', 'TypeScript', 'WXT', 'Ruby on Rails'],
    },
    {
      name: 'DeepIDV',
      contribution: 'Enterprise identity verification, KYC, secure APIs and digital onboarding.',
      skills: ['identity-verification', 'kyc', 'secure-apis', 'onboarding', 'react', 'nextjs'],
      technologies: ['Identity verification', 'KYC', 'Secure APIs', 'Onboarding', 'React', 'Next.js'],
    },
    {
      name: 'OLX Mall',
      contribution: 'Enterprise logistics, multi-tenant architecture, shipment workflows and order orchestration.',
      skills: ['logistics', 'multi-tenant', 'shipment-workflows', 'order-orchestration', 'ruby-on-rails', 'postgresql'],
      technologies: ['Logistics', 'Multi-tenant', 'Shipment workflows', 'Order orchestration', 'Ruby on Rails', 'PostgreSQL'],
    },
  ] as LockedPortfolioProject[],
  catalog: [
    { category: 'AI Agents & LLM Applications', starter: 450, standard: 1500, advanced: 4000 },
    { category: 'RAG & AI Knowledge Systems', starter: 350, standard: 1200, advanced: 3000 },
    { category: 'Local LLM Deployment', starter: 250, standard: 750, advanced: 2000 },
  ] as LockedCatalogPackage[],
} as const
