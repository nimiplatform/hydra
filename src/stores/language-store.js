import i18next from 'i18next'
import i18nextBrowserLanguageDetector from 'i18next-browser-languagedetector'

import languageResources from './text-elements.js'

i18next
  .use(i18nextBrowserLanguageDetector)
  .init({
    debug: false,
    fallbackLng: 'en',
    partialBundledLanguages: true,
    resources: languageResources,
  })

export default function store(state, emitter) {
  const languages = {}

  const searchParams = new URLSearchParams(window.location.search)
  const lang = searchParams.get('l10n-lang')
  const path = searchParams.get('l10n-url')

  if (lang !== null && path !== null) {
    loadLanguageFromURL(lang, path)
  }

  updateAvailableLanguages()

  emitter.on('set language', (nextLang) => {
    i18next.changeLanguage(nextLang, () => {
      state.translation.selectedLanguage = nextLang
      state.translation.textDirection = nextLang === 'ar' ? 'rtl' : 'ltr'
      emitter.emit('render')
      emitter.emit('language: changed', nextLang)
    })
  })

  function updateAvailableLanguages() {
    Object.keys(languageResources).forEach((key) => {
      const k = key.split('-')[0]
      languages[k] = i18next.getFixedT(k)('language-name')
    })

    state.translation = {
      t: i18next.t.bind(i18next),
      languages,
      selectedLanguage: i18next.language,
      textDirection: i18next.language === 'ar' ? 'rtl' : 'ltr',
    }
  }

  function loadLanguageFromURL(targetLang = 'es', urlPath) {
    fetch(urlPath)
      .then((res) => {
        if (!res.ok) {
          return res.text().then((text) => {
            throw new Error(text)
          })
        }
        return res.json()
      })
      .then((json) => {
        window.i18n = i18next
        const k = targetLang.split('-')[0]
        i18next.addResourceBundle(k, 'translation', json)
        updateAvailableLanguages()
        emitter.emit('render')
      })
      .catch(() => {
        // Ignore optional remote l10n fetch failure when offline.
      })
  }
}
