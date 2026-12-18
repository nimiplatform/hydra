import choo from 'choo'
import store from './src/stores/store.js'
import languageStore from './src/stores/language-store.js'
import extensionStore from './src/stores/extension-store.js'
import editorStore from './src/stores/editor-store.js'
import galleryStore from './src/stores/gallery-store.js'

import mainView from './src/views/main.js'
import { mountNimiStudioDrawer } from './src/nimi/studio-drawer.js'

const app = choo()
app.use(store)
app.use(editorStore)
app.use(galleryStore)
app.use(languageStore)
app.use(extensionStore)

app.route('/', mainView)
app.route('/dev', mainView)
app.route('*', mainView)

app.mount('#hydra-root')

function initStudio() {
  const studioRoot = document.getElementById('nimi-studio-root')
  if (!studioRoot) return
  mountNimiStudioDrawer({
    container: studioRoot,
    state: app.state,
    emitter: app.emitter,
  })
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initStudio, { once: true })
} else {
  initStudio()
}
