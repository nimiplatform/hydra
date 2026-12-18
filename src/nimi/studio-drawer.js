import './nimi-studio.css'
import { formatConnectionRequiredMessage, isZhLocale, SYNTH_SLOT_ID } from './env.js'
import { patchLibrary } from './patch-library.js'
import {
  abortAllSynthStreams,
  streamExplainHydraPatch,
  streamGenerateHydraPatch,
  streamRemixHydraPatch,
} from './synth-ai.js'

const GENERATE_PRESETS_EN = [
  'Cyberpunk neon rain ripples pulsing gently',
  'Liquid chrome 6-fold kaleidoscope tunnel',
  'Warm analog VHS sunset horizontal waves',
  'Audio-reactive fractal geometric pulse (a.fft)',
]

const GENERATE_PRESETS_ZH = [
  '赛博朋克霓虹雨波纹轻柔脉动',
  '液态铬金属六瓣万花筒光隧道',
  '复古模拟 VHS 落日水平扫描波浪',
  '音频响应分形几何律动 (a.fft)',
]

const REMIX_PRESETS_EN = [
  'Slower dreamy pastel palette',
  'Add kaleidoscope + feedback trail',
  'Make audio-reactive with a.fft[0]',
  'High-contrast glitch pixelation',
]

const REMIX_PRESETS_ZH = [
  '放慢节奏并切换柔和粉彩色调',
  '加入万花筒对称与画面反馈拖尾',
  '改造成 a.fft[0] 音频响应效果',
  '增强高对比像素故障风',
]

