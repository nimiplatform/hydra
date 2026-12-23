import html from 'choo/html'
import Component from 'choo/component'
import startSynth from '../lib/start-synth.js'

export default class HydraCanvas extends Component {
  constructor(id, state, emit) {
    super(id)
    this.local = state.components[id] = {}
    state.hydra = this // hacky
    this.state = state
    this.emit = emit
    this._handleResize = null
    this.audio = null
    this._cameraStream = null
    this._cameraSourceIndex = 0
  }

  load(element) {
    const canvas = element.querySelector('canvas')
    let synth
    try {
      synth = startSynth(canvas)
    } catch (error) {
      // Keep Choo's remaining load hooks (including CodeMirror) running.
      console.warn('Hydra preview failed to start', error)
      this.state.previewUnavailable = true
      this.emit('render')
      return
    }
    this.state.previewUnavailable = false
    const { hydra, audio, resize } = synth
    this.hydra = hydra
    this.audio = audio
    this._handleResize = resize
    this.emit('hydra loaded')
  }

  async enableMicrophone() {
    if (!this.audio) {
      throw new Error('Hydra audio signal controller is not initialized.')
    }
    return this.audio.enableMicrophone()
  }

  disableMicrophone() {
    if (!this.audio) return { mode: 'synthetic' }
    return this.audio.disableMicrophone()
  }

  getAudioMode() {
    return this.audio?.mode ?? 'synthetic'
  }

  async enableCamera(sourceIndex = 0, { mediaDevices } = {}) {
    const targetSource = this.hydra?.s?.[sourceIndex]
    if (!targetSource) {
      throw new Error(`Hydra source s${sourceIndex} is unavailable.`)
    }
    const devices =
      mediaDevices ?? (typeof navigator !== 'undefined' ? navigator.mediaDevices : null)
    if (!devices || typeof devices.getUserMedia !== 'function') {
      throw new Error('Camera input is unavailable in this environment.')
    }

    const stream = await devices.getUserMedia({ video: true, audio: false })
    try {
      const video = document.createElement('video')
      video.setAttribute('autoplay', '')
      video.setAttribute('muted', '')
      video.setAttribute('playsinline', '')
      video.muted = true
      video.srcObject = stream

      await new Promise((resolve, reject) => {
        const onLoaded = () => {
          video.removeEventListener('loadedmetadata', onLoaded)
          video.removeEventListener('error', onError)
          Promise.resolve(video.play?.()).then(resolve, reject)
        }
        const onError = (err) => {
          video.removeEventListener('loadedmetadata', onLoaded)
          video.removeEventListener('error', onError)
          reject(err instanceof Error ? err : new Error('Failed to initialize camera video stream.'))
        }
        if (video.readyState >= 1) {
          onLoaded()
        } else {
          video.addEventListener('loadedmetadata', onLoaded)
          video.addEventListener('error', onError)
        }
      })

      this.disableCamera()
      this._cameraStream = stream
      this._cameraSourceIndex = sourceIndex
      targetSource.init({ src: video, dynamic: true })
      return { active: true, sourceIndex }
    } catch (error) {
      try {
        stream.getTracks?.().forEach((track) => track.stop())
      } catch {
        // Ignore cleanup errors on failed setup.
      }
      throw error
    }
  }

  disableCamera() {
    const hadCamera = Boolean(this._cameraStream)
    if (this._cameraStream) {
      try {
        this._cameraStream.getTracks?.().forEach((track) => track.stop())
      } catch {
        // Ignore track stop errors.
      }
      this._cameraStream = null
    }
    if (hadCamera) {
      try {
        this.hydra?.s?.[this._cameraSourceIndex]?.clear?.()
      } catch {
        // Ignore source clear errors if WebGL context is already torn down.
      }
    }
    return { active: false }
  }

  isCameraEnabled() {
    return Boolean(this._cameraStream)
  }

  unload() {
    if (this._handleResize) {
      window.removeEventListener('resize', this._handleResize)
      this._handleResize = null
    }
    this.disableCamera()
    this.audio?.dispose()
    this.audio = null
  }

  update() {
    return false
  }

  createElement({ width = window.innerWidth, height = window.innerHeight } = {}) {
    return html`<div style="width:100%;height:100%;">
        <canvas id="hydra-canvas" class="bg-black" style="image-rendering:pixelated; width:100%;height:100%" width="${width}" height="${height}"></canvas></div>`
  }
}
