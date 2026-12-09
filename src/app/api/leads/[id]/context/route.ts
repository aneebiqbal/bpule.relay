/**
 * Lead transcript/document context API (Workstream 8).
 *
 * Stores and returns a rep-supplied text excerpt (transcript or document). The
 * excerpt is bounded, attributed and labelled user-provided context — never
 * approved evidence unless the rep explicitly approves it. No media is read or
 * processed here; the rep pastes the text.
 */
import { NextResponse } from 'next/server'
import { createScoutStore } from '@/lib/store'
import {
  boundedTranscriptExcerpt,
  readTranscriptContext,
  TRANSCRIPT_CONTEXT_KEY,
  type StoredTranscriptContext,
  type TranscriptContextKind,
} from '@/lib/relay/transcript-context'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const store = await createScoutStore()
  const lead = await store.getLead(id)
  if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 })
  return NextResponse.json({ context: readTranscriptContext(lead) })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: { kind?: string; excerpt?: string; attribution?: string; approved?: boolean }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 })
  }

  const kind: TranscriptContextKind | null = body.kind === 'transcript' || body.kind === 'document' ? body.kind : null
  if (!kind) {
    return NextResponse.json({ error: 'kind must be "transcript" or "document".' }, { status: 400 })
  }
  const excerpt = boundedTranscriptExcerpt(typeof body.excerpt === 'string' ? body.excerpt : '')
  if (!excerpt) {
    return NextResponse.json({ error: 'excerpt is required.' }, { status: 400 })
  }

  const store = await createScoutStore()
  const lead = await store.getLead(id)
  if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 })

  const stored: StoredTranscriptContext = {
    excerpt,
    kind,
    attribution: typeof body.attribution === 'string' ? body.attribution.trim().slice(0, 200) : '',
    approved: body.approved === true,
    updatedAt: new Date().toISOString(),
  }
  await store.upsertConversationState({
    leadId: id,
    commercialState: { [TRANSCRIPT_CONTEXT_KEY]: stored },
  })
  return NextResponse.json({ context: stored })
}
