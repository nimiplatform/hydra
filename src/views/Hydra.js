import html from 'choo/html'
import Component from 'choo/component'
import HydraSynth from 'hydra-synth'
import P5 from './../lib/p5-wrapper.js'

export default class HydraCanvas extends Component {
  constructor(id, state, emit) {
    super(id)
    this.local = state.components[id] = {}
    state.hydra = this // hacky
    this.state = state
    this.emit = emit
    this._handleResize = null
  }

  load(element) {
    if (typeof window !== 'undefined' && typeof window.Hydra === 'undefined') {
      window.Hydra = HydraSynth
    }

    const isIOS =
      (/iPad|iPhone|iPod/.test(navigator.platform) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) &&
      !window.MSStream
    const precisionValue = isIOS ? 'highp' : 'mediump'

    const canvas = element.querySelector('canvas')
    const hydraOptions = {
      detectAudio: true,
      canvas,
      precision: precisionValue,
      width: window.innerWidth,
      height: window.innerHeight,
    }

    this.hydra = new HydraSynth(hydraOptions)

    this._handleResize = () => {
      if (!this.hydra || typeof this.hydra.setResolution !== 'function') return
      const nextWidth = Math.max(1, window.innerWidth)
      const nextHeight = Math.max(1, window.innerHeight)
      this.hydra.setResolution(nextWidth, nextHeight)
    }
    window.addEventListener('resize', this._handleResize)

    window.hydraSynth = this.hydra
    window.P5 = P5
    this.emit('hydra loaded')
  }

  unload() {
    if (this._handleResize) {
      window.removeEventListener('resize', this._handleResize)
      this._handleResize = null
    }
  }

  update() {
    return false
  }

  createElement({ width = window.innerWidth, height = window.innerHeight } = {}) {
    return html`<div style="width:100%;height:100%;">
        <canvas id="hydra-canvas" class="bg-black" style="image-rendering:pixelated; width:100%;height:100%" width="${width}" height="${height}"></canvas></div>`
  }
}
