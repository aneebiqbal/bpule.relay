#!/usr/bin/env node
/**
 * V14.2 recovered-opportunity dossier dry run.
 *
 * Renders the six internal dossiers from a JSON snapshot — no database, no
 * network, no AI. The curated dossiers live in
 * `src/lib/opportunities/recovery-dossiers.ts`; this script maps the snapshot
 * into the canonical recovery projection and attaches the signal/evidence, so
 * the printed dossier can never drift from what the BD sees in Today.
 *
 *   node scripts/qa/v142-dossier-dryrun.mjs [snapshotDir] [--now=ISO] [--check]
 *
 * Snapshot files (default /tmp/v141-snapshot):
 *   leads_with_inbound_identity_company_status.json
 *   inbound_full.json
 *   threads_for_inbound_leads.json
 *
 * `--check` exits 1 unless all six recovered leads are covered. People are
 * initials in the output; no raw names or message bodies are printed.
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
  const args = { snapshotDir: '/tmp/v141-snapshot', now: undefined, check: false }
  for (const arg of argv) {
    if (arg.startsWith('--now=')) args.now = arg.slice('--now='.length)
    else if (arg === '--check') args.check = true
    else if (!arg.startsWith('--')) args.snapshotDir = arg
  }
  return args
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

const { buildV142Dossiers, renderV142Dossiers, V142_LEAD_IDS } = await import(
  pathToFileURL(path.join(ROOT, 'src/lib/opportunities/recovery-dossiers.ts')).href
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

const rows = buildV142Dossiers({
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

process.stdout.write(renderV142Dossiers(rows))

if (args.check) {
  const covered = new Set(rows.map((row) => row.leadId))
  const missing = V142_LEAD_IDS.filter((id) => !covered.has(id))
  if (missing.length > 0) {
    process.stderr.write(`\nDOSSIER CHECK FAILED: ${missing.length} recovered lead(s) not covered:\n`)
    for (const id of missing) process.stderr.write(`  ${id}\n`)
    process.exit(1)
  }
  process.stderr.write(`\nDossier check passed: ${rows.length}/${V142_LEAD_IDS.length} recovered leads covered.\n`)
}
