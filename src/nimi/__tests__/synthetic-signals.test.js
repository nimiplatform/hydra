import { afterEach, describe, expect, it, vi } from 'vitest'

const hydraSynthConstructorSpy = vi.fn()
vi.mock('hydra-synth', () => ({
  default: class FakeHydraSynth {
    constructor(options) {
      hydraSynthConstructorSpy(options)
      this.detectAudio = Boolean(options?.detectAudio)
      this.synth = { time: 0, bpm: 30 }
      this.sandbox = { add: vi.fn() }
      this.s = [
        { init: vi.fn(), clear: vi.fn() },
        { init: vi.fn(), clear: vi.fn() },
      ]
      this.setResolution = vi.fn()
    }
  },
}))

import HydraAudioSignal, { computeSyntheticFftFrame } from '../../lib/synthetic-audio.js'
import Gallery, { requiresMediaDevicePermission } from '../../stores/gallery.js'
import examples from '../../stores/examples.json'
import HydraCanvas from '../../views/Hydra.js'

describe('Built-in synthetic signals default & opt-in media devices', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('initializes HydraAudioSignal in synthetic mode without touching navigator.mediaDevices or AudioContext', () => {
    const getUserMedia = vi.fn()
    const prevMediaDevices = navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    try {
      let currentTime = 0
      const audio = new HydraAudioSignal({
        numBins: 4,
        getTime: () => currentTime,
        getBpm: () => 60,
      })

      expect(audio.mode).toBe('synthetic')
      expect(getUserMedia).not.toHaveBeenCalled()
      expect(audio.fft).toHaveLength(4)
      expect(audio.fft.every((v) => Number.isFinite(v) && v >= 0)).toBe(true)

      const firstFrame = [...audio.fft]
      currentTime = 0.75
      audio.tick()
      const nextFrame = [...audio.fft]
      expect(nextFrame).not.toEqual(firstFrame)
      expect(typeof window.a0).toBe('function')
      expect(typeof window.a0()()).toBe('number')

      audio.setSmooth(0.8)
      audio.setCutoff(1.5)
      audio.setScale(8)
      audio.setBins(6)
      expect(audio.fft).toHaveLength(6)
      expect(getUserMedia).not.toHaveBeenCalled()

      audio.dispose()
    } finally {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: prevMediaDevices,
      })
    }
  })

  it('requests microphone only on explicit enableMicrophone() and cleanly stops tracks on disableMicrophone()', async () => {
    const stopTrack = vi.fn()
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    }
    const getUserMedia = vi.fn(async () => fakeStream)
    const disconnect = vi.fn()
    const close = vi.fn(async () => {})
    const getByteFrequencyData = vi.fn((arr) => {
      arr.fill(180)
    })

    class FakeAudioContext {
      state = 'running'
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect }
      }
      createAnalyser() {
        return {
          fftSize: 512,
          smoothingTimeConstant: 0.5,
          frequencyBinCount: 256,
          getByteFrequencyData,
        }
      }
      close = close
    }

    const audio = new HydraAudioSignal({ numBins: 4 })
    expect(audio.mode).toBe('synthetic')
    expect(getUserMedia).not.toHaveBeenCalled()

    await audio.enableMicrophone({
      mediaDevices: { getUserMedia },
      AudioContextCtor: FakeAudioContext,
    })

    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia).toHaveBeenCalledWith({ video: false, audio: true })
    expect(audio.mode).toBe('microphone')

    audio.tick()
    expect(getByteFrequencyData).toHaveBeenCalled()
    expect(audio.fft[0]).toBeGreaterThan(0)

    audio.disableMicrophone()
    expect(audio.mode).toBe('synthetic')
    expect(stopTrack).toHaveBeenCalledTimes(1)
    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)

    audio.dispose()
  })

  it('computes bounded synthetic FFT envelopes for any bin count', () => {
    const frame = computeSyntheticFftFrame(1.25, 120, 6)
    expect(frame).toHaveLength(6)
    for (const v of frame) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
    }
  })

  it('excludes camera/screen permission sketches (like flor_1) from Gallery default startup and random shuffle pool', () => {
    expect(requiresMediaDevicePermission('s0.initCam()\nsrc(s0).out()')).toBe(true)
    expect(requiresMediaDevicePermission('s0.initScreen()\nsrc(s0).out()')).toBe(true)
    expect(requiresMediaDevicePermission('osc(10, 0.1, 1).out()')).toBe(false)

    const loadedCodes = []
    const gallery = new Gallery(
      (code) => {
        loadedCodes.push(code)
      },
      { serverURL: null },
      { emit: vi.fn() }
    )

    expect(gallery.examples.some((s) => s.sketch_id === 'flor_1')).toBe(true)
    expect(gallery.defaultExamples.some((s) => s.sketch_id === 'flor_1')).toBe(false)
    expect(gallery.defaultExamples.length).toBe(examples.length - 1)

    for (let i = 0; i < 40; i += 1) {
      gallery.setRandomSketch()
      expect(requiresMediaDevicePermission(gallery.code)).toBe(false)
    }
    expect(requiresMediaDevicePermission(loadedCodes[0])).toBe(false)
  })

  it('boots HydraCanvas with detectAudio:false, synthetic audio signal, and opt-in camera only on enableCamera()', async () => {
    hydraSynthConstructorSpy.mockClear()
    const getUserMedia = vi.fn()
    const prevMediaDevices = navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    const state = { components: {} }
    const emit = vi.fn()
    const view = new HydraCanvas('hydra-canvas', state, emit)
    const rootEl = document.createElement('div')
    const canvasEl = document.createElement('canvas')
    rootEl.appendChild(canvasEl)

    try {
      view.load(rootEl)

      expect(hydraSynthConstructorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ detectAudio: false, canvas: canvasEl })
      )
      expect(getUserMedia).not.toHaveBeenCalled()
      expect(view.getAudioMode()).toBe('synthetic')
      expect(view.hydra.synth.a).toBe(view.audio)
      expect(view.hydra.detectAudio).toBe(true)
      expect(view.isCameraEnabled()).toBe(false)

      // Explicit camera opt-in
      const stopVideoTrack = vi.fn()
      const fakeVideoStream = { getTracks: () => [{ stop: stopVideoTrack }] }
      const camGetUserMedia = vi.fn(async () => fakeVideoStream)

      const origCreateElement = document.createElement.bind(document)
      vi.spyOn(document, 'createElement').mockImplementation((tagName, ...rest) => {
        const el = origCreateElement(tagName, ...rest)
        if (String(tagName).toLowerCase() === 'video') {
          Object.defineProperty(el, 'readyState', { configurable: true, value: 2 })
          el.play = vi.fn(async () => {})
        }
        return el
      })

      const res = await view.enableCamera(0, { mediaDevices: { getUserMedia: camGetUserMedia } })
      expect(res).toEqual({ active: true, sourceIndex: 0 })
      expect(camGetUserMedia).toHaveBeenCalledWith({ video: true, audio: false })
      expect(view.isCameraEnabled()).toBe(true)
      expect(view.hydra.s[0].init).toHaveBeenCalledWith(
        expect.objectContaining({ dynamic: true })
      )

      view.disableCamera()
      expect(stopVideoTrack).toHaveBeenCalledTimes(1)
      expect(view.hydra.s[0].clear).toHaveBeenCalledTimes(1)
      expect(view.isCameraEnabled()).toBe(false)

      view.unload()
    } finally {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: prevMediaDevices,
      })
    }
  })
})
