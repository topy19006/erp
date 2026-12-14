;(function () {
  try {
    var raw = localStorage.getItem('allam-erp-ui-prefs')
    var prefs = raw ? JSON.parse(raw) : {}
    var mode =
      prefs.theme === 'dark' || prefs.theme === 'light' || prefs.theme === 'system'
        ? prefs.theme
        : 'light'
    var resolved =
      mode === 'system'
        ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : mode
    var density = prefs.density === 'compact' ? 'compact' : 'comfortable'
    document.documentElement.setAttribute('data-theme', resolved)
    document.documentElement.setAttribute('data-density', density)
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light')
    document.documentElement.setAttribute('data-density', 'comfortable')
  }
})()
