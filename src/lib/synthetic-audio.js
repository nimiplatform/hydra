/**
 * Built-in synthetic audio signal generator with optional opt-in microphone
 * capture for Hydra (`a.fft[0..3]`, `a0..a3`, `a.setBins`, `a.setSmooth`, etc.).
 *
 * By default this runs in `'synthetic'` mode so Hydra NEVER requests
 * microphone permissions on startup while still animating audio-reactive
 * sketches smoothly out of the box. Live microphone capture is enabled ONLY
 * when the user explicitly calls `enableMicrophone()`.
 */

function clamp01(value) {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

export function computeSyntheticFftFrame(timeSeconds, bpm = 30, numBins = 4) {
  const safeTime = Number.isFinite(timeSeconds) ? timeSeconds : 0
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 30
  const beatsPerSecond = safeBpm / 60
  const phase = safeTime * beatsPerSecond * Math.PI * 2

  const values = new Array(numBins)
  for (let i = 0; i < numBins; i += 1) {
    if (i === 0) {
      // Bass / kick envelope
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(phase), 2)
      const swell = 0.5 + 0.5 * Math.sin(phase * 0.25 + 0.4)
      values[i] = clamp01(0.18 + 0.62 * pulse * (0.7 + 0.3 * swell))
    } else if (i === 1) {
      // Low-mid harmonic wave
      const wave = 0.5 + 0.5 * Math.sin(phase * 1.5 + 0.9)
      const accent = 0.5 + 0.5 * Math.cos(phase * 0.5)
      values[i] = clamp01(0.14 + 0.58 * wave * (0.65 + 0.35 * accent))
    } else if (i === 2) {
      // Mid-high syncopated shimmer
      const shimmer = 0.5 + 0.5 * Math.cos(phase * 2.5 + 1.7)
      const lfo = 0.5 + 0.5 * Math.sin(phase * 0.75 + 2.1)
      values[i] = clamp01(0.1 + 0.55 * shimmer * (0.6 + 0.4 * lfo))
    } else {
      // Upper spectral bands
      const mult = 3.0 + (i - 2) * 1.25
      const ripple = 0.5 + 0.5 * Math.sin(phase * mult + i * 1.3)
      const drift = 0.5 + 0.5 * Math.cos(phase * 0.4 + i * 0.7)
      values[i] = clamp01(0.08 + 0.5 * ripple * (0.55 + 0.45 * drift))
    }
  }
  return values
}

export default class HydraAudioSignal {
  constructor({
    numBins = 4,
    cutoff = 2,
    smooth = 0.4,
    max = 15,
    scale = 10,
    isDrawing = false,
    parentEl = null,
    getTime = () => 0,
    getBpm = () => 30,
  } = {}) {
    this.mode = 'synthetic'
    this.vol = 0
    this.scale = scale
    this.max = max
    this.cutoff = cutoff
    this.smooth = smooth
    this._getTime = getTime
    this._getBpm = getBpm

    this.stream = null
    this.context = null
    this.sourceNode = null
    this.analyser = null
    this._freqData = null

    this.beat = {
      holdFrames: 20,
      threshold: 40,
      _cutoff: 0,
      decay: 0.98,
      _framesSinceBeat: 0,
    }
    this.onBeat = () => {}

    this.isDrawing = Boolean(isDrawing)
    this.canvas = null
    this.ctx = null

    if (typeof document !== 'undefined' && parentEl) {
      const canvas = document.createElement('canvas')
      canvas.id = 'audio-canvas'
      canvas.width = 100
      canvas.height = 80
      canvas.style.width = '100px'
      canvas.style.height = '80px'
      canvas.style.position = 'absolute'
      canvas.style.right = '0px'
      canvas.style.bottom = '0px'
      canvas.style.display = this.isDrawing ? 'block' : 'none'
      parentEl.appendChild(canvas)
      this.canvas = canvas
    }

    this.setBins(numBins)
    // Seed initial synthetic frame so fft values are immediately non-zero.
    this.tick()
  }

