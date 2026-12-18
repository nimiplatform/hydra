const HYDRA_SIGNAL_PATTERN =
  /\b(osc|noise|voronoi|shape|gradient|solid|src|render|hush|speed|bpm|setFunction|s[0-3]|o[0-3]|a\.set|a\.fft)\b|\.out\s*\(/

const HYDRA_API_REFERENCE = [
  'Sources: osc(freq, sync, offset), noise(scale, offset), voronoi(scale, speed, blending), shape(sides, radius, smoothing), gradient(speed), solid(r, g, b, a), src(o0|s0).',
  'Geometry: .rotate(angle, speed), .scale(amount, xMult, yMult), .pixelate(pixelX, pixelY), .repeat(x, y, offX, offY), .repeatX(reps, off), .repeatY(reps, off), .kaleid(nSides), .scroll(x, y, sx, sy), .scrollX(x, s), .scrollY(y, s).',
  'Color: .color(r, g, b, a), .colorama(amount), .saturate(amount), .hue(amount), .brightness(amount), .contrast(amount), .invert(amount), .luma(thresh, tol), .thresh(thresh, tol), .posterize(bins, gamma), .shift(r, g, b, a).',
  'Combine & Modulate: .add(tex, amt), .sub(tex, amt), .mult(tex, amt), .blend(tex, amt), .diff(tex), .layer(tex), .mask(tex), .modulate(tex, amt), .modulateScale(tex, mult, off), .modulateRotate(tex, mult, off), .modulateKaleid(tex, nSides), .modulatePixelate(tex, mult, off), .modulateHue(tex, amt), .modulateScrollX(tex, x, s), .modulateScrollY(tex, y, s).',
  'Outputs & Globals: .out(o0..o3), .out(), render(o0) / render(), hush(), speed = 1, time, mouse.x, mouse.y, arrow functions () => Math.sin(time) * 0.5 + 0.5, audio FFT (() => a.fft[0]).',
].join('\n')

function scoreHydraCandidate(block) {
  let score = 0
  if (/\.out\s*\(/.test(block)) score += 10
  if (/\b(osc|noise|voronoi|shape|gradient|solid|src)\s*\(/.test(block)) score += 6
  if (/\.(modulate|kaleid|rotate|scale|color|blend|diff|add|mult|repeat|scroll|pixelate|luma|thresh)\w*\s*\(/.test(block)) {
    score += 4
  }
  return score
}

/**
 * Strips markdown code fences and surrounding prose from streamed or completed
 * LLM output so the result is clean, directly runnable Hydra JS code.
 */
export function extractHydraPatchCode(rawText) {
  if (typeof rawText !== 'string') return ''
  const trimmed = rawText.trim()
  if (!trimmed) return ''

  // Match all complete fenced code blocks
  const completeFenceRegex = /```(?:js|javascript|hydra|ts)?[ \t]*\r?\n?([\s\S]*?)```/gi
  const blocks = []
  let match = completeFenceRegex.exec(trimmed)
  while (match !== null) {
    const inner = match[1].trim()
    if (inner) blocks.push(inner)
    match = completeFenceRegex.exec(trimmed)
  }

  if (blocks.length > 0) {
    // Prefer the highest-scoring Hydra block (breaks ties by length)
    blocks.sort((a, b) => scoreHydraCandidate(b) - scoreHydraCandidate(a) || b.length - a.length)
    return blocks[0]
  }

  // Handle in-progress streaming fenced output before closing ``` arrives
  const openFenceMatch = trimmed.match(/```(?:js|javascript|hydra|ts)?[ \t]*\r?\n([\s\S]*)$/i)
  if (openFenceMatch) {
    return openFenceMatch[1].replace(/`{1,3}\s*$/, '').trim()
  }

  // Handle bare inline triple backticks without newline
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:js|javascript|hydra|ts)?\s*/i, '')
      .replace(/```+\s*$/, '')
      .trim()
  }

  // Strip accidental bare language label on line 1 (e.g., "javascript\nosc()...")
  const lines = trimmed.split(/\r?\n/)
  if (lines.length > 1 && /^(javascript|js|hydra)$/i.test(lines[0].trim())) {
    return lines.slice(1).join('\n').trim()
  }

  return trimmed
}

/**
 * Lightweight validation check on extracted Hydra patch code.
 */
export function validateHydraPatchCode(code) {
  const normalized = typeof code === 'string' ? code.trim() : ''
  if (!normalized) {
    return { valid: false, reason: 'empty' }
  }
  if (!HYDRA_SIGNAL_PATTERN.test(normalized)) {
    return { valid: true, warning: 'no-hydra-primitives-detected' }
  }
  return { valid: true, warning: null }
}

export function buildGeneratePatchMessages({ vibe, zh = false }) {
  const system = [
    'You are Hydra AI Visual Patch Director, an expert live-coding visualist for hydra-synth (WebGL modular video synthesizer).',
    'Translate the user visual vibe, aesthetic, or music mood into valid, creative, immediately runnable Hydra JavaScript patch code.',
    HYDRA_API_REFERENCE,
    'Strict output rules:',
    '1. Return ONLY valid, runnable Hydra JavaScript code (no markdown explanation before or after, no imports, no DOM/fetch/network calls, no external URLs).',
    '2. Always terminate with .out() or .out(o0) (or multiple outputs o0..o3 plus render(o0) or render()).',
    '3. Keep chains readable with clean indentation (one method call per line where helpful) and balanced parentheses.',
    '4. Only use webcam (s0.initCam()) or audio (a.fft[0]) if the user asks for camera or audio reactivity.',
    zh
      ? '5. Optional brief inline // comments may be in Chinese or English, but keep executable code strictly valid Hydra JS.'
      : '5. Keep comments concise (at most 1-2 short // lines) so the patch stays clean and editable.',
  ].join('\n')

  return [
    { role: 'system', text: system },
    { role: 'user', text: `Create a live-runnable Hydra visual synth patch for this vibe:\n${vibe.trim()}` },
  ]
}

export function buildRemixPatchMessages({ currentCode, instruction, zh = false }) {
  const system = [
    'You are Hydra AI Visual Patch Director. Remix and evolve the user existing Hydra JavaScript patch according to their creative direction.',
    HYDRA_API_REFERENCE,
    'Strict output rules:',
    '1. Return ONLY the complete, runnable remixed Hydra JavaScript patch code — no prose, no markdown commentary.',
    '2. Preserve the recognizable spirit of the original patch while applying meaningful visual transformations requested by the user.',
    '3. Ensure all parentheses are balanced, every function exists in hydra-synth, and the patch outputs cleanly via .out().',
    '4. Never add network requests, imports, or unsafe DOM calls.',
    zh
      ? '5. Inline comments (if any) may be concise Chinese or English.'
      : '5. Keep comments concise and code cleanly formatted.',
  ].join('\n')

  const direction = instruction && instruction.trim()
    ? instruction.trim()
    : 'Create a bold, expressive evolution with richer motion, color harmony, and modulation.'

  return [
    { role: 'system', text: system },
    {
      role: 'user',
      text: `Current Hydra patch:\n${currentCode.trim()}\n\nRemix direction:\n${direction}`,
    },
  ]
}

export function buildExplainPatchMessages({ currentCode, zh = false }) {
  const system = [
    'You are Hydra AI Visual Patch Director and live-coding teacher.',
    'Explain the provided Hydra JavaScript patch clearly line-by-line / transform-by-transform.',
    'For each step, explain:',
    '- What visual signal source or transform it creates (`osc`, `noise`, `voronoi`, `shape`, `kaleid`, `modulate`, `.out()`, etc.)',
    '- What the numeric arguments control visually',
    '- One or two quick creative tweak ideas the user can try live in the editor',
    zh
      ? 'Respond clearly in Simplified Chinese with concise bullet points and inline code spans.'
      : 'Respond clearly in English with concise bullet points and inline code spans.',
  ].join('\n')

  return [
    { role: 'system', text: system },
    { role: 'user', text: `Explain this Hydra patch line-by-line:\n${currentCode.trim()}` },
  ]
}
