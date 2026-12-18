const BASE_URL = 'https://raw.githubusercontent.com/hydra-synth/hydra-extensions/main/'

export default async function store(state, emitter) {
  state.extensions = {
    baseURL: BASE_URL,
    selectedCategoryIndex: 0,
    loadError: false,
    categories: [
      {
        name: 'extensions',
        slug: 'extensions',
        entries: [],
        hasLoaded: false,
      },
      {
        name: 'external libraries',
        slug: 'external-libraries',
        entries: [],
        hasLoaded: false,
      },
      {
        name: 'examples',
        slug: 'examples',
        entries: [],
        hasLoaded: false,
      },
    ],
  }

  emitter.on('extensions: select category', (index = state.extensions.selectedCategoryIndex) => {
    state.extensions.selectedCategoryIndex = index
    state.extensions.loadError = false
    emitter.emit('render')
    const currCategory = state.extensions.categories[index]
    if (!currCategory.hasLoaded) {
      const extensionPath = state.extensions.baseURL + currCategory.slug + '.json'

      fetch(extensionPath)
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return response.json()
        })
        .then((d) => {
          d.forEach((ext) => {
            ext.thumbnail = state.extensions.baseURL + 'thumbnails/' + ext.thumbnail
          })
          currCategory.entries = d
          currCategory.hasLoaded = true
          state.extensions.loadError = false
          emitter.emit('render')
        })
        .catch(() => {
          state.extensions.loadError = true
          emitter.emit('render')
        })
    }
  })

  emitter.on('extensions: add to editor', (extensionIndex) => {
    const { categories, selectedCategoryIndex } = state.extensions
    const code = categories[selectedCategoryIndex].entries[extensionIndex].load
    emitter.emit('editor: add code to top', code)
  })

  emitter.on('extensions: load example', (extensionIndex, exampleIndex) => {
    const { categories, selectedCategoryIndex } = state.extensions
    const path = categories[selectedCategoryIndex].entries[extensionIndex].examples[exampleIndex]
    const newURL = new URL(path)

    state.gallery.setSketchFromURL(newURL.search, (code) => {
      emitter.emit('load and eval code', code)
    })
  })
}
