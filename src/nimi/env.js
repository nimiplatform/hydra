import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  isNimiSlotReady,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
} from '@nimiplatform/app-shell'

export const SYNTH_SLOT_ID = 'synth'

export { isNimiConnectionRequiredResult, isNimiSlotReady, NIMI_CONNECTION_REQUIRED_REASON_CODE }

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

export function isSynthSlotReady(shell = getActiveNimiShell()) {
  if (!shell || typeof shell.getSlotState !== 'function') return false
  return isNimiSlotReady(shell.getSlotState(SYNTH_SLOT_ID))
}

export function isZhLocale(state) {
  const selected =
    state?.translation?.selectedLanguage ||
    (typeof navigator !== 'undefined' ? navigator.language : 'en') ||
    'en'
  return String(selected).toLowerCase().startsWith('zh')
}
