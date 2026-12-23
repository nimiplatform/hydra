import { afterAll, afterEach, expect, it, vi } from 'vitest'
import choo from 'choo'
import mainView from './main.js'
import store from '../stores/store.js'
import editorStore from '../stores/editor-store.js'
import galleryStore from '../stores/gallery-store.js'
import languageStore from '../stores/language-store.js'
import extensionStore from '../stores/extension-store.js'
import startSynth from '../lib/start-synth.js'
import repl from '../stores/repl-v2.js'

vi.mock('../lib/start-synth.js', () => ({ default: vi.fn() }))

// Select on-load's renderer entry in Node, where the browser field is ignored.
vi.hoisted(() => { window.process.type = 'renderer' })
afterAll(() => { delete window.process.type })

function mountEditor() {
  // jsdom has no text layout. Keep CodeMirror's real editing and key bindings.
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  Range.prototype.getClientRects = () => []
  history.replaceState(null, '', '/?sketch_id=naoto_1')
  document.body.innerHTML = '<div id="hydra-root"></div>'
  const app = choo({ history: false })
  for (const init of [store, editorStore, galleryStore, languageStore, extensionStore]) app.use(init)
  app.route('/', mainView)
  app.mount('#hydra-root')
  return app
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps the original sketch, editing, shuffle and JS export when preview startup throws', async () => {
  startSynth.mockImplementationOnce(() => { throw new EvalError('String compilation blocked') })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const evaluate = vi.spyOn(repl, 'eval')
  const open = vi.spyOn(window, 'open')
  const app = mountEditor()
  await vi.waitFor(() => expect(document.querySelector('.preview-notice')).toBeTruthy())
  expect(warn).toHaveBeenCalledWith(expect.any(String), expect.any(EvalError))
  const editor = app.state.editor.editor
  expect(document.querySelector('.CodeMirror')).toBeTruthy()
  expect(app.state.gallery.current.sketch_id).toBe('naoto_1')
  expect(editor.getValue()).toBe(app.state.gallery.code)
  expect(editor.getValue()).toContain('solid(0.2,0.6,0.9)')
  for (const id of ['run', 'mutator', 'mic-input', 'cam-input', 'share']) {
    expect(document.getElementById(id + '-icon')).toBeNull()
  }
  expect(document.querySelector('#screencap-icon').title).toContain('Save JS')
  const shuffled = new Set()
  for (let i = 0; i < 2; i++) {
    document.querySelector('#shuffle-icon').click()
    expect(editor.getValue()).toBe(app.state.gallery.code)
    expect(editor.getValue()).toContain('licensed')
    shuffled.add(app.state.gallery.current.sketch_id)
  }
  expect(shuffled.size).toBe(2)

  const draft = 'osc(83).out() // private'
  editor.cm.setValue(draft)
  const keys = editor.cm.getOption('extraKeys')
  const flash = vi.spyOn(editor, 'flashCode')
  const mutate = vi.spyOn(editor.mutator, 'mutate')
  const url = location.href
  const result = vi.fn()
  app.emit('repl: eval', draft, result)
  expect(result).toHaveBeenCalledWith('', true)
  for (const key of ['Ctrl-Enter', 'Alt-Enter', 'Shift-Ctrl-Enter']) {
    app.state.isError = false
    keys[key]()
    expect(app.state.isError).toBe(true)
    expect(app.state.errorMessage).toContain('cannot run')
  }
  app.emit('editor: randomize')
  app.emit('editor: apply and run code', 'osc(5).out()')
  expect(mutate).not.toHaveBeenCalled()
  expect(evaluate).not.toHaveBeenCalled()
  expect(flash).not.toHaveBeenCalled()
  expect(editor.getValue()).toBe(draft)
  expect(location.href).toBe(url)
  expect(document.querySelector('.preview-notice a').href).toBe('https://hydra.nimi.xyz/')

  const create = vi.fn(() => 'blob:code')
  URL.createObjectURL = create
  URL.revokeObjectURL = vi.fn()
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('screencap', vi.fn())
  keys['Shift-Ctrl-S']()
  expect(download.mock.instances[0].download).toMatch(/\.js$/)
  expect(await create.mock.calls[0][0].text()).toBe(draft)
  expect(window.screencap).not.toHaveBeenCalled()
  app.emit('set language', 'zh')
  await vi.waitFor(() => expect(document.querySelector('.preview-notice').textContent).toContain('无法在这里运行'))
  const link = document.querySelector('.preview-notice a')
  expect(link.href).toBe('https://hydra.nimi.xyz/')
  expect(link.target).toBe('_blank')
  expect(link.rel).toBe('noopener noreferrer')
  expect(open).not.toHaveBeenCalled()
  expect(download).toHaveBeenCalledOnce()
  expect(editor.getValue()).toBe(draft)
})

it('retains live controls and passes sketches to the original REPL after successful startup', async () => {
  startSynth.mockReturnValueOnce({ hydra: {}, audio: { dispose: vi.fn() } })
  const evaluate = vi.spyOn(repl, 'eval').mockImplementation(() => {})
  const app = mountEditor()
  await vi.waitFor(() => expect(evaluate).toHaveBeenCalled())
  expect(document.querySelector('.preview-notice')).toBeNull()
  expect(document.querySelector('#mutator-icon')).toBeTruthy()
  const editor = app.state.editor.editor
  editor.setValue('osc(9).out()')
  document.querySelector('#run-icon').click()
  expect(evaluate).toHaveBeenLastCalledWith('osc(9).out()', expect.any(Function))
  editor.cm.getOption('extraKeys')['Ctrl-Enter']()
  expect(evaluate).toHaveBeenLastCalledWith('osc(9).out()', expect.any(Function))
})
