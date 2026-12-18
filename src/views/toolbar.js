import html from 'choo/html'

export default function toolbar(state, emit) {
  const hidden = state.showInfo ? 'hidden' : ''
  const { t } = state.translation

  const dispatch = (eventName, payload) => (e) => {
    if (payload !== undefined) {
      emit(eventName, payload)
    } else {
      emit(eventName, e)
    }
  }

  const icon = (id, className, title, event) => html`
    <i
      id="${id}-icon"
      class="fas icon ${className}"
      title="${title}"
      onclick=${dispatch(event)}
      aria-label="${title}"
      role="button"
      tabindex="0"
    ></i>`

  const toggleInfo = state.showInfo
    ? icon('close', 'fa-times', t('toolbar.hide-info'), 'ui: toggle info')
    : icon('close', 'fa-question-circle', t('toolbar.show-info'), 'ui: toggle info')

  const toggleExtensions = !state.showExtensions
    ? icon('add', 'fa-solid fa-puzzle-piece', t('toolbar.load-extension'), 'ui: show extensions')
    : icon('close', 'fa-question-circle', t('toolbar.show-info'), 'ui: hide extensions')

  const aiActive = state.nimiDrawerOpen && state.nimiDrawerTab === 'ai'
  const libraryActive = state.nimiDrawerOpen && state.nimiDrawerTab === 'library'
  const isZh = String(state.translation.selectedLanguage || '').toLowerCase().startsWith('zh')

  return html`<div id="toolbar-container">
    <button
      type="button"
      id="nimi-ai-studio-toggle"
      class="nimi-toolbar-pill ${aiActive ? 'is-active' : ''}"
      title="${t('toolbar.ai-studio')}"
      aria-pressed="${aiActive ? 'true' : 'false'}"
      onclick=${dispatch('nimi: toggle drawer', 'ai')}
    >
      <i class="fas fa-magic" aria-hidden="true"></i>
      <span>${isZh ? 'AI 工作室' : 'AI Studio'}</span>
    </button>
    <button
      type="button"
      id="nimi-patch-library-toggle"
      class="nimi-toolbar-pill ${libraryActive ? 'is-active' : ''}"
      title="${t('toolbar.patch-library')}"
      aria-pressed="${libraryActive ? 'true' : 'false'}"
      onclick=${dispatch('nimi: toggle drawer', 'library')}
    >
      <i class="fas fa-folder-open" aria-hidden="true"></i>
      <span>${isZh ? '补丁库' : 'Patches'}</span>
    </button>
    ${icon('run', `fa-play-circle ${hidden}`, t('toolbar.run'), 'editor: eval all')}
    ${icon('clear', `fa fa-trash ${hidden}`, t('toolbar.clear'), 'clear all')}
    ${icon('screencap', `fa-camera ${hidden}`, t('toolbar.screencap'), 'screencap')}
    ${toggleExtensions}
    ${icon('shuffle', 'fa-random', t('toolbar.shuffle'), 'gallery:showExample')}
    ${icon('mutator', `fa-dice ${hidden}`, t('toolbar.random'), 'editor: randomize')}
    ${state.serverURL === null ? '' : icon('share', `fa-upload ${hidden}`, t('toolbar.upload'), 'gallery:shareSketch')}
    ${toggleInfo}
  </div>`
}
