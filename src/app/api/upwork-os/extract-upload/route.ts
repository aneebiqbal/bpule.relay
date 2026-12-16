import { NextResponse } from 'next/server'
import { parseDocument, resolveMimeType, DocumentParseError } from '@/lib/profile-intelligence/parse-document'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_BYTES = 10 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/**
 * POST /api/upwork-os/extract-upload — extract text from an authorized job
 * document or screenshot. The uploaded content is untrusted data: it is only
 * ever parsed for text, never executed or treated as instructions.
 *
 * Images have no OCR in Relay; they are accepted as evidence and returned with
 * `needsTranscription` so a human can paste what the screenshot shows.
 */
export async function POST(request: Request) {
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Expected a file upload.' }, { status: 400 })
  }
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: 'Attach a non-empty file.' }, { status: 400 })
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'File is larger than 10 MB.' }, { status: 400 })
  }

  const mimeType = resolveMimeType(file.type, file.name)
  if (IMAGE_TYPES.has(mimeType)) {
    return NextResponse.json({
      kind: 'image',
      filename: file.name,
      mimeType,
      text: '',
      needsTranscription: true,
      warning: 'Relay has no OCR. Transcribe the screenshot text into the job description field.',
    })
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  try {
    const parsed = await parseDocument(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), mimeType, file.name)
    return NextResponse.json({
      kind: 'document',
      filename: file.name,
      mimeType,
      text: parsed.content,
      pages: parsed.pageCount,
      needsTranscription: parsed.needsOcr,
      warnings: parsed.warnings,
    })
  } catch (error) {
    if (error instanceof DocumentParseError) {
      return NextResponse.json({ error: error.userMessage, needsTranscription: error.ocrRequired }, { status: 422 })
    }
    return NextResponse.json({ error: 'Could not read that file.' }, { status: 422 })
  }
}
