import { guardNimiRuntime, isBlockedNimiResult, SYNTH_SLOT_ID } from './env.js'
import {
  buildExplainPatchMessages,
  buildGeneratePatchMessages,
  buildRemixPatchMessages,
  extractHydraPatchCode,
  validateHydraPatchCode,
} from './patch-extractor.js'

const activeStreams = new Map()
let streamCounter = 0

function nextStreamKey() {
  streamCounter += 1
  return `hydra-synth-stream-${Date.now()}-${streamCounter}`
}

/**
 * Immediately aborts and cancels all active Hydra AI streams (e.g. on
 * disconnect, scope revocation, account switch, or drawer teardown).
 */
export function abortAllSynthStreams() {
  const cancellers = [...activeStreams.values()]
  activeStreams.clear()
  for (const cancel of cancellers) {
    try {
      cancel()
    } catch {
      // Best-effort cancellation on teardown/revocation.
    }
  }
}

export function getActiveSynthStreamCount() {
  return activeStreams.size
}

export async function runSynthTextStream({
  feature,
  messages,
  temperature,
  maxTokens,
  signal,
  onDelta,
  zh = false,
}) {
  if (signal?.aborted) {
    return { status: 'cancelled', partialText: '' }
  }

  const guard = await guardNimiRuntime({
    feature,
    action: 'ai',
    slotId: SYNTH_SLOT_ID,
  })

  if (!guard.ok) {
    if (isBlockedNimiResult(guard)) {
      return {
        status: 'connection-required',
        reason: guard.reason,
        prompted: guard.prompted,
      }
    }
    return {
      status: 'error',
      message: zh ? 'Nimi Runtime 当前不可用。' : 'Nimi Runtime is currently unavailable.',
      partialText: '',
    }
  }

  const { scope } = guard
  if (scope.signal?.aborted || signal?.aborted) {
    return { status: 'cancelled', partialText: '' }
  }

  const streamKey = nextStreamKey()
  let cancelled = false
  let cancelUnderlying = null
  const triggerCancel = () => {
    cancelled = true
    if (cancelUnderlying) {
      void Promise.resolve(cancelUnderlying()).catch(() => undefined)
    }
  }

  activeStreams.set(streamKey, triggerCancel)
  const onAbort = () => triggerCancel()
  scope.signal?.addEventListener?.('abort', onAbort, { once: true })
  signal?.addEventListener?.('abort', onAbort, { once: true })

  let fullText = ''
  let sawTerminal = false

  const turnInput = {
    selection: { slotId: SYNTH_SLOT_ID },
    messages,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
  }

  try {
    const stream = await scope.client.ai.text.streamTurn(turnInput)
    cancelUnderlying = typeof stream?.cancel === 'function' ? () => stream.cancel() : null

    if (cancelled || scope.signal?.aborted || signal?.aborted) {
      await cancelUnderlying?.().catch(() => undefined)
      return { status: 'cancelled', partialText: fullText }
    }

    for await (const event of stream) {
      if (cancelled || scope.signal?.aborted || signal?.aborted) {
        await cancelUnderlying?.().catch(() => undefined)
        return { status: 'cancelled', partialText: fullText }
      }

      if (event.type === 'delta') {
        const piece = typeof event.text === 'string' ? event.text : ''
        fullText += piece
        onDelta?.(piece, fullText)
      } else if (event.type === 'completed') {
        sawTerminal = true
        break
      } else if (event.type === 'failed') {
        sawTerminal = true
        const msg = event.actionHint
          ? `${event.reasonCode}: ${event.actionHint}`
          : `Nimi AI failed (${event.reasonCode || 'unknown'})`
        return { status: 'error', message: msg, partialText: fullText }
      }
    }

    if (cancelled || scope.signal?.aborted || signal?.aborted) {
      return { status: 'cancelled', partialText: fullText }
    }

    if (!sawTerminal && !fullText.trim()) {
      return {
        status: 'error',
        message: zh
          ? 'AI 流提前结束，未返回任何内容。'
          : 'AI stream ended before returning a response.',
        partialText: fullText,
      }
    }

    return { status: 'completed', rawText: fullText }
  } catch (error) {
    if (cancelled || scope.signal?.aborted || signal?.aborted) {
      return { status: 'cancelled', partialText: fullText }
    }
    return {
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
      partialText: fullText,
    }
  } finally {
    scope.signal?.removeEventListener?.('abort', onAbort)
    signal?.removeEventListener?.('abort', onAbort)
    activeStreams.delete(streamKey)
  }
}

