import { describe, expect, it } from 'vitest'
import {
  classifyPostBlock,
  filterProspectAuthoredText,
  isProspectAuthored,
  isThirdPartyContent,
  splitPostBlocks,
} from '@/lib/prospect/authorship'

/**
 * BUG-63 — only prospect-authored content may become personalization anchors or
 * commercial-intent evidence. Reposts, shared articles, quoted third-party
 * content and blocks of unknown authorship are omitted.
 */
describe('classifyPostBlock (BUG-63)', () => {
  const PROSPECT = 'Dana Reyes'

  it('marks a first-person post as the prospect\'s own', () => {
    expect(classifyPostBlock('We are hiring two platform engineers to rebuild our dispatch pipeline.', PROSPECT)).toBe('ORIGINAL')
  })

  it('marks a "View <other>\'s profile" block as a repost', () => {
    const block = `View Anna Smith's profile\nAnna Smith reposted this\nWe are looking for a React agency, budget approved.`
    expect(classifyPostBlock(block, PROSPECT)).toBe('REPOST')
  })

  it('marks a "View <prospect>\'s profile" block as the prospect\'s own', () => {
    const block = `View Dana Reyes's profile\nDana Reyes\nExcited to share our new routing engine.`
    expect(classifyPostBlock(block, PROSPECT)).toBe('ORIGINAL')
  })

  it('marks a company page share as a repost', () => {
    expect(classifyPostBlock('View company: Acme Corp\nAcme is hiring 20 engineers.', PROSPECT)).toBe('REPOST')
  })

  it('marks a bare quoted passage as quoted third-party content', () => {
    expect(classifyPostBlock('"Anyone else struggling with legacy migrations?"', PROSPECT)).toBe('QUOTED_THIRD_PARTY')
  })

  it('marks a link-only share as a shared article', () => {
    const block = 'Read the full article: https://example.com/why-ai\nPublished in Example Daily'
    expect(classifyPostBlock(block, PROSPECT)).toBe('SHARED_ARTICLE')
  })

  it('keeps the prospect\'s own comment on a share', () => {
    const block = [
      'View company: Acme Corp',
      'Acme is hiring 20 engineers.',
      'Dana Reyes',
      'I worked with Acme last year — happy to connect.',
    ].join('\n')
    expect(classifyPostBlock(block, PROSPECT)).toBe('PROSPECT_COMMENT')
  })

  it('returns UNKNOWN when authorship cannot be established', () => {
    expect(classifyPostBlock('Conference recap: three takeaways on freight logistics.', PROSPECT)).toBe('UNKNOWN')
  })
})

describe('filterProspectAuthoredText (BUG-63)', () => {
  it('drops third-party blocks from the activity region and keeps the profile sections', () => {
    const raw = [
      'Dana Reyes',
      'Head of Engineering at FreightStack',
      'About',
      'We build dispatch software.',
      'Activity',
      `View Anna Smith's profile`,
      'Anna Smith reposted this',
      'We are looking for a React agency, budget approved.',
      '',
      'We are hiring two platform engineers.',
      'Experience',
      'Dana Reyes — FreightStack',
    ].join('\n')

    const filtered = filterProspectAuthoredText(raw, 'Dana Reyes')
    expect(filtered).toContain('We build dispatch software.')
    expect(filtered).toContain('We are hiring two platform engineers.')
    expect(filtered).not.toContain('React agency')
    expect(filtered).not.toContain("Anna Smith's profile")
    expect(filtered).toContain('Experience')
  })

  it('omits unknown-authorship activity blocks from personalized messaging', () => {
    const raw = ['Activity', 'Conference recap: three takeaways.', '', 'I am hiring a platform engineer.'].join('\n')
    const filtered = filterProspectAuthoredText(raw, 'Dana Reyes')
    expect(filtered).not.toContain('Conference recap')
    expect(filtered).toContain('I am hiring a platform engineer.')
  })

  it('leaves text untouched when no prospect name is known', () => {
    const raw = 'Activity\nSome post.\n'
    expect(filterProspectAuthoredText(raw, null)).toBe(raw)
  })
})

describe('authorship guards (BUG-63)', () => {
  it('only ORIGINAL and PROSPECT_COMMENT are personalizable', () => {
    expect(isProspectAuthored('ORIGINAL')).toBe(true)
    expect(isProspectAuthored('PROSPECT_COMMENT')).toBe(true)
    expect(isProspectAuthored('REPOST')).toBe(false)
    expect(isProspectAuthored('UNKNOWN')).toBe(false)
  })

  it('third-party content is excluded from intent evidence', () => {
    expect(isThirdPartyContent('REPOST')).toBe(true)
    expect(isThirdPartyContent('SHARED_ARTICLE')).toBe(true)
    expect(isThirdPartyContent('QUOTED_THIRD_PARTY')).toBe(true)
    expect(isThirdPartyContent('ORIGINAL')).toBe(false)
    expect(isThirdPartyContent('UNKNOWN')).toBe(false)
  })

  it('splits an attribution marker into a new block', () => {
    const blocks = splitPostBlocks([
      'My own post.',
      `View Anna's profile`,
      'Anna reposted this',
      'Her post.',
    ])
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toBe('My own post.')
    expect(blocks[1]).toContain("Anna's profile")
  })
})
