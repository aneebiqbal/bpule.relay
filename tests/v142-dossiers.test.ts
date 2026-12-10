/**
 * V14.2 recovered-opportunity dossiers — sanitization and coverage.
 *
 * Proves the dry-run artifact two things: it covers all six recovered leads,
 * and it never emits a raw person name. The projection is exercised with
 * synthetic, real-shaped fixtures (real lead UUIDs, initials, generic text) so
 * the test needs no snapshot, database or network.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  buildV142Dossiers,
  maskName,
  renderV142Dossiers,
  V142_DOSSIERS,
  V142_LEAD_IDS,
  type V142DossierRow,
} from '@/lib/opportunities/recovery-dossiers'

const NOW = '2026-12-11T12:00:00.000Z'
const DAY = 24 * 60 * 60 * 1000

// Real lead UUIDs (retained so the dossiers are actionable); people are initials.
const SONICVOX = '8ac22688-e4cc-44e9-b881-8248d83a9532' // K.W.
const AI_COST = 'f8e32136-f5e4-4764-8582-8d0dbe6a7beb' // T.R.
const ONEQ = '28803085-b63a-4a41-9a2f-a58e8ade80b6' // M.M.H.
const SFAX = 'f714ba0e-4214-47c0-928a-8ec998e94de8' // A.F.
const DEVOPS = 'b0e6834c-3f18-45ed-8522-08f88fb38a52' // A.P.
const GROWCOM = '479a5b28-7e1b-4a5d-98e1-b1870d35be80' // L.L.

const RAW_NAMES = ['Test Person', 'Jane Doe', 'Sample Prospect']

// Real owner rep ids, retained so the dossier's owner line matches production.
const REP_0004 = 'aaaaaaaa-0000-0000-0000-000000000004'
const REP_4ABACE = 'ec4f844d-24ca-4fb5-ae4f-4138244abace'
const REP_0003 = 'aaaaaaaa-0000-0000-0000-000000000003'

function lead(id: string, contactName: string, ownerRepId = REP_0004, company = 'Acme') {
  return { id, ownerRepId, status: 'replied', company, contactName }
}

function msg(id: string, leadId: string, direction: 'inbound' | 'outbound', sentText: string, agoDays: number) {
  return {
    id,
    leadId,
    direction,
    sentText,
    sentAt: new Date(new Date(NOW).getTime() - agoDays * DAY).toISOString(),
  }
}

const LEADS = [
  lead(SONICVOX, RAW_NAMES[0], REP_0004, 'SonicVox'),
  lead(AI_COST, RAW_NAMES[1], REP_0004, 'Stealth'),
  lead(ONEQ, RAW_NAMES[2], REP_0003, 'OneQ'),
  lead(SFAX, RAW_NAMES[0], REP_4ABACE, 'Sfax'),
  lead(DEVOPS, RAW_NAMES[1], REP_4ABACE, 'KostWire'),
  lead(GROWCOM, RAW_NAMES[2], REP_0004, 'Growcom'),
]

// Ages and answered/unanswered states mirror the real snapshot at NOW so the
// rendered fixture is byte-identical to the committed document.
const MESSAGES = [
  msg('887aa7af-dc74-4d26-afa2-8b633a976ff8', SONICVOX, 'inbound', 'Do not use LinkedIn email reply. Reply through your personal email.', 7),
  msg('m-sonic-reply', SONICVOX, 'outbound', 'Thanks — details follow.', 6.9),
  msg('4c41ab78-b827-422b-969a-e2b87d20638d', AI_COST, 'inbound', "It's completely solo; my biggest challenge is keeping the AI usage cost down.", 0.85),
  msg('m-cost-reply', AI_COST, 'outbound', 'Where is most of it going?', 0.84),
  msg('02ad302f-fc8a-4bc5-88e8-fb531d5fbbd9', ONEQ, 'inbound', 'Since you are on the build side too, want to swap intros? A founder with a costly process and nothing built yet.', 4),
  msg('m-oneq-reply', ONEQ, 'outbound', 'No clients to refer right now, but keep you in mind.', 3.9),
  msg('m-sfax-ask', SFAX, 'outbound', 'Is most of your current work custom development or integration of existing platforms?', 3.1),
  msg('4cf00aa8-9cfd-4c75-b224-c90431613bd6', SFAX, 'inbound', 'Integration', 2.9),
  msg('5cf6c5bb-799f-47a5-acb4-d301d4089eee', DEVOPS, 'inbound', 'Hi, are you open to new work', 1.01),
  msg('m-devops-reply', DEVOPS, 'outbound', 'Yes, open to new work.', 1),
  msg('794e5e3d-422d-47ec-989e-83c66236c16d', GROWCOM, 'inbound', 'I prefer whatts app; I dont have Linkedin on my phone.', 4),
  msg('m-growcom-reply', GROWCOM, 'outbound', 'Sure, reach me here.', 3.9),
]

function render(): { rows: V142DossierRow[]; output: string } {
  const rows = buildV142Dossiers({ leads: LEADS, messages: MESSAGES, now: NOW })
  return { rows, output: renderV142Dossiers(rows) }
}

describe('V14.2 dossiers — coverage', () => {
  it('defines exactly the six recovered leads', () => {
    expect(V142_LEAD_IDS).toHaveLength(6)
    expect(new Set(V142_LEAD_IDS).size).toBe(6)
    expect(V142_DOSSIERS.map((d) => d.leadId)).toEqual([...V142_LEAD_IDS])
  })

  it('renders all six from a snapshot-shaped input', () => {
    const { rows, output } = render()
    expect(rows).toHaveLength(6)
    for (const id of V142_LEAD_IDS) {
      expect(output).toContain(id)
      expect(rows.find((row) => row.leadId === id)).toBeTruthy()
    }
  })

  it('attaches the canonical recovery signal to each dossier', () => {
    const { rows } = render()
    const expected: Record<string, string> = {
      [SONICVOX]: 'CHANNEL_PREFERENCE',
      [AI_COST]: 'STATED_PROBLEM',
      [ONEQ]: 'REFERRAL_OFFER',
      [SFAX]: 'UNANSWERED_QUESTION',
      [DEVOPS]: 'BUYING_INTEREST',
      [GROWCOM]: 'CHANNEL_PREFERENCE',
    }
    for (const row of rows) {
      expect(row.signal, `${row.initials} signal`).toBe(expected[row.leadId])
      expect(row.evidenceMessageId).toBeTruthy()
      expect(row.ownerRepSuffix).toBeTruthy()
    }
  })

  it('separates relationship types instead of calling everything a deal', () => {
    const { rows } = render()
    const relationships = Object.fromEntries(rows.map((row) => [row.leadId, row.relationship]))
    expect(relationships[SONICVOX]).toBe('talent')
    expect(relationships[DEVOPS]).toBe('talent')
    expect(relationships[ONEQ]).toBe('partnership')
    expect(relationships[GROWCOM]).toBe('partnership')
    expect(relationships[AI_COST]).toBe('opportunity')
    expect(relationships[SFAX]).toBe('opportunity')
  })
})

describe('V14.2 dossiers — sanitization', () => {
  it('masks a full name to initials', () => {
    expect(maskName('Test Person')).toBe('T.P')
    expect(maskName('Alex River Song')).toBe('A.R.S')
    expect(maskName(null)).toBe('—')
  })

  it('never prints a raw contact name, whatever the snapshot holds', () => {
    const { output } = render()
    for (const name of RAW_NAMES) {
      expect(output).not.toContain(name)
    }
    for (const row of buildV142Dossiers({ leads: LEADS, messages: MESSAGES, now: NOW })) {
      expect(output).toContain(row.initials)
    }
  })

  it('is independent of the stored contact name (initials only)', () => {
    const initialsLeads = LEADS.map((row) => ({ ...row, contactName: maskName(row.contactName) }))
    const raw = render().output
    const masked = renderV142Dossiers(buildV142Dossiers({ leads: initialsLeads, messages: MESSAGES, now: NOW }))
    expect(raw).toBe(masked)
  })
})

describe('V14.2 dossiers — committed document', () => {
  const docPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'v142', 'DOSSIERS.md')

  it('covers all six recovered leads', () => {
    const doc = readFileSync(docPath, 'utf8')
    for (const id of V142_LEAD_IDS) expect(doc).toContain(id)
  })

  it('matches the rendered dry-run output', () => {
    const doc = readFileSync(docPath, 'utf8')
    expect(doc.trim()).toBe(render().output.trim())
  })
})

// The real snapshot is an authorized local extract, not a repo fixture. When it
// is present, prove the committed pipeline sanitizes the real names too.
const SNAPSHOT_DIR = '/tmp/v141-snapshot'
const hasSnapshot = existsSync(path.join(SNAPSHOT_DIR, 'leads_with_inbound_identity_company_status.json'))

describe.skipIf(!hasSnapshot)('V14.2 dossiers — real snapshot', () => {
  it('covers all six and leaks no real contact name', async () => {
    const fs = await import('node:fs')
    const leads = JSON.parse(
      fs.readFileSync(path.join(SNAPSHOT_DIR, 'leads_with_inbound_identity_company_status.json'), 'utf8'),
    )
    const inbound = JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, 'inbound_full.json'), 'utf8'))
    const threads = JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, 'threads_for_inbound_leads.json'), 'utf8'))
    const messages = [
      ...threads
        .filter((row: { dir: string }) => row.dir === 'outbound')
        .map((row: { lead_id: string; body: string | null; sent_at: string | null; at: string | null }, index: number) => ({
          id: `thread-out-${index}`,
          leadId: row.lead_id,
          direction: 'outbound' as const,
          sentText: row.body ?? null,
          sentAt: row.sent_at ?? row.at ?? null,
        })),
      ...inbound
        .filter((row: { direction: string }) => row.direction === 'inbound')
        .map((row: { id: string; lead_id: string; sent_text: string | null; sent_at: string | null; created_at: string | null }) => ({
          id: row.id,
          leadId: row.lead_id,
          direction: 'inbound' as const,
          sentText: row.sent_text ?? null,
          sentAt: row.sent_at ?? row.created_at ?? null,
        })),
    ]
    const rows = buildV142Dossiers({
      leads: leads.map((row: { id: string; owner: string; status: string; company: string; contact_name: string | null; archived?: boolean }) => ({
        id: row.id,
        ownerRepId: row.owner ?? null,
        status: row.status,
        company: row.company,
        contactName: row.contact_name ?? null,
        archived: row.archived ?? false,
      })),
      messages,
      now: NOW,
    })
    const output = renderV142Dossiers(rows)
    expect(rows).toHaveLength(6)
    for (const name of leads.map((row: { contact_name: string | null }) => row.contact_name).filter(Boolean)) {
      expect(output).not.toContain(name as string)
    }
  })
})