  detectBeat(level) {
    if (level > this.beat._cutoff && level > this.beat.threshold) {
      this.onBeat()
      this.beat._cutoff = level * 1.2
      this.beat._framesSinceBeat = 0
    } else if (this.beat._framesSinceBeat <= this.beat.holdFrames) {
      this.beat._framesSinceBeat += 1
    } else {
      this.beat._cutoff *= this.beat.decay
      this.beat._cutoff = Math.max(this.beat._cutoff, this.beat.threshold)
    }
  }

  async enableMicrophone({ mediaDevices, AudioContextCtor } = {}) {
    if (this.mode === 'microphone' && this.stream && this.analyser) {
      return { mode: 'microphone' }
    }

    const devices =
      mediaDevices ?? (typeof navigator !== 'undefined' ? navigator.mediaDevices : null)
    if (!devices || typeof devices.getUserMedia !== 'function') {
      throw new Error('Microphone input is unavailable in this environment.')
    }

    const Ctor =
      AudioContextCtor ??
      (typeof window !== 'undefined'
        ? window.AudioContext || window.webkitAudioContext
        : typeof globalThis !== 'undefined'
          ? globalThis.AudioContext
          : null)
    if (typeof Ctor !== 'function') {
      throw new Error('Web Audio API is unavailable in this environment.')
    }

    const stream = await devices.getUserMedia({ video: false, audio: true })
    try {
      const context = new Ctor()
      if (typeof context.resume === 'function' && context.state === 'suspended') {
        await context.resume().catch(() => undefined)
      }
      const sourceNode = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.5
      sourceNode.connect(analyser)

      this.disableMicrophone()
      this.stream = stream
      this.context = context
      this.sourceNode = sourceNode
      this.analyser = analyser
      this._freqData = new Uint8Array(analyser.frequencyBinCount)
      this.mode = 'microphone'
      return { mode: 'microphone' }
    } catch (error) {
      try {
        stream.getTracks?.().forEach((track) => track.stop())
      } catch {
        // Ignore cleanup errors on failed setup.
      }
      throw error
    }
  }

