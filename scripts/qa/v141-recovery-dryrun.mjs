#!/usr/bin/env node
/**
 * V14.1 opportunity-recovery dry run.
 *
 * Prints the canonical recovery queue from a JSON snapshot — no database, no
 * network, no AI. Used to evidence-check the projection against the authorized
 * production extract before the read-only route is exercised on real data.
 *
 *   node scripts/qa/v141-recovery-dryrun.mjs [snapshotDir] [--now=ISO]
 *
 * Snapshot files (default /tmp/v141-snapshot):
 *   leads_with_inbound_identity_company_status.json
 *   inbound_full.json
 *   threads_for_inbound_leads.json
 *
 * The projection itself is the committed module
 * `src/lib/opportunities/recovery.ts`; this script only maps the snapshot into
 * its input and prints the result. Names are masked to initials in the output.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'
import ts from 'typescript'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Node's native TS import does not resolve the `@/` alias or extensionless
// relative imports. Register the same resolution the app uses, and transpile
// with the installed TypeScript so the committed module runs unmodified.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const base = path.join(ROOT, 'src', specifier.slice(2))
      for (const candidate of [base, `${base}.ts`, path.join(base, 'index.ts')]) {
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true, format: 'module' }
        }
      }
      return nextResolve(specifier, context)
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL) {
      const base = new URL(specifier, context.parentURL).pathname
      for (const candidate of [base, `${base}.ts`, path.join(base, 'index.ts')]) {
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true, format: 'module' }
        }
      }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.ts')) {
      const source = fs.readFileSync(new URL(url), 'utf8')
      const output = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        fileName: url,
      }).outputText
      return { format: 'module', source: output, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

function parseArgs(argv) {
  const args = { snapshotDir: '/tmp/v141-snapshot', now: undefined }
  for (const arg of argv) {
    if (arg.startsWith('--now=')) args.now = arg.slice('--now='.length)
    else if (!arg.startsWith('--')) args.snapshotDir = arg
  }
  return args
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function maskName(name) {
  if (!name || typeof name !== 'string') return '—'
  return name
    .split(/\s+/)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .filter(Boolean)
    .join('.')
}

function shortUuid(id) {
  return id ? `${id.slice(0, 8)}…` : '—'
}

const { buildRecoveryQueue } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/opportunities/recovery.ts')).href
)

const args = parseArgs(process.argv.slice(2))
const dir = args.snapshotDir
const leads = readJson(path.join(dir, 'leads_with_inbound_identity_company_status.json'))
const inbound = readJson(path.join(dir, 'inbound_full.json'))
const threads = readJson(path.join(dir, 'threads_for_inbound_leads.json'))

const messages = [
  // threads supplies the outbound side (used to tell answered from waiting);
  // inbound_full supplies the inbound side with the real message ids used as
  // evidence, so no message is counted twice.
  ...threads
    .filter((row) => row.dir === 'outbound')
    .map((row, index) => ({
      id: `thread-out-${index}`,
      leadId: row.lead_id,
      direction: 'outbound',
      sentText: row.body ?? null,
      sentAt: row.sent_at ?? row.at ?? null,
    })),
  ...inbound
    .filter((row) => row.direction === 'inbound')
    .map((row) => ({
      id: row.id,
      leadId: row.lead_id,
      direction: 'inbound',
      sentText: row.sent_text ?? null,
      sentAt: row.sent_at ?? row.created_at ?? null,
    })),
]

const opportunities = buildRecoveryQueue({
  leads: leads.map((row) => ({
    id: row.id,
    ownerRepId: row.owner ?? null,
    status: row.status,
    company: row.company,
    contactName: row.contact_name ?? null,
    direction: row.direction ?? null,
    archived: row.archived ?? false,
  })),
  messages,
  now: args.now,
})

const actions = opportunities.filter((row) => !row.review)
const reviews = opportunities.filter((row) => row.review)
const byLead = new Map(leads.map((row) => [row.id, row]))

console.log(`Recovery queue — ${opportunities.length} entries (${actions.length} actions, ${reviews.length} reviews)`)
console.log(`now: ${args.now ?? new Date().toISOString()}  snapshot: ${dir}`)
console.log('')

const render = (row, index) => {
  const lead = byLead.get(row.leadId)
  const quote = row.evidence ? `  evidence: ${row.evidence.quote}` : ''
  const channel = row.channel ? `  channel: ${row.channel}` : ''
  const review = row.review ? `  review: ${row.review}` : ''
  return [
    `${String(index + 1).padStart(2, '0')}. ${row.leadId.slice(0, 8)}…  ${maskName(lead?.contact_name)} (${lead?.company ?? '—'})`,
    `    ${row.signal ?? '—'} → ${row.recommendedAction}  urgency=${row.urgency} relevance=${row.currentRelevance} mayBeExpired=${row.mayBeExpired}`,
    `    bd=${row.assignedBd ?? '—'} permission=${row.communicationPermission} at=${row.originalEventAt ?? '—'}${channel}${review}`,
    quote,
  ].join('\n')
}

console.log('— ACTIONS —')
actions.forEach((row, index) => console.log(render(row, index)))
console.log('')
console.log('— REVIEWS (no action) —')
reviews.forEach((row, index) => console.log(render(row, index)))
