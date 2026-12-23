import html from 'choo/html'
import info from './info.js'
import Hydra from '#hydra-canvas'
import Editor from './EditorComponent.js'

export default function mainView(state, emit) {
  const { t } = state.translation
  return html`
  <div id="hydra-root" class="${state.previewUnavailable ? 'editor-only' : ''}">
    <div id="hydra-ui">
      ${state.cache(Hydra, 'hydra-canvas').render(state, emit)}
    </div>
    ${info(state, emit)}
    ${state.cache(Editor, 'editor').render(state, emit)}
    ${state.previewUnavailable ? html`
      <div class="preview-notice" role="status">
        <div><strong>${t('toolbar.cannot-run')}</strong> ${t('toolbar.edit-only')}</div>
        <a href="https://hydra.nimi.xyz/" target="_blank" rel="noopener noreferrer">${t('toolbar.open-web')}</a>
      </div>` : ''}
  </div>
  `
}
