import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetNimiOverrides, setNimiShellOverrides } from '../nimi/env.js'
import Preview from './Preview.js'

describe('Hosted Web preview', () => {
  const previewSandboxUrl = 'https://sandbox.nimi.xyz/frame'
  let preview, frame
  const message = (data, source = frame.contentWindow, origin = 'null') => {
    window.dispatchEvent(new MessageEvent('message', { data, source, origin }))
  }

  beforeEach(() => {
    vi.stubGlobal('__HYDRA_PREVIEW_SCRIPTS__', '')
    setNimiShellOverrides({ waitForNimiShell: async () => ({ bootstrap: { previewSandboxUrl } }) })
    preview = new Preview('hydra-canvas', { translation: { t: key => key } })
    frame = document.body.appendChild(preview.createElement())
  })

  afterEach(() => {
    preview.unload()
    frame.remove()
    resetNimiOverrides()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('sends only the latest patch to the opaque sandbox, with code kept as JSON text', async () => {
    await preview.load(frame)
    const post = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {})
    const patch = 'solid(1,0,0).out() // </script><b>example</b>'
    const ack = vi.fn()
    preview.preview('osc().out()', vi.fn())
    preview.preview(patch, ack)
    message({ type: 'nimi:sandbox-ready' }, window)
    message({ type: 'nimi:sandbox-ready' }, frame.contentWindow, location.origin)
    expect(post).not.toHaveBeenCalled()
    message({ type: 'nimi:sandbox-ready' })
    expect(post).toHaveBeenCalledOnce()
    const [{ type, html, token }] = post.mock.calls[0]
    expect(type).toBe('nimi:sandbox-render')
    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(JSON.parse(doc.querySelector('#patch').textContent)).toBe(patch)
    expect(doc.querySelector('b')).toBeNull()
    message({ type: 'nimi:sandbox-rendered', token: token - 1 })
    expect(ack).not.toHaveBeenCalled()
    message({ type: 'nimi:sandbox-rendered', token })
    expect(ack).toHaveBeenCalledOnce()
  })

  it('rejects a different URL without executing a patch in the editor', async () => {
    setNimiShellOverrides({ waitForNimiShell: async () => ({
      bootstrap: { previewSandboxUrl: previewSandboxUrl + '?other' },
    }) })
    const callback = vi.fn()
    preview.preview('osc().out()', callback)
    await preview.load(frame)
    expect(frame.hasAttribute('src')).toBe(false)
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ isError: true }))
  })

  it('reports missing acknowledgements and ignores events after unload', async () => {
    vi.useFakeTimers()
    await preview.load(frame)
    const post = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {})
    const callback = vi.fn()
    message({ type: 'nimi:sandbox-ready' })
    preview.preview('osc().out()', callback)
    vi.advanceTimersByTime(15000)
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ isError: true }))
    preview.unload()
    message({ type: 'nimi:sandbox-ready' })
    expect(post).toHaveBeenCalledOnce()
  })
})
