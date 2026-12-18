import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearPromptRegistry,
  definePrompt,
  getPrompt,
  listPrompts,
} from '@/lib/ai/runtime/prompt-registry'

describe('prompt registry', () => {
  beforeEach(() => clearPromptRegistry())

  it('versions a prompt and renders system/user for generate()', () => {
    const prompt = definePrompt({
      id: 'studio.research.plan',
      version: 'v1',
      system: 'You plan research.',
      buildUser: (input: { topic: string }) => `Topic: ${input.topic}`,
    })
    expect(prompt.promptVersion).toBe('studio.research.plan@v1')
    expect(prompt.render({ topic: 'hiring' })).toEqual({
      system: 'You plan research.',
      user: 'Topic: hiring',
      promptVersion: 'studio.research.plan@v1',
    })
  })

  it('supports a system builder and rejects invalid ids/versions', () => {
    const prompt = definePrompt({
      id: 'studio.ideas',
      version: '2026-11-28',
      system: (input: { n: number }) => `Write ${input.n} ideas`,
      buildUser: () => 'go',
    })
    expect(prompt.system({ n: 3 })).toBe('Write 3 ideas')
    expect(() => definePrompt({ id: 'bad id', version: 'v1', system: '', buildUser: () => '' })).toThrow()
    expect(() => definePrompt({ id: 'ok', version: 'v 1', system: '', buildUser: () => '' })).toThrow()
  })

  it('lists and clears registered prompts', () => {
    definePrompt({ id: 'a.b', version: 'v1', system: '', buildUser: () => '' })
    expect(listPrompts()).toEqual([{ id: 'a.b', version: 'v1', promptVersion: 'a.b@v1' }])
    expect(getPrompt('a.b')?.promptVersion).toBe('a.b@v1')
    clearPromptRegistry()
    expect(listPrompts()).toEqual([])
  })
})
