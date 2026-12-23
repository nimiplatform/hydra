import html from 'choo/html'

export default function toolbar(state, emit) {
  const hosted = import.meta.env.MODE === 'web-release'
  const editorOnly = state.previewUnavailable
  const codeOnly = hosted || editorOnly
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
  const micActive = state.audioInputMode === 'microphone'
  const camActive = Boolean(state.cameraEnabled)
  const isZh = String(state.translation.selectedLanguage || '').toLowerCase().startsWith('zh')

  const micTitle = micActive ? t('toolbar.mic-active') : t('toolbar.mic-synthetic')
  const camTitle = camActive ? t('toolbar.cam-active') : t('toolbar.cam-off')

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
    ${editorOnly ? '' : icon('run', `fa-play-circle ${hidden}`, t('toolbar.run'), 'editor: eval all')}
    ${icon('clear', `fa fa-trash ${hidden}`, t(editorOnly ? 'toolbar.clear-code' : 'toolbar.clear'), 'clear all')}
    ${codeOnly ? '' : icon(
      'mic-input',
      `${micActive ? 'fa-microphone icon-media-active' : 'fa-microphone-slash'} ${hidden}`,
      micTitle,
      'media: toggle microphone'
    )}
    ${codeOnly ? '' : icon(
      'cam-input',
      `${camActive ? 'fa-video icon-media-active' : 'fa-video-slash'} ${hidden}`,
      camTitle,
      'media: toggle camera'
    )}
    ${icon('screencap', `${codeOnly ? 'fa-download' : 'fa-camera'} ${hidden}`, t(codeOnly ? 'toolbar.save-code' : 'toolbar.screencap'), 'screencap')}
    ${codeOnly ? '' : toggleExtensions}
    ${icon('shuffle', 'fa-random', t('toolbar.shuffle'), 'gallery:showExample')}
    ${editorOnly ? '' : icon('mutator', `fa-dice ${hidden}`, t('toolbar.random'), 'editor: randomize')}
    ${editorOnly || state.serverURL === null ? '' : icon('share', `fa-upload ${hidden}`, t('toolbar.upload'), 'gallery:shareSketch')}
    ${toggleInfo}
  </div>`
}