  disableMicrophone() {
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect()
      } catch {
        // Ignore disconnect errors.
      }
      this.sourceNode = null
    }
    this.analyser = null
    this._freqData = null
    if (this.stream) {
      try {
        this.stream.getTracks?.().forEach((track) => track.stop())
      } catch {
        // Ignore track stop errors.
      }
      this.stream = null
    }
    if (this.context) {
      const ctx = this.context
      this.context = null
      try {
        if (typeof ctx.close === 'function' && ctx.state !== 'closed') {
          void Promise.resolve(ctx.close()).catch(() => undefined)
        }
      } catch {
        // Ignore close errors.
      }
    }
    this.mode = 'synthetic'
    return { mode: 'synthetic' }
  }

  useSynthetic() {
    return this.disableMicrophone()
  }

  tick() {
    if (this.mode === 'microphone' && this.analyser && this._freqData) {
      this._tickMicrophone()
    } else {
      this._tickSynthetic()
    }
    if (this.isDrawing) this.draw()
  }

  _tickSynthetic() {
    const rawFft = computeSyntheticFftFrame(
      this._getTime(),
      this._getBpm(),
      this.bins.length
    )
    this.prevBins = this.bins.slice(0)
    this.bins = rawFft.map((norm, index) => {
      const setting = this.settings[index]
      const targetBin = setting.cutoff + norm * setting.scale
      return targetBin * (1.0 - setting.smooth) + this.prevBins[index] * setting.smooth
    })
    this.fft = this.bins.map((bin, index) => {
      const setting = this.settings[index]
      return Math.max(0, (bin - setting.cutoff) / (setting.scale || 1))
    })
    this.vol = this.bins.reduce((sum, value) => sum + value, 0)
    this.detectBeat(this.vol)
  }

  _tickMicrophone() {
    this.analyser.getByteFrequencyData(this._freqData)
    const count = this._freqData.length
    const spacing = Math.max(1, Math.floor(count / this.bins.length))
    this.prevBins = this.bins.slice(0)

    let total = 0
    this.bins = this.bins.map((_bin, index) => {
      const start = index * spacing
      const end = index === this.bins.length - 1 ? count : Math.min(count, (index + 1) * spacing)
      let sum = 0
      for (let j = start; j < end; j += 1) {
        sum += this._freqData[j]
      }
      const avg = end > start ? sum / (end - start) : 0
      // Scale 0..255 byte frequency magnitude into hydra-synth's ~0..18 loudness range.
      const scaled = (avg / 255) * 18
      total += scaled
      const setting = this.settings[index]
      return scaled * (1.0 - setting.smooth) + this.prevBins[index] * setting.smooth
    })

    this.vol = total
    this.detectBeat(this.vol)
    this.fft = this.bins.map((bin, index) => {
      const setting = this.settings[index]
      return Math.max(0, (bin - setting.cutoff) / (setting.scale || 1))
    })
  }

  setCutoff(cutoff) {
    this.cutoff = cutoff
    this.settings = this.settings.map((el) => {
      el.cutoff = cutoff
      return el
    })
  }

  setSmooth(smooth) {
    this.smooth = smooth
    this.settings = this.settings.map((el) => {
      el.smooth = smooth
      return el
    })
  }

  setBins(numBins) {
    const count = Math.max(1, Math.floor(Number(numBins) || 4))
    this.bins = Array(count).fill(0)
    this.prevBins = Array(count).fill(0)
    this.fft = Array(count).fill(0)
    this.settings = Array(count)
      .fill(0)
      .map(() => ({
        cutoff: this.cutoff,
        scale: this.scale,
        smooth: this.smooth,
      }))
    if (typeof window !== 'undefined') {
      this.bins.forEach((_bin, index) => {
        window['a' + index] = (scale = 1, offset = 0) => () => this.fft[index] * scale + offset
      })
    }
  }

  setScale(scale) {
    this.scale = scale
    this.settings = this.settings.map((el) => {
      el.scale = scale
      return el
    })
  }

  setMax(max) {
    this.max = max
  }

  hide() {
    this.isDrawing = false
    if (this.canvas) this.canvas.style.display = 'none'
  }

  show() {
    this.isDrawing = true
    if (this.canvas) {
      this.canvas.style.display = 'block'
      this._ensureContext()
    }
  }

  _ensureContext() {
    if (this.ctx || !this.canvas) return this.ctx
    try {
      this.ctx = this.canvas.getContext('2d')
      if (this.ctx) {
        this.ctx.fillStyle = '#DFFFFF'
        this.ctx.strokeStyle = '#0ff'
        this.ctx.lineWidth = 0.5
      }
    } catch {
      this.ctx = null
    }
    return this.ctx
  }

  draw() {
    const ctx = this._ensureContext()
    if (!ctx || !this.canvas) return
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    const spacing = this.canvas.width / this.bins.length
    const scale = this.canvas.height / (this.max * 2)
    this.bins.forEach((bin, index) => {
      const height = bin * scale
      ctx.fillRect(index * spacing, this.canvas.height - height, spacing, height)

      const y = this.canvas.height - scale * this.settings[index].cutoff
      ctx.beginPath()
      ctx.moveTo(index * spacing, y)
      ctx.lineTo((index + 1) * spacing, y)
      ctx.stroke()

      const yMax =
        this.canvas.height - scale * (this.settings[index].scale + this.settings[index].cutoff)
      ctx.beginPath()
      ctx.moveTo(index * spacing, yMax)
      ctx.lineTo((index + 1) * spacing, yMax)
      ctx.stroke()
    })
  }

  dispose() {
    this.disableMicrophone()
    if (this.canvas?.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas)
    }
    this.canvas = null
    this.ctx = null
  }
}
