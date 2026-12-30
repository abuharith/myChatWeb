/* Set the theme before first paint (WP-L). Kept as a same-origin file so the
   production CSP does not need an inline-script exception. */
(function () {
  try {
    var key = 'voidlink:theme';
    var saved = localStorage.getItem(key);
    var choice =
      saved === 'light' || saved === 'dark' || saved === 'system' ? saved : null;
    if (!choice) {
      var used = false;
      for (var index = 0; index < localStorage.length; index += 1) {
        var name = localStorage.key(index);
        if (name && name.indexOf('voidlink:') === 0 && name !== key) {
          used = true;
          break;
        }
      }
      choice = used ? 'dark' : 'system';
    }
    var prefersDark =
      !window.matchMedia || window.matchMedia('(prefers-color-scheme: dark)').matches;
    var dark = choice === 'dark' || (choice === 'system' && prefersDark);
    var theme = dark ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#05030A' : '#F6F2FB');
    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', theme);
    var manifest = document.querySelector('link[rel="manifest"]');
    if (manifest) {
      manifest.setAttribute('href', dark ? '/manifest.webmanifest' : '/manifest-light.webmanifest');
    }
    var statusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (statusBar) statusBar.setAttribute('content', dark ? 'black' : 'default');
  } catch (error) {
    /* Keep the dark default from index.html. */
  }
})();
