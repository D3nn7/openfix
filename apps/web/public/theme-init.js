try {
  var stored = localStorage.getItem('openfix-theme');
  var dark =
    stored === 'light'
      ? false
      : stored === 'system'
        ? matchMedia('(prefers-color-scheme: dark)').matches
        : true;
  document.documentElement.classList.toggle('dark', dark);
} catch (error) {
  void error;
}
