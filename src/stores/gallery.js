import request from 'superagent'
import examples from './examples.json'

const license = `// licensed with CC BY-NC-SA 4.0 https://creativecommons.org/licenses/by-nc-sa/4.0/`

export function requiresMediaDevicePermission(code) {
  return /\b(?:initCam|initScreen)\s*\(|\bnavigator\.mediaDevices\b/i.test(String(code || ''))
}

function safeHistoryUpdate(method, newurl) {
  try {
    if (typeof window !== 'undefined' && window.history && typeof window.history[method] === 'function') {
      window.history[method]({ path: newurl }, '', newurl)
    }
  } catch {
    // Ignore history restrictions in sandboxed/file-like origins.
  }
}

export default class Gallery {
  constructor(callback, state, emitter) {
    this.sketches = []
    this.examples = []
    this.current = null
    this.code = null
    this.exampleIndex = null
    this.state = state
    this.emitter = emitter
    this.serverURL = this.state.serverURL === null ? '' : this.state.serverURL

    this.examples = examples
    this.defaultExamples = examples.filter((sketch) => {
      try {
        return !requiresMediaDevicePermission(this.decodeBase64(sketch.code))
      } catch {
        return false
      }
    })
    this.setSketchFromURL(window.location.search, callback)
    window.addEventListener('popstate', () => {
      this.setSketchFromURL(window.location.search, callback)
    })
    this.setRandomSketch = this.setRandomSketch.bind(this)
  }

  clear() {
    this.current = null
    this.code = null
    const newurl = window.location.protocol + '//' + window.location.host + window.location.pathname
    safeHistoryUpdate('pushState', newurl)
    this.url = newurl
  }

  setSketchFromURL(path = window.location.search, callback) {
    if (typeof hush === 'function') hush()
    if (typeof render === 'function' && typeof o0 !== 'undefined') render(o0)

    const searchParams = new URLSearchParams(path)
    this.searchParams = searchParams
    const base64Code = searchParams.get('code')
    const sketch_id = searchParams.get('sketch_id')
    const showCode = searchParams.get('showCode') || searchParams.get('show-code')

    this.foundSketch = false
    if (sketch_id) {
      const sketch = this.getExampleById(sketch_id)
      if (sketch) {
        this.setSketch(sketch)
        callback(this.code, false)
      } else if (this.state.serverURL) {
        request
          .get(`${this.state.serverURL}/sketchById`)
          .query({ sketch_id })
          .end((err, res) => {
            if (err) {
              this.setSketchFromCode(base64Code, callback)
            } else {
              this.sketches = JSON.parse(res.text)
              if (this.sketches.length > 0) {
                this.setSketch(this.sketches[0])
                this.foundSketch = true
                callback(this.code, this.foundSketch)
              } else {
                this.setSketchFromCode(base64Code, callback)
              }
            }
          })
      } else {
        this.setSketchFromCode(base64Code, callback)
      }
    } else {
      this.setSketchFromCode(base64Code, callback)
    }

    if (showCode === 'false') {
      this.emitter.emit('ui: hide all')
      this.emitter.emit('ui: hide info')
    }
  }

  setSketchFromCode(base64Code, callback) {
    if (base64Code) {
      try {
        this.code = this.decodeBase64(base64Code)
        this.foundSketch = true
      } catch {
        this.setRandomSketch()
      }
    } else {
      this.setRandomSketch()
    }
    callback(this.code, this.foundSketch)
  }

  saveImage() {}

  setToURL(params) {
    this.searchParams.delete('sketch_id')
    this.searchParams.delete('code')
    if (params.sketch_id) {
      this.searchParams.append('sketch_id', params.sketch_id)
    } else if (params.code) {
      this.searchParams.append('code', params.code)
    }

    const newurl =
      window.location.protocol +
      '//' +
      window.location.host +
      window.location.pathname +
      '?' +
      this.searchParams.toString()
    safeHistoryUpdate('replaceState', newurl)
    this.url = newurl
  }

  encodeBase64(text) {
    return btoa(encodeURIComponent(text))
  }

  decodeBase64(base64Code) {
    return decodeURIComponent(atob(base64Code))
  }

  setSketch(sketch) {
    let code = this.decodeBase64(sketch.code)
    if (code.indexOf(license) < 0) {
      code = `${license}
${code}
`
    }
    this.code = code
    this.current = sketch
    this.setToURL(sketch)
  }

  setRandomSketch() {
    const pool = this.defaultExamples.length > 0 ? this.defaultExamples : []
    if (pool.length > 0) {
      let index = Math.floor(Math.random() * pool.length)
      while (index === this.exampleIndex && pool.length > 1) {
        index = Math.floor(Math.random() * pool.length)
      }
      this.exampleIndex = index
      this.setSketch(pool[index])
    } else {
      let startString = 'osc(' + 2 + Math.floor(Math.pow(10, Math.random() * 2)) + ')'
      startString +=
        '.color(' +
        Math.random().toFixed(2) +
        ',' +
        Math.random().toFixed(2) +
        ',' +
        Math.random().toFixed(2) +
        ')'
      startString += '.rotate(' + Math.random().toFixed(2) + ')'
      startString += '.out(o0)'
      this.code = startString
    }
  }

  shareSketch(code, hydra, name) {
    if (!this.state.serverURL) return
    this.saveSketch(code, () => {
      hydra.getScreenImage((img) => {
        request
          .post(`${this.state.serverURL}/image`)
          .attach('previewImage', img)
          .query({
            url: this.url,
            sketch_id: this.current.sketch_id,
            name,
          })
          .end(() => {})
      })
    })
  }

  saveSketch(code, callback) {
    if (!this.state.serverURL) {
      if (callback) callback(new Error('Gallery server is disabled in offline mode.'))
      return
    }
    const self = this
    const base64 = this.encodeBase64(code)
    const query = {
      code: base64,
      parent: this.current ? this.current.sketch_id : null,
    }

    request
      .post(`${this.state.serverURL}/sketch`)
      .query(query)
      .end((err, res) => {
        if (err) {
          if (callback) callback(err)
        } else {
          self.setSketch({
            sketch_id: res.text,
            code: base64,
          })
          if (callback) callback(null)
        }
      })
  }

  saveLocally(code) {
    const base64 = this.encodeBase64(code)
    this.searchParams.delete('sketch_id')
    this.searchParams.delete('code')
    this.searchParams.append('code', base64)
    const url_params = this.searchParams.toString()
    const newurl =
      window.location.protocol +
      '//' +
      window.location.host +
      window.location.pathname +
      '?' +
      url_params
    safeHistoryUpdate('pushState', newurl)
    this.url = newurl
  }

  getExampleById(id) {
    let matches = this.examples.filter((sketch) => sketch.sketch_id === id)
    if (matches.length <= 0) matches = this.sketches.filter((sketch) => sketch.sketch_id === id)
    return matches[0]
  }
}