function formatTimestamp(iso) {
  if (!iso) return ''
  try {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

export function isEditableElement(target) {
  if (!target || typeof target !== 'object') return false
  const tag = String(target.tagName || '').toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable)
}

/**
 * Installs strict keyboard shortcut isolation on the Nimi studio drawer so
 * typing or pressing Hydra shortcuts (e.g. Ctrl+Shift+Enter) inside the drawer
 * never leaks to CodeMirror or document-level Hydra listeners.
 */
export function attachDrawerKeyboardIsolation(drawerElement, { onEscape, onPromptSubmit } = {}) {
  const handleKeyDown = (event) => {
    event.stopPropagation()

    if (event.key === 'Escape') {
      event.preventDefault()
      onEscape?.()
      return
    }

    // Inside the AI prompt textarea, Ctrl+Enter / Cmd+Enter (without Shift) submits the prompt.
    // Ctrl+Shift+Enter is explicitly prevented from leaking to Hydra's global eval shortcut.
    if (
      event.target &&
      event.target.dataset?.nimiRole === 'ai-prompt' &&
      event.key === 'Enter' &&
      (event.ctrlKey || event.metaKey)
    ) {
      event.preventDefault()
      if (!event.shiftKey) {
        onPromptSubmit?.()
      }
    }
  }

  const stopBubble = (event) => {
    event.stopPropagation()
  }

  drawerElement.addEventListener('keydown', handleKeyDown)
  drawerElement.addEventListener('keyup', stopBubble)
  drawerElement.addEventListener('keypress', stopBubble)

  return () => {
    drawerElement.removeEventListener('keydown', handleKeyDown)
    drawerElement.removeEventListener('keyup', stopBubble)
    drawerElement.removeEventListener('keypress', stopBubble)
  }
}

export function mountNimiStudioDrawer({ container, state, emitter, library = patchLibrary }) {
  library.start()

  let open = Boolean(state?.nimiDrawerOpen)
  let activeTab = state?.nimiDrawerTab === 'library' ? 'library' : 'ai'
  let aiMode = 'generate' // 'generate' | 'remix' | 'explain'
  let streaming = false
  let currentAbortController = null
  let generatedCode = ''
  let explanationText = ''
  let aiStatus = { kind: 'hidden', text: '' }
  let libraryStatus = { kind: 'hidden', text: '' }
  let librarySnapshot = library.getSnapshot()

  const getZh = () => isZhLocale(state)

  function getActiveEditorCode() {
    const editor = state?.editor?.editor
    if (!editor || typeof editor.getValue !== 'function') return ''
    return String(editor.getValue() || '')
  }

  function applyCodeLive(code) {
    const clean = String(code || '').trim()
    if (!clean) return
    emitter.emit('editor: apply and run code', clean)
  }

  function insertCodeIntoEditor(code) {
    const clean = String(code || '').trim()
    if (!clean) return
    emitter.emit('editor: insert code', clean)
  }

  function loadCodeIntoEditorOnly(code) {
    const clean = String(code || '').trim()
    if (!clean) return
    emitter.emit('editor: load code', clean)
  }

  // ── Build persistent DOM skeleton (never destroys <nimi-model-pill> or inputs) ──

  container.innerHTML = ''

  const drawer = document.createElement('aside')
  drawer.className = 'nimi-studio-drawer is-closed'
  drawer.setAttribute('role', 'complementary')
  drawer.setAttribute('aria-label', 'Nimi AI Visual Patch Studio')
  drawer.dataset.nimiStudioDrawer = 'true'

  // Header
  const header = document.createElement('div')
  header.className = 'nimi-studio-header'

  const titleGroup = document.createElement('div')
  titleGroup.className = 'nimi-studio-title-group'
  const titleEl = document.createElement('h2')
  titleEl.className = 'nimi-studio-title'
  titleGroup.appendChild(titleEl)

  const tabBar = document.createElement('div')
  tabBar.className = 'nimi-studio-tabs'
  const aiTabBtn = document.createElement('button')
  aiTabBtn.type = 'button'
  aiTabBtn.className = 'nimi-studio-tab is-active'
  aiTabBtn.dataset.nimiTab = 'ai'
  const libTabBtn = document.createElement('button')
  libTabBtn.type = 'button'
  libTabBtn.className = 'nimi-studio-tab'
  libTabBtn.dataset.nimiTab = 'library'
  tabBar.append(aiTabBtn, libTabBtn)

  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'nimi-studio-close'
  closeBtn.textContent = '×'

  header.append(titleGroup, tabBar, closeBtn)

  const body = document.createElement('div')
  body.className = 'nimi-studio-body'

  // ── AI Panel ──────────────────────────────────────────────────────────────

  const aiPanel = document.createElement('section')
  aiPanel.className = 'nimi-studio-panel'
  aiPanel.dataset.nimiPanel = 'ai'

  // Model pill row (mounted ONCE)
  const modelRow = document.createElement('div')
  modelRow.className = 'nimi-model-row'
  const modelLabel = document.createElement('span')
  modelLabel.className = 'nimi-model-label'
  const modelPill = document.createElement('nimi-model-pill')
  modelPill.setAttribute('slot-id', SYNTH_SLOT_ID)
  modelRow.append(modelLabel, modelPill)

  // Mode selector
  const modeBar = document.createElement('div')
  modeBar.className = 'nimi-mode-bar'
  const modeGenBtn = document.createElement('button')
  modeGenBtn.type = 'button'
  modeGenBtn.className = 'nimi-mode-btn is-active'
  modeGenBtn.dataset.nimiMode = 'generate'
  const modeRemixBtn = document.createElement('button')
  modeRemixBtn.type = 'button'
  modeRemixBtn.className = 'nimi-mode-btn'
  modeRemixBtn.dataset.nimiMode = 'remix'
  const modeExplainBtn = document.createElement('button')
  modeExplainBtn.type = 'button'
  modeExplainBtn.className = 'nimi-mode-btn'
  modeExplainBtn.dataset.nimiMode = 'explain'
  modeBar.append(modeGenBtn, modeRemixBtn, modeExplainBtn)

  // Prompt input wrapper
  const promptWrap = document.createElement('div')
  const promptLabel = document.createElement('label')
  promptLabel.className = 'nimi-field-label'
  promptLabel.setAttribute('for', 'nimi-hydra-prompt')
  const promptInput = document.createElement('textarea')
  promptInput.id = 'nimi-hydra-prompt'
  promptInput.className = 'nimi-textarea'
  promptInput.rows = 3
  promptInput.dataset.nimiRole = 'ai-prompt'
  promptWrap.append(promptLabel, promptInput)

  // Quick vibe chips
  const chipRow = document.createElement('div')
  chipRow.className = 'nimi-chip-row'

  // Primary AI actions
  const aiActionRow = document.createElement('div')
  aiActionRow.className = 'nimi-action-row'
  const runAiBtn = document.createElement('button')
  runAiBtn.type = 'button'
  runAiBtn.className = 'nimi-btn nimi-btn-primary'
  runAiBtn.dataset.nimiAction = 'run-ai'
  const cancelAiBtn = document.createElement('button')
  cancelAiBtn.type = 'button'
  cancelAiBtn.className = 'nimi-btn nimi-btn-danger'
  cancelAiBtn.dataset.nimiAction = 'cancel-ai'
  cancelAiBtn.style.display = 'none'
  const shortcutHint = document.createElement('span')
  shortcutHint.className = 'nimi-shortcut-hint'
  aiActionRow.append(runAiBtn, cancelAiBtn, shortcutHint)

  const aiStatusBanner = document.createElement('div')
  aiStatusBanner.className = 'nimi-status-banner is-hidden'
  aiStatusBanner.setAttribute('role', 'status')

  // Code output box
  const codeOutputBox = document.createElement('div')
  codeOutputBox.className = 'nimi-output-box is-hidden'
  const codePre = document.createElement('pre')
  codePre.className = 'nimi-code-preview'
  const codeActions = document.createElement('div')
  codeActions.className = 'nimi-action-row'

  const applyRunBtn = document.createElement('button')
  applyRunBtn.type = 'button'
  applyRunBtn.className = 'nimi-btn nimi-btn-accent'
  applyRunBtn.dataset.nimiAction = 'apply-run-live'

  const insertBtn = document.createElement('button')
  insertBtn.type = 'button'
  insertBtn.className = 'nimi-btn'
  insertBtn.dataset.nimiAction = 'insert-code'

  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.className = 'nimi-btn'
  copyBtn.dataset.nimiAction = 'copy-code'

  const saveGeneratedBtn = document.createElement('button')
  saveGeneratedBtn.type = 'button'
  saveGeneratedBtn.className = 'nimi-btn'
  saveGeneratedBtn.dataset.nimiAction = 'save-generated'

  codeActions.append(applyRunBtn, insertBtn, saveGeneratedBtn, copyBtn)
  codeOutputBox.append(codePre, codeActions)

  // Explain output box
  const explainOutputBox = document.createElement('div')
  explainOutputBox.className = 'nimi-output-box is-hidden'
  const explainPre = document.createElement('div')
  explainPre.className = 'nimi-explain-preview'
  explainOutputBox.append(explainPre)

  aiPanel.append(
    modelRow,
    modeBar,
    promptWrap,
    chipRow,
    aiActionRow,
    aiStatusBanner,
    codeOutputBox,
    explainOutputBox
  )

  // ── Patch Library Panel ───────────────────────────────────────────────────

  const libraryPanel = document.createElement('section')
  libraryPanel.className = 'nimi-studio-panel is-hidden'
  libraryPanel.dataset.nimiPanel = 'library'

  // Save active patch form
  const saveForm = document.createElement('div')
  saveForm.className = 'nimi-save-form'
  const saveLabel = document.createElement('label')
  saveLabel.className = 'nimi-field-label'
  saveLabel.setAttribute('for', 'nimi-patch-name-input')
  const patchNameInput = document.createElement('input')
  patchNameInput.id = 'nimi-patch-name-input'
  patchNameInput.type = 'text'
  patchNameInput.className = 'nimi-input'
  patchNameInput.maxLength = 80
  const saveButtons = document.createElement('div')
  saveButtons.className = 'nimi-action-row'
  const savePcBtn = document.createElement('button')
  savePcBtn.type = 'button'
  savePcBtn.className = 'nimi-btn nimi-btn-primary'
  savePcBtn.dataset.nimiAction = 'save-pc-patch'
  const saveGuestBtn = document.createElement('button')
  saveGuestBtn.type = 'button'
  saveGuestBtn.className = 'nimi-btn'
  saveGuestBtn.dataset.nimiAction = 'save-guest-patch'
  saveButtons.append(savePcBtn, saveGuestBtn)
  saveForm.append(saveLabel, patchNameInput, saveButtons)

  const libStatusBanner = document.createElement('div')
  libStatusBanner.className = 'nimi-status-banner is-hidden'
  libStatusBanner.setAttribute('role', 'status')

  // Guest import prompt (shown explicitly once when connected with non-empty guest drafts)
  const importPrompt = document.createElement('div')
  importPrompt.className = 'nimi-import-prompt is-hidden'
  const importText = document.createElement('div')
  importText.className = 'nimi-library-meta'
  importText.style.color = '#d5fff9'
  const importActions = document.createElement('div')
  importActions.className = 'nimi-action-row'
  const importConfirmBtn = document.createElement('button')
  importConfirmBtn.type = 'button'
  importConfirmBtn.className = 'nimi-btn nimi-btn-accent'
  const importDismissBtn = document.createElement('button')
  importDismissBtn.type = 'button'
  importDismissBtn.className = 'nimi-btn'
  importActions.append(importConfirmBtn, importDismissBtn)
  importPrompt.append(importText, importActions)

  // Nimi PC Library section
  const pcSection = document.createElement('div')
  pcSection.className = 'nimi-library-section'
  const pcHeader = document.createElement('div')
  pcHeader.className = 'nimi-library-section-header'
  const pcTitle = document.createElement('span')
  pcTitle.className = 'nimi-library-section-title'
  const pcActionBtn = document.createElement('button')
  pcActionBtn.type = 'button'
  pcActionBtn.className = 'nimi-btn'
  pcActionBtn.style.padding = '4px 9px'
  pcActionBtn.style.fontSize = '11px'
  pcHeader.append(pcTitle, pcActionBtn)
  const pcMeta = document.createElement('div')
  pcMeta.className = 'nimi-library-meta'
  const pcList = document.createElement('div')
  pcList.className = 'nimi-patch-list'
  pcSection.append(pcHeader, pcMeta, pcList)

  // Guest Local Drafts section
  const guestSection = document.createElement('div')
  guestSection.className = 'nimi-library-section'
  const guestHeader = document.createElement('div')
  guestHeader.className = 'nimi-library-section-header'
  const guestTitle = document.createElement('span')
  guestTitle.className = 'nimi-library-section-title'
  const guestMeta = document.createElement('div')
  guestMeta.className = 'nimi-library-meta'
  guestHeader.append(guestTitle)
  const guestList = document.createElement('div')
  guestList.className = 'nimi-patch-list'
  guestSection.append(guestHeader, guestMeta, guestList)

  libraryPanel.append(saveForm, libStatusBanner, importPrompt, pcSection, guestSection)

  body.append(aiPanel, libraryPanel)
  drawer.append(header, body)
  container.appendChild(drawer)

  // ── UI Rendering Helpers ──────────────────────────────────────────────────

  function setAiStatus(kind, text) {
    aiStatus = { kind, text }
    renderAiStatus()
  }

  function setLibraryStatus(kind, text) {
    libraryStatus = { kind, text }
    renderLibraryStatus()
  }

  function renderAiStatus() {
    aiStatusBanner.className = `nimi-status-banner ${aiStatus.kind === 'hidden' ? 'is-hidden' : `is-${aiStatus.kind}`}`
    aiStatusBanner.textContent = aiStatus.text || ''
  }

  function renderLibraryStatus() {
    libStatusBanner.className = `nimi-status-banner ${libraryStatus.kind === 'hidden' ? 'is-hidden' : `is-${libraryStatus.kind}`}`
    libStatusBanner.textContent = libraryStatus.text || ''
  }

  function renderChips() {
    const zh = getZh()
    chipRow.innerHTML = ''
    if (aiMode === 'explain') {
      chipRow.style.display = 'none'
      return
    }
    chipRow.style.display = 'flex'
    const presets =
      aiMode === 'generate'
        ? zh
          ? GENERATE_PRESETS_ZH
          : GENERATE_PRESETS_EN
        : zh
          ? REMIX_PRESETS_ZH
          : REMIX_PRESETS_EN

    for (const preset of presets) {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.className = 'nimi-chip'
      chip.textContent = preset
      chip.addEventListener('click', () => {
        promptInput.value = preset
        promptInput.focus()
      })
      chipRow.appendChild(chip)
    }
  }

  function renderPatchList(listEl, patches, scopeKind) {
    const zh = getZh()
    listEl.innerHTML = ''

    if (!patches || patches.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'nimi-empty-hint'
      if (scopeKind === 'pc') {
        empty.textContent = librarySnapshot.connected
          ? zh
            ? 'Nimi PC 补丁库暂无补丁。点击上方「保存到 Nimi PC」即可存储当前补丁。'
            : 'No patches saved on your Nimi PC yet. Save your active Hydra code above.'
          : zh
            ? '连接 Nimi PC 后可查看、保存与跨会话管理你的托管补丁库。'
            : 'Connect your Nimi PC to view and save patches in managed Nimi PC storage.'
      } else {
        empty.textContent = zh
          ? '暂无本地访客草稿。可在未登录时随时保存到浏览器本地。'
          : 'No local guest drafts yet. Save quick drafts locally anytime without signing in.'
      }
      listEl.appendChild(empty)
      return
    }

    for (const patch of patches) {
      const card = document.createElement('div')
      card.className = 'nimi-patch-card'

      const top = document.createElement('div')
      top.className = 'nimi-patch-card-top'
      const nameEl = document.createElement('span')
      nameEl.className = 'nimi-patch-name'
      nameEl.textContent = patch.name
      const dateEl = document.createElement('span')
      dateEl.className = 'nimi-patch-date'
      dateEl.textContent = formatTimestamp(patch.updatedAt)
      top.append(nameEl, dateEl)

      const snippet = document.createElement('pre')
      snippet.className = 'nimi-patch-snippet'
      snippet.textContent = patch.code

      const actions = document.createElement('div')
      actions.className = 'nimi-patch-card-actions'

      const runBtn = document.createElement('button')
      runBtn.type = 'button'
      runBtn.className = 'nimi-btn nimi-btn-accent'
      runBtn.textContent = zh ? '加载并运行' : 'Load & Run'
      runBtn.addEventListener('click', () => {
        applyCodeLive(patch.code)
        patchNameInput.value = patch.name
      })

      const loadOnlyBtn = document.createElement('button')
      loadOnlyBtn.type = 'button'
      loadOnlyBtn.className = 'nimi-btn'
      loadOnlyBtn.textContent = zh ? '仅载入代码' : 'Load Code'
      loadOnlyBtn.addEventListener('click', () => {
        loadCodeIntoEditorOnly(patch.code)
        patchNameInput.value = patch.name
      })

      const delBtn = document.createElement('button')
      delBtn.type = 'button'
      delBtn.className = 'nimi-btn nimi-btn-danger'
      delBtn.textContent = zh ? '删除' : 'Delete'
      delBtn.addEventListener('click', async () => {
        if (scopeKind === 'pc') {
          const res = await library.deletePcPatch(patch.id)
          if (res.status === 'connection-required') {
            setLibraryStatus(
              'info',
              formatConnectionRequiredMessage(res.reason, {
                feature: zh ? '删除 Nimi PC 补丁' : 'deleting Nimi PC patches',
                zh,
              })
            )
          } else if (res.status === 'error') {
            setLibraryStatus('error', res.message)
          } else {
            setLibraryStatus('info', zh ? `已从 Nimi PC 删除「${patch.name}」。` : `Deleted "${patch.name}" from Nimi PC.`)
          }
        } else {
          library.deleteGuestPatch(patch.id)
          setLibraryStatus('info', zh ? `已删除本地草稿「${patch.name}」。` : `Deleted local draft "${patch.name}".`)
        }
      })

      actions.append(runBtn, loadOnlyBtn, delBtn)
      card.append(top, snippet, actions)
      listEl.appendChild(card)
    }
  }

  function renderUI() {
    const zh = getZh()

    drawer.classList.toggle('is-closed', !open)
    titleEl.textContent = zh ? 'Nimi 补丁工作室' : 'Nimi Patch Studio'
    aiTabBtn.textContent = zh ? 'AI 导演' : 'AI Director'
    libTabBtn.textContent = zh ? '补丁库' : 'Patch Library'
    closeBtn.setAttribute('aria-label', zh ? '关闭面板' : 'Close panel')

    aiTabBtn.classList.toggle('is-active', activeTab === 'ai')
    libTabBtn.classList.toggle('is-active', activeTab === 'library')
    aiPanel.classList.toggle('is-hidden', activeTab !== 'ai')
    libraryPanel.classList.toggle('is-hidden', activeTab !== 'library')

    // AI panel labels
    modelLabel.textContent = zh ? '视觉补丁模型 (synth)' : 'Synth Model (synth)'
    modeGenBtn.textContent = zh ? '生成补丁' : 'Generate'
    modeRemixBtn.textContent = zh ? '混音当前' : 'Remix Current'
    modeExplainBtn.textContent = zh ? '逐行解析' : 'Explain Patch'

    modeGenBtn.classList.toggle('is-active', aiMode === 'generate')
    modeRemixBtn.classList.toggle('is-active', aiMode === 'remix')
    modeExplainBtn.classList.toggle('is-active', aiMode === 'explain')

    if (aiMode === 'explain') {
      promptWrap.style.display = 'none'
    } else {
      promptWrap.style.display = 'block'
      promptLabel.textContent =
        aiMode === 'generate'
          ? zh
            ? '描述画面氛围或音乐情绪'
            : 'Describe a visual vibe or music mood'
          : zh
            ? '输入混音/变异方向（可选，将读取当前编辑器代码）'
            : 'Remix direction (optional — reads active editor code)'
      promptInput.placeholder =
        aiMode === 'generate'
          ? zh
            ? '例如：赛博朋克霓虹雨波纹轻柔脉动，带一点紫色反馈'
            : 'e.g. cyberpunk neon rain ripples pulsing gently with violet feedback'
          : zh
            ? '例如：加入 6 瓣万花筒对称，并让频率随音频 a.fft[0] 律动'
            : 'e.g. add 6-sided kaleidoscope and make it pulse with a.fft[0]'
    }

    renderChips()

    if (streaming) {
      runAiBtn.disabled = true
      runAiBtn.textContent = zh ? '流式生成中…' : 'Streaming…'
      cancelAiBtn.style.display = 'inline-flex'
      cancelAiBtn.textContent = zh ? '取消' : 'Cancel'
    } else {
      runAiBtn.disabled = false
      cancelAiBtn.style.display = 'none'
      runAiBtn.textContent =
        aiMode === 'generate'
          ? zh
            ? '生成 Hydra 补丁'
            : 'Generate Patch'
          : aiMode === 'remix'
            ? zh
              ? '混音当前补丁'
              : 'Remix Current Patch'
            : zh
              ? '逐行解析当前补丁'
              : 'Explain Current Patch'
    }

    shortcutHint.textContent =
      aiMode === 'explain'
        ? zh
          ? '读取当前编辑器全部代码'
          : 'Reads active editor code'
        : zh
          ? 'Ctrl+Enter 提交（不会触发 Hydra 运行）'
          : 'Ctrl+Enter to submit (isolated from Hydra)'

    // Outputs
    const showCodeOutput = Boolean(generatedCode) && aiMode !== 'explain'
    codeOutputBox.classList.toggle('is-hidden', !showCodeOutput)
    if (showCodeOutput) {
      codePre.textContent = generatedCode
    }
    applyRunBtn.textContent = zh ? '应用并实时运行' : 'Apply & Run Live'
    insertBtn.textContent = zh ? '插入到编辑器' : 'Insert'
    saveGeneratedBtn.textContent = zh ? '存到补丁库' : 'Save Patch'
    copyBtn.textContent = zh ? '复制' : 'Copy'
    applyRunBtn.disabled = streaming || !generatedCode.trim()
    insertBtn.disabled = streaming || !generatedCode.trim()
    saveGeneratedBtn.disabled = streaming || !generatedCode.trim()

    const showExplainOutput = Boolean(explanationText) && aiMode === 'explain'
    explainOutputBox.classList.toggle('is-hidden', !showExplainOutput)
    if (showExplainOutput) {
      explainPre.textContent = explanationText
    }

    renderAiStatus()

    // Patch library labels
    saveLabel.textContent = zh ? '保存当前编辑器补丁' : 'Save active editor patch'
    patchNameInput.placeholder = zh ? '给视觉补丁起个名字…' : 'Name this visual patch…'
    savePcBtn.textContent =
      librarySnapshot.syncState === 'saving'
        ? zh
          ? '写入 Nimi PC 中…'
          : 'Saving to Nimi PC…'
        : zh
          ? '保存到 Nimi PC'
          : 'Save to Nimi PC'
    savePcBtn.disabled = librarySnapshot.syncState === 'saving'
    saveGuestBtn.textContent = zh ? '存为本地访客草稿' : 'Save Guest Draft'

    // Guest import banner
    if (librarySnapshot.connected && librarySnapshot.pendingGuestImport) {
      const count = librarySnapshot.pendingGuestImport.guestCount
      importPrompt.classList.remove('is-hidden')
      importText.textContent = zh
        ? `检测到 ${count} 个本地访客草稿（与当前 Nimi PC 账号严格隔离）。是否将它们导入到你的 Nimi PC 补丁库？`
        : `You have ${count} local guest draft(s), kept isolated from your Nimi PC account. Import them into your Nimi PC library?`
      importConfirmBtn.textContent = zh ? '导入到 Nimi PC' : 'Import to Nimi PC'
      importDismissBtn.textContent = zh ? '保持分离' : 'Keep Separate'
    } else {
      importPrompt.classList.add('is-hidden')
    }

    // Nimi PC section header & meta
    pcTitle.textContent = zh
      ? `Nimi PC 补丁库 (${librarySnapshot.pcPatches.length})`
      : `Nimi PC Patch Library (${librarySnapshot.pcPatches.length})`
    pcActionBtn.textContent = librarySnapshot.connected
      ? zh
        ? '刷新'
        : 'Refresh'
      : zh
        ? '连接 Nimi PC'
        : 'Connect Nimi PC'

    if (librarySnapshot.connected) {
      const acct = librarySnapshot.accountLabel ? `${librarySnapshot.accountLabel} · ` : ''
      const synced = librarySnapshot.lastConfirmedAt
        ? zh
          ? `最近确认写入：${formatTimestamp(librarySnapshot.lastConfirmedAt)}`
          : `Last confirmed write: ${formatTimestamp(librarySnapshot.lastConfirmedAt)}`
        : zh
          ? '已连接至 Nimi PC 托管存储'
          : 'Connected to Nimi PC managed storage'
      pcMeta.textContent = `${acct}${synced}`
    } else {
      pcMeta.textContent = zh
        ? '当前处于访客预览模式（未连接 Nimi PC，补丁不会同步至电脑）。'
        : 'Guest Preview mode — not connected to Nimi PC. Drafts stay browser-only until saved to Nimi PC.'
    }

    guestTitle.textContent = zh
      ? `本地访客草稿 (${librarySnapshot.guestPatches.length})`
      : `Local Guest Drafts (${librarySnapshot.guestPatches.length})`
    guestMeta.textContent = zh
      ? '仅存储在当前浏览器 localStorage 中，与 Nimi PC 账号完全隔离。'
      : 'Stored only in browser localStorage — strictly isolated from Nimi PC storage.'

    renderPatchList(pcList, librarySnapshot.pcPatches, 'pc')
    renderPatchList(guestList, librarySnapshot.guestPatches, 'guest')
    renderLibraryStatus()
  }

  // ── AI Execution Flow ─────────────────────────────────────────────────────

  function cancelActiveAi() {
    if (currentAbortController) {
      currentAbortController.abort()
      currentAbortController = null
    }
    abortAllSynthStreams()
  }

  async function runAiAction() {
    if (streaming) return
    const zh = getZh()
    const controller = new AbortController()
    currentAbortController = controller
    streaming = true
    setAiStatus('hidden', '')

    if (aiMode === 'explain') {
      explanationText = ''
    } else {
      generatedCode = ''
    }
    renderUI()

    try {
      let result
      if (aiMode === 'generate') {
        result = await streamGenerateHydraPatch({
          vibe: promptInput.value,
          signal: controller.signal,
          zh,
          onDelta: (_delta, extracted) => {
            generatedCode = extracted
            codeOutputBox.classList.toggle('is-hidden', !generatedCode)
            codePre.textContent = generatedCode
          },
        })
      } else if (aiMode === 'remix') {
        result = await streamRemixHydraPatch({
          currentCode: getActiveEditorCode(),
          instruction: promptInput.value,
          signal: controller.signal,
          zh,
          onDelta: (_delta, extracted) => {
            generatedCode = extracted
            codeOutputBox.classList.toggle('is-hidden', !generatedCode)
            codePre.textContent = generatedCode
          },
        })
      } else {
        result = await streamExplainHydraPatch({
          currentCode: getActiveEditorCode(),
          signal: controller.signal,
          zh,
          onDelta: (_delta, fullText) => {
            explanationText = fullText
            explainOutputBox.classList.toggle('is-hidden', !explanationText)
            explainPre.textContent = explanationText
          },
        })
      }

      if (result.status === 'connection-required') {
        // Nimi Center drawer already opened by <nimi-shell>; show a calm inline hint, not an error toast.
        setAiStatus(
          'info',
          formatConnectionRequiredMessage(result.reason, {
            feature: zh ? 'AI 视觉补丁导演' : 'AI Visual Patch Director',
            slotId: SYNTH_SLOT_ID,
            zh,
          })
        )
      } else if (result.status === 'cancelled') {
        setAiStatus('warn', zh ? '已取消本次 AI 生成。' : 'AI generation cancelled.')
      } else if (result.status === 'error') {
        setAiStatus('error', result.message)
      } else if (result.status === 'completed') {
        if (aiMode === 'explain') {
          explanationText = result.explanation
          setAiStatus('hidden', '')
        } else {
          generatedCode = result.code
          if (result.warning) {
            setAiStatus(
              'warn',
              zh
                ? '已生成代码（未检测到典型 Hydra 原语，建议运行前检查）。'
                : 'Generated code ready (review before running — uncommon Hydra syntax detected).'
            )
          } else {
            setAiStatus(
              'info',
              zh
                ? '补丁已就绪，点击「应用并实时运行」立即在全屏 WebGL 画布预览。'
                : 'Patch ready! Click "Apply & Run Live" to evaluate immediately on the WebGL canvas.'
            )
          }
        }
      }
    } finally {
      if (currentAbortController === controller) {
        currentAbortController = null
      }
      streaming = false
      renderUI()
    }
  }

  // ── Event Listeners ───────────────────────────────────────────────────────

  closeBtn.addEventListener('click', () => {
    emitter.emit('nimi: set drawer', { open: false })
  })

  aiTabBtn.addEventListener('click', () => {
    emitter.emit('nimi: set drawer', { open: true, tab: 'ai' })
  })

  libTabBtn.addEventListener('click', () => {
    emitter.emit('nimi: set drawer', { open: true, tab: 'library' })
  })

  modeGenBtn.addEventListener('click', () => {
    if (streaming) return
    aiMode = 'generate'
    setAiStatus('hidden', '')
    renderUI()
  })

  modeRemixBtn.addEventListener('click', () => {
    if (streaming) return
    aiMode = 'remix'
    setAiStatus('hidden', '')
    renderUI()
  })

  modeExplainBtn.addEventListener('click', () => {
    if (streaming) return
    aiMode = 'explain'
    setAiStatus('hidden', '')
    renderUI()
  })

  runAiBtn.addEventListener('click', () => {
    void runAiAction()
  })

  cancelAiBtn.addEventListener('click', () => {
    cancelActiveAi()
  })

  applyRunBtn.addEventListener('click', () => {
    if (!generatedCode.trim()) return
    applyCodeLive(generatedCode)
    const zh = getZh()
    setAiStatus('info', zh ? '已应用并实时运行到画布！' : 'Applied and running live on the canvas!')
  })

  insertBtn.addEventListener('click', () => {
    if (!generatedCode.trim()) return
    insertCodeIntoEditor(generatedCode)
    const zh = getZh()
    setAiStatus('info', zh ? '已插入到 CodeMirror 编辑器。' : 'Inserted into CodeMirror editor.')
  })

  copyBtn.addEventListener('click', async () => {
    if (!generatedCode.trim()) return
    const zh = getZh()
    try {
      await navigator.clipboard.writeText(generatedCode)
      setAiStatus('info', zh ? '代码已复制到剪贴板。' : 'Copied patch code to clipboard.')
    } catch {
      setAiStatus('warn', zh ? '剪贴板不可用，请手动选择复制。' : 'Clipboard unavailable — copy from the preview box.')
    }
  })

  saveGeneratedBtn.addEventListener('click', () => {
    if (!generatedCode.trim()) return
    loadCodeIntoEditorOnly(generatedCode)
    const suggested = promptInput.value.trim().slice(0, 42) || 'AI Visual Patch'
    patchNameInput.value = suggested
    emitter.emit('nimi: set drawer', { open: true, tab: 'library' })
    patchNameInput.focus()
  })

  saveGuestBtn.addEventListener('click', () => {
    const zh = getZh()
    const code = getActiveEditorCode()
    const res = library.saveGuestPatch({
      name: patchNameInput.value.trim() || (zh ? '本地访客补丁' : 'Guest Patch'),
      code,
    })
    if (res.status === 'saved') {
      patchNameInput.value = ''
      setLibraryStatus(
        'info',
        zh
          ? `已保存为本地访客草稿「${res.patch.name}」（仅保存在浏览器本地）。`
          : `Saved local guest draft "${res.patch.name}" (browser only, not synced to Nimi PC).`
      )
    } else {
      setLibraryStatus('error', res.message)
    }
  })

  savePcBtn.addEventListener('click', async () => {
    const zh = getZh()
    const code = getActiveEditorCode()
    const res = await library.savePcPatch({
      name: patchNameInput.value.trim() || (zh ? 'Hydra 视觉补丁' : 'Hydra Patch'),
      code,
    })
    if (res.status === 'saved') {
      patchNameInput.value = ''
      setLibraryStatus(
        'info',
        zh ? `已确认保存「${res.patch.name}」到 Nimi PC。` : `Confirmed saved "${res.patch.name}" to Nimi PC.`
      )
    } else if (res.status === 'connection-required') {
      setLibraryStatus(
        'info',
        formatConnectionRequiredMessage(res.reason, {
          feature: zh ? '保存到 Nimi PC 补丁库' : 'saving to Nimi PC Patch Library',
          zh,
        })
      )
    } else {
      setLibraryStatus('error', res.message || (zh ? '保存失败。' : 'Save failed.'))
    }
  })

  pcActionBtn.addEventListener('click', async () => {
    const zh = getZh()
    const res = await library.connectAndRefreshPcLibrary({
      feature: zh ? 'Nimi PC 补丁库' : 'Nimi PC Patch Library',
    })
    if (res.status === 'connection-required') {
      setLibraryStatus(
        'info',
        formatConnectionRequiredMessage(res.reason, {
          feature: zh ? 'Nimi PC 补丁库' : 'Nimi PC Patch Library',
          zh,
        })
      )
    } else if (res.status === 'error') {
      setLibraryStatus('error', res.message)
    } else {
      setLibraryStatus('info', zh ? '已刷新 Nimi PC 补丁库。' : 'Refreshed Nimi PC Patch Library.')
    }
  })

  importConfirmBtn.addEventListener('click', async () => {
    const zh = getZh()
    const res = await library.importGuestPatchesToPc({ clearGuestAfterImport: false })
    if (res.status === 'imported') {
      setLibraryStatus(
        'info',
        zh
          ? `已将 ${res.importedCount} 个访客草稿导入至 Nimi PC 补丁库。`
          : `Imported ${res.importedCount} guest draft(s) into your Nimi PC library.`
      )
    } else if (res.status === 'connection-required') {
      setLibraryStatus(
        'info',
        formatConnectionRequiredMessage(res.reason, {
          feature: zh ? '导入访客草稿' : 'importing guest drafts',
          zh,
        })
      )
    } else if (res.status === 'error') {
      setLibraryStatus('error', res.message)
    }
  })

  importDismissBtn.addEventListener('click', () => {
    const zh = getZh()
    library.dismissGuestImport()
    setLibraryStatus(
      'info',
      zh ? '已保持本地草稿与 Nimi PC 补丁库分离。' : 'Kept local guest drafts separate from your Nimi PC library.'
    )
  })

  const detachKeyboardIsolation = attachDrawerKeyboardIsolation(drawer, {
    onEscape: () => emitter.emit('nimi: set drawer', { open: false }),
    onPromptSubmit: () => {
      void runAiAction()
    },
  })

  const unsubscribeLibrary = library.subscribe((snapshot) => {
    librarySnapshot = snapshot
    renderUI()
  })

  const onDrawerState = ({ open: nextOpen, tab: nextTab } = {}) => {
    if (typeof nextOpen === 'boolean') open = nextOpen
    if (nextTab === 'ai' || nextTab === 'library') activeTab = nextTab
    renderUI()
    if (open && activeTab === 'ai' && aiMode !== 'explain') {
      setTimeout(() => promptInput.focus(), 20)
    }
  }

  const onLanguageChanged = () => {
    renderUI()
  }

  emitter.on('nimi: drawer-state', onDrawerState)
  emitter.on('language: changed', onLanguageChanged)

  renderUI()

  return {
    drawer,
    destroy() {
      cancelActiveAi()
      detachKeyboardIsolation()
      unsubscribeLibrary()
      emitter.removeListener('nimi: drawer-state', onDrawerState)
      emitter.removeListener('language: changed', onLanguageChanged)
      container.innerHTML = ''
    },
  }
}
