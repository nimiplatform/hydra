import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
} from '@nimiplatform/app-shell'

export const SYNTH_SLOT_ID = 'synth'

export { isNimiConnectionRequiredResult, NIMI_CONNECTION_REQUIRED_REASON_CODE }

let customRequireRuntime = null
let customWaitForShell = null
let customGetShell = null

/** Test seam to override `requireNimiRuntime` without touching DOM globals. */
export function setRequireRuntimeOverride(fn) {
  customRequireRuntime = fn
}

/** Test seam to override `getNimiShell` / `waitForNimiShell` in unit tests. */
export function setNimiShellOverrides(overrides) {
  customGetShell = overrides?.getNimiShell ?? null
  customWaitForShell = overrides?.waitForNimiShell ?? null
}

export function resetNimiOverrides() {
  customRequireRuntime = null
  customWaitForShell = null
  customGetShell = null
}

export function getActiveNimiShell() {
  return customGetShell ? customGetShell() : getNimiShell()
}

export async function waitForActiveNimiShell(options) {
  return customWaitForShell ? customWaitForShell(options) : waitForNimiShell(options)
}

export async function guardNimiRuntime(options) {
  const fn = customRequireRuntime ?? requireNimiRuntime
  return fn(options)
}

export function isBlockedNimiResult(result) {
  return Boolean(result && !result.ok && isNimiConnectionRequiredResult(result))
}

export function isZhLocale(state) {
  const selected =
    state?.translation?.selectedLanguage ||
    (typeof navigator !== 'undefined' ? navigator.language : 'en') ||
    'en'
  return String(selected).toLowerCase().startsWith('zh')
}

export function formatConnectionRequiredMessage(reason, { feature, slotId, zh } = {}) {
  if (reason === 'slot-unconfigured' || reason === 'slot-blocked') {
    const slot = slotId || SYNTH_SLOT_ID
    return zh
      ? `请先在 Nimi Center 中为「${slot}」槽位选择可用模型后再运行${feature ? `「${feature}」` : ''}。`
      : `Select an available model for the "${slot}" slot in Nimi Center before running ${feature || 'this AI action'}.`
  }
  if (reason === 'revoked') {
    return zh
      ? 'Nimi PC 授权已撤销或暂停，请重新连接 Nimi PC 后继续。'
      : 'Your Nimi PC authorization was revoked or paused. Reconnect your Nimi PC to continue.'
  }
  return zh
    ? `使用${feature ? `「${feature}」` : '该功能'}需要先连接你的 Nimi PC。`
    : `Connect your Nimi PC in Nimi Center to use ${feature || 'this feature'}.`
}
