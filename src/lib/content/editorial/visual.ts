/**
 * Visual prompt review — pure, browser-safe.
 *
 * The Studio post package carries an image prompt next to the caption. A broken
 * prompt silently produces a bad image, so the editorial review checks it with
 * the same explicit criteria as the caption.
 */
import { findIncompleteSentences } from '../intelligence/v2/post-quality'

export const VISUAL_PROMPT_LABELS = [
  'EMPTY_VISUAL_PROMPT',
  'VISUAL_PROMPT_TOO_SHORT',
  'VISUAL_PROMPT_TOO_GENERIC',
  'VISUAL_PROMPT_TEMPLATE',
  'VISUAL_PROMPT_TRUNCATED',
  'VISUAL_PROMPT_UNBALANCED',
] as const

export type VisualPromptLabel = (typeof VISUAL_PROMPT_LABELS)[number]

export interface VisualPromptIssue {
  label: VisualPromptLabel
  message: string
}

const TEMPLATE_MARKER =
  /\{\{[^}]+\}\}|\[[^\]]*(?:insert|your|here|name|concept|topic)[^\]]*\]|<[^>]*(?:insert|your|here)[^>]*>|\bTODO\b|\bLorem ipsum\b/i

const GENERIC_ONLY = /^\s*(?:an?\s+)?(?:image|picture|visual|graphic|illustration|photo(?:graph)?|diagram|sketch)\s*(?:of\s*)?[.!]?\s*$/i

export function checkVisualPrompt(prompt: string | null | undefined): VisualPromptIssue[] {
  const issues: VisualPromptIssue[] = []
  const text = (prompt ?? '').trim()

  if (!text) {
    issues.push({ label: 'EMPTY_VISUAL_PROMPT', message: 'Visual prompt is empty.' })
    return issues
  }
  if (text.length < 30) {
    issues.push({
      label: 'VISUAL_PROMPT_TOO_SHORT',
      message: 'Visual prompt is too short to produce a specific image.',
    })
  }
  if (GENERIC_ONLY.test(text)) {
    issues.push({
      label: 'VISUAL_PROMPT_TOO_GENERIC',
      message: 'Visual prompt names a medium but no subject.',
    })
  }
  if (TEMPLATE_MARKER.test(text)) {
    issues.push({
      label: 'VISUAL_PROMPT_TEMPLATE',
      message: 'Visual prompt still contains a placeholder.',
    })
  }

  const incomplete = findIncompleteSentences(text)
  if (incomplete.length > 0) {
    issues.push({
      label: 'VISUAL_PROMPT_TRUNCATED',
      message: `Visual prompt stops mid-thought: "${incomplete[0]}".`,
    })
  }

  const quotes = (text.match(/"/g) || []).length
  const opens = (text.match(/\(/g) || []).length
  const closes = (text.match(/\)/g) || []).length
  if (quotes % 2 !== 0 || opens !== closes) {
    issues.push({
      label: 'VISUAL_PROMPT_UNBALANCED',
      message: 'Visual prompt has unbalanced quotes or parentheses.',
    })
  }

  return issues
}

export function isVisualPromptUsable(prompt: string | null | undefined): boolean {
  return checkVisualPrompt(prompt).length === 0
}
