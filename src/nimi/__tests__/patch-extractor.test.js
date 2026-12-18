import { describe, expect, it } from 'vitest'
import {
  buildExplainPatchMessages,
  buildGeneratePatchMessages,
  buildRemixPatchMessages,
  extractHydraPatchCode,
  validateHydraPatchCode,
} from '../patch-extractor.js'

describe('extractHydraPatchCode', () => {
  it('strips ```js and ```javascript markdown fences with surrounding prose', () => {
    const raw = `Here is your neon rain patch:\n\n\`\`\`javascript\nosc(18, 0.08, 1.4)\n  .kaleid(4)\n  .modulate(noise(3, 0.2), 0.15)\n  .out()\n\`\`\`\n\nEnjoy live coding!`
    expect(extractHydraPatchCode(raw)).toBe(
      'osc(18, 0.08, 1.4)\n  .kaleid(4)\n  .modulate(noise(3, 0.2), 0.15)\n  .out()'
    )
  })

  it('picks the Hydra shader block when multiple fenced blocks are returned', () => {
    const raw = [
      'Notes:',
      '```text',
      'cyberpunk neon rain ripples',
      '```',
      'Patch:',
      '```js',
      'voronoi(8, 0.3, 0.4).color(0.1, 0.9, 1).modulateScale(osc(10, 0.1), 0.2).out(o0)',
      '```',
    ].join('\n')
    expect(extractHydraPatchCode(raw)).toBe(
      'voronoi(8, 0.3, 0.4).color(0.1, 0.9, 1).modulateScale(osc(10, 0.1), 0.2).out(o0)'
    )
  })

  it('handles incomplete opening fence cleanly while streaming', () => {
    const partial = '```js\nosc(12, 0.1, 0.8)\n  .rotate(0.2, 0.1)'
    expect(extractHydraPatchCode(partial)).toBe('osc(12, 0.1, 0.8)\n  .rotate(0.2, 0.1)')
  })

  it('strips accidental bare language tag line without fences', () => {
    const raw = 'javascript\nshape(5, 0.4, 0.05).repeat(3, 3).out()'
    expect(extractHydraPatchCode(raw)).toBe('shape(5, 0.4, 0.05).repeat(3, 3).out()')
  })

  it('preserves clean unfenced Hydra code as-is', () => {
    const raw = '  noise(4, 0.1).colorama(0.4).out()  '
    expect(extractHydraPatchCode(raw)).toBe('noise(4, 0.1).colorama(0.4).out()')
  })

  it('returns empty string for blank or non-string inputs', () => {
    expect(extractHydraPatchCode('')).toBe('')
    expect(extractHydraPatchCode('   \n  ')).toBe('')
    expect(extractHydraPatchCode(null)).toBe('')
  })
})

describe('validateHydraPatchCode', () => {
  it('marks empty code invalid', () => {
    expect(validateHydraPatchCode('   ')).toEqual({ valid: false, reason: 'empty' })
  })

  it('accepts valid Hydra chains with no warning', () => {
    expect(validateHydraPatchCode('osc(10, 0.1, 1.2).kaleid(5).out()')).toEqual({
      valid: true,
      warning: null,
    })
  })

  it('warns gently when no standard Hydra primitives are detected', () => {
    expect(validateHydraPatchCode('const x = 42')).toEqual({
      valid: true,
      warning: 'no-hydra-primitives-detected',
    })
  })
})

describe('Hydra prompt builders', () => {
  it('constructs Generate, Remix, and Explain messages with Hydra API guidance', () => {
    const gen = buildGeneratePatchMessages({ vibe: 'neon rain ripples', zh: false })
    expect(gen).toHaveLength(2)
    expect(gen[0].role).toBe('system')
    expect(gen[0].text).toContain('osc(')
    expect(gen[1].text).toContain('neon rain ripples')

    const remix = buildRemixPatchMessages({
      currentCode: 'osc(10).out()',
      instruction: 'add kaleidoscope',
      zh: false,
    })
    expect(remix[1].text).toContain('osc(10).out()')
    expect(remix[1].text).toContain('add kaleidoscope')

    const explain = buildExplainPatchMessages({
      currentCode: 'osc(10).kaleid(4).out()',
      zh: true,
    })
    expect(explain[0].text).toContain('Simplified Chinese')
    expect(explain[1].text).toContain('osc(10).kaleid(4).out()')
  })
})