export async function streamGenerateHydraPatch({ vibe, signal, onDelta, zh = false }) {
  const trimmedVibe = String(vibe || '').trim()
  if (!trimmedVibe) {
    return {
      status: 'error',
      message: zh ? '请先输入想要的视觉氛围描述。' : 'Enter a visual vibe or mood prompt first.',
      partialText: '',
    }
  }

  const result = await runSynthTextStream({
    feature: zh ? 'AI 生成 Hydra 视觉补丁' : 'AI Visual Patch Generator',
    messages: buildGeneratePatchMessages({ vibe: trimmedVibe, zh }),
    temperature: 0.75,
    maxTokens: 700,
    signal,
    zh,
    onDelta: (delta, fullText) => {
      onDelta?.(delta, extractHydraPatchCode(fullText), fullText)
    },
  })

  if (result.status !== 'completed') return result

  const code = extractHydraPatchCode(result.rawText)
  const validation = validateHydraPatchCode(code)
  if (!validation.valid) {
    return {
      status: 'error',
      message: zh
        ? '模型返回了空的补丁代码，请重试或换个描述。'
        : 'The model returned empty patch code. Try rephrasing your visual vibe.',
      partialText: result.rawText,
    }
  }

  return {
    status: 'completed',
    code,
    rawText: result.rawText,
    warning: validation.warning,
  }
}

export async function streamRemixHydraPatch({
  currentCode,
  instruction,
  signal,
  onDelta,
  zh = false,
}) {
  const sourceCode = String(currentCode || '').trim()
  if (!sourceCode) {
    return {
      status: 'error',
      message: zh
        ? '当前编辑器中没有可混音的 Hydra 代码。'
        : 'No active Hydra code in the editor to remix.',
      partialText: '',
    }
  }

  const result = await runSynthTextStream({
    feature: zh ? 'AI 混音当前 Hydra 补丁' : 'AI Patch Remix',
    messages: buildRemixPatchMessages({ currentCode: sourceCode, instruction, zh }),
    temperature: 0.7,
    maxTokens: 750,
    signal,
    zh,
    onDelta: (delta, fullText) => {
      onDelta?.(delta, extractHydraPatchCode(fullText), fullText)
    },
  })

  if (result.status !== 'completed') return result

  const code = extractHydraPatchCode(result.rawText)
  const validation = validateHydraPatchCode(code)
  if (!validation.valid) {
    return {
      status: 'error',
      message: zh
        ? '模型未返回有效的混音代码，请重试。'
        : 'The model did not return runnable remixed code. Please try again.',
      partialText: result.rawText,
    }
  }

  return {
    status: 'completed',
    code,
    rawText: result.rawText,
    warning: validation.warning,
  }
}

export async function streamExplainHydraPatch({ currentCode, signal, onDelta, zh = false }) {
  const sourceCode = String(currentCode || '').trim()
  if (!sourceCode) {
    return {
      status: 'error',
      message: zh
        ? '当前编辑器中没有可解析的 Hydra 代码。'
        : 'No active Hydra code in the editor to explain.',
      partialText: '',
    }
  }

  const result = await runSynthTextStream({
    feature: zh ? 'AI 逐行解析 Hydra 补丁' : 'AI Patch Explainer',
    messages: buildExplainPatchMessages({ currentCode: sourceCode, zh }),
    temperature: 0.3,
    maxTokens: 900,
    signal,
    zh,
    onDelta: (delta, fullText) => {
      onDelta?.(delta, fullText, fullText)
    },
  })

  if (result.status !== 'completed') return result

  return {
    status: 'completed',
    explanation: result.rawText.trim(),
    rawText: result.rawText,
  }
}
