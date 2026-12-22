import html from 'choo/html'
import Component from 'choo/component'
import { waitForActiveNimiShell } from '../nimi/env.js'

const sandboxUrl = 'https://sandbox.nimi.xyz/frame'
const maxLength = 16 * 1024 * 1024

function previewDocument(code) {
  const patch = JSON.stringify(code).replaceAll('<', '\\u003c')
  return `<!doctype html><meta charset="utf-8">
<style>
body{margin:0;overflow:hidden;background:black}
#hydra-canvas{display:block;width:100vw;height:100vh;image-rendering:pixelated}
output{position:fixed;bottom:3rem;left:1rem;right:1rem;background:#151515;color:#ffbaba;
  font:16px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere}
</style>
<div id="hydra-ui"><canvas id="hydra-canvas"></canvas></div>
<output>Loading WebGL…</output>
<script type="application/json" id="patch">${patch}</script>
${__HYDRA_PREVIEW_SCRIPTS__}`
}

export default class Preview extends Component {
  constructor(id, state) {
    super(id)
    state.hydra = this
    this.state = state
    this.token = 0
    this.onMessage = this.onMessage.bind(this)
  }

  createElement() {
    return html`<iframe title="Hydra WebGL" sandbox="allow-scripts" referrerpolicy="no-referrer"
      style="display:block;width:100%;height:100%;border:0"></iframe>`
  }

  update() {
    return false
  }

  async load(frame) {
    this.frame = frame
    this.failed = false
    const controller = new AbortController()
    this.abort = controller
    try {
      const shell = await waitForActiveNimiShell({ signal: controller.signal })
      if (shell.bootstrap.previewSandboxUrl !== sandboxUrl) return this.fail()
      window.addEventListener('message', this.onMessage, { signal: controller.signal })
      frame.src = sandboxUrl
    } catch {
      if (!controller.signal.aborted) this.fail()
    }
  }

  unload() {
    this.abort.abort()
    clearTimeout(this.timer)
    this.pending = null
    this.ready = false
  }

  onMessage({ source, origin, data }) {
    if (source !== this.frame.contentWindow || origin !== 'null') return
    if (data?.type === 'nimi:sandbox-ready' && !this.ready) {
      this.ready = true
      if (this.pending) this.send()
    } else if (data?.type === 'nimi:sandbox-rendered' && this.ready && this.pending && data.token === this.token) {
      // The sandbox accepted a document. Only the preview can show runtime errors.
      clearTimeout(this.timer)
      const { code, callback } = this.pending
      this.pending = null
      callback({ codeString: code, errorMessage: '', isError: false })
    }
  }

  preview(code, callback) {
    clearTimeout(this.timer)
    this.token++
    this.pending = { code, callback }
    if (this.failed) return this.fail()
    this.timer = setTimeout(() => this.fail(), 15000)
    if (this.ready) this.send()
  }

  send() {
    const { code } = this.pending
    const content = code ? previewDocument(code) : ''
    if (content.length > maxLength) {
      return this.fail('toolbar.preview-too-large')
    }
    // The CSP gives the pinned frame an opaque origin.
    this.frame.contentWindow.postMessage({ type: 'nimi:sandbox-render', html: content, token: this.token }, '*')
  }

  fail(key = 'toolbar.preview-unavailable') {
    clearTimeout(this.timer)
    this.failed = key === 'toolbar.preview-unavailable'
    const pending = this.pending
    this.pending = null
    pending?.callback({ codeString: pending.code, errorMessage: this.state.translation.t(key), isError: true })
  }
}
