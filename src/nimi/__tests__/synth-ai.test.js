import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  resetNimiOverrides,
  setRequireRuntimeOverride,
  SYNTH_SLOT_ID,
} from '../env.js'
import {
  abortAllSynthStreams,
  getActiveSynthStreamCount,
  streamExplainHydraPatch,
  streamGenerateHydraPatch,
  streamRemixHydraPatch,
} from '../synth-ai.js'

function createMockStream(events, { onCancel, delayMs = 0 } = {}) {
  let cancelled = false
  return {
    cancel: vi.fn(async () => {
      cancelled = true
      onCancel?.()
    }),
    async *[Symbol.asyncIterator]() {
      for (const evt of events) {
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs))
        }
        if (cancelled) return
        yield evt
      }
    },
  }
}

describe('Hydra AI Visual Patch Director (synth-ai)', () => {
  afterEach(() => {
    abortAllSynthStreams()
    resetNimiOverrides()
  })

  it('returns connection-required cleanly when user is disconnected or slot unconfigured', async () => {
    const requireMock = vi.fn(async () => ({
      ok: false,
      reason: 'disconnected',
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: true,
      slotId: SYNTH_SLOT_ID,
    }))
    setRequireRuntimeOverride(requireMock)

    const result = await streamGenerateHydraPatch({ vibe: 'cyberpunk neon rain' })
    expect(requireMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ai',
        slotId: 'synth',
      })
    )
    expect(result).toEqual({
      status: 'connection-required',
      reason: 'disconnected',
      prompted: true,
    })
    expect(getActiveSynthStreamCount()).toBe(0)
  })

  it('streams Hydra code via slotId synth and strips markdown fences cleanly', async () => {
    const streamTurn = vi.fn(async () =>
      createMockStream([
        { type: 'delta', text: '```js\nosc(20, 0.1, 1.5)\n' },
        { type: 'delta', text: '  .kaleid(6)\n  .modulate(noise(3), 0.2)\n  .out()\n```' },
        { type: 'completed' },
      ])
    )
    const scopeAbort = new AbortController()
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        viewKey: 'user-1',
        signal: scopeAbort.signal,
        client: { ai: { text: { streamTurn } } },
      },
    }))

    const streamedPreviews = []
    const result = await streamGenerateHydraPatch({
      vibe: 'liquid chrome kaleidoscope',
      onDelta: (_delta, extracted) => streamedPreviews.push(extracted),
    })

    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: 'synth' },
      })
    )
    expect(result.status).toBe('completed')
    expect(result.code).toBe('osc(20, 0.1, 1.5)\n  .kaleid(6)\n  .modulate(noise(3), 0.2)\n  .out()')
    expect(streamedPreviews.length).toBe(2)
    expect(streamedPreviews[0]).toBe('osc(20, 0.1, 1.5)')
    expect(getActiveSynthStreamCount()).toBe(0)
  })

  it('remixes and explains active editor code', async () => {
    const streamTurn = vi
      .fn()
      .mockResolvedValueOnce(
        createMockStream([
          { type: 'delta', text: 'osc(12, 0.05, 1.2).kaleid(8).out()' },
          { type: 'completed' },
        ])
      )
      .mockResolvedValueOnce(
        createMockStream([
          { type: 'delta', text: '- `osc(12, 0.05, 1.2)`: generates color wave stripes.\n' },
          { type: 'delta', text: '- `.kaleid(8)`: applies 8-fold radial symmetry.' },
          { type: 'completed' },
        ])
      )

    const scopeAbort = new AbortController()
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        viewKey: 'user-1',
        signal: scopeAbort.signal,
        client: { ai: { text: { streamTurn } } },
      },
    }))

    const remixed = await streamRemixHydraPatch({
      currentCode: 'osc(10).out()',
      instruction: 'add 8-fold kaleidoscope',
    })
    expect(remixed.status).toBe('completed')
    expect(remixed.code).toBe('osc(12, 0.05, 1.2).kaleid(8).out()')

    const explained = await streamExplainHydraPatch({
      currentCode: remixed.code,
    })
    expect(explained.status).toBe('completed')
    expect(explained.explanation).toContain('kaleid(8)')
  })

  it('cancels active stream immediately on AbortSignal or abortAllSynthStreams()', async () => {
    let cancelCalled = false
    const stream = createMockStream(
      [
        { type: 'delta', text: 'osc(10)' },
        { type: 'delta', text: '.rotate(0.2)' },
        { type: 'delta', text: '.out()' },
        { type: 'completed' },
      ],
      {
        delayMs: 25,
        onCancel: () => {
          cancelCalled = true
        },
      }
    )

    const scopeAbort = new AbortController()
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        viewKey: 'user-1',
        signal: scopeAbort.signal,
        client: { ai: { text: { streamTurn: async () => stream } } },
      },
    }))

    const userAbort = new AbortController()
    const promise = streamGenerateHydraPatch({
      vibe: 'slow cosmic waves',
      signal: userAbort.signal,
      onDelta: () => {
        userAbort.abort()
      },
    })

    const res = await promise
    expect(res.status).toBe('cancelled')
    expect(cancelCalled).toBe(true)
    expect(stream.cancel).toHaveBeenCalled()
    expect(getActiveSynthStreamCount()).toBe(0)
  })

  it('handles failed stream events gracefully with reasonCode and actionHint', async () => {
    const scopeAbort = new AbortController()
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        viewKey: 'user-1',
        signal: scopeAbort.signal,
        client: {
          ai: {
            text: {
              streamTurn: async () =>
                createMockStream([
                  {
                    type: 'failed',
                    reasonCode: 'MODEL_BUSY',
                    actionHint: 'Retry in a moment.',
                  },
                ]),
            },
          },
        },
      },
    }))

    const res = await streamGenerateHydraPatch({ vibe: 'sunset waves' })
    expect(res.status).toBe('error')
    expect(res.message).toContain('MODEL_BUSY')
    expect(res.message).toContain('Retry in a moment.')
  })
})
