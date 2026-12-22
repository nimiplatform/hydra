import html from 'choo/html'
import info from './info.js'
import Hydra from '#hydra-canvas'
import Editor from './EditorComponent.js'

export default function mainView(state, emit) {
  return html`
  <div id="hydra-root">
    <div id="hydra-ui">
      ${state.cache(Hydra, 'hydra-canvas').render(state, emit)}
    </div>
    ${info(state, emit)}
    ${state.cache(Editor, 'editor').render(state, emit)}
  </div>
  `
}
