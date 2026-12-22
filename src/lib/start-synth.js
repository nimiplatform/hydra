import HydraSynth from 'hydra-synth'
import P5 from './p5-wrapper.js'
import HydraAudioSignal from './synthetic-audio.js'

export default function startSynth(canvas) {
  if (typeof window.Hydra === 'undefined') window.Hydra = HydraSynth
  const isIOS =
    (/iPad|iPhone|iPod/.test(navigator.platform) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) &&
    !window.MSStream

  // Never start hydra-synth's automatic microphone probe.
  const hydra = new HydraSynth({
    detectAudio: false,
    canvas,
    precision: isIOS ? 'highp' : 'mediump',
    width: window.innerWidth,
    height: window.innerHeight,
  })
  const audio = new HydraAudioSignal({
    numBins: 4,
    parentEl: canvas.parentNode,
    getTime: () => hydra.synth.time,
    getBpm: () => hydra.synth.bpm,
  })
  hydra.synth.a = audio
  if (typeof hydra.sandbox?.add === 'function') hydra.sandbox.add('a')
  else window.a = audio
  hydra.detectAudio = true

  const resize = () => {
    hydra.setResolution(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight))
  }
  window.addEventListener('resize', resize)
  window.hydraSynth = hydra
  window.P5 = P5
  return { hydra, audio, resize }
}
