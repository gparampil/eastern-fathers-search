/* Theme switch: Auto -> Light -> Dark -> Auto. Stored in localStorage "efs-theme"; absent = Auto. */
(function () {
  var KEY = 'efs-theme', order = ['auto', 'light', 'dark'];
  var label = { auto: 'Auto', light: 'Light', dark: 'Dark' };
  var svgOpen = '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true" focusable="false">';
  var icon = {
    light: svgOpen + '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
    dark: svgOpen + '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
    auto: svgOpen + '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>'
  };
  function get() { try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch (e) { return 'auto'; } }
  function apply(mode) {
    var root = document.documentElement;
    if (mode === 'auto') delete root.dataset.theme; else root.dataset.theme = mode;
    var text = 'Colour theme: ' + label[mode];
    Array.prototype.forEach.call(document.querySelectorAll('[data-theme-btn]'), function (b) {
      b.innerHTML = icon[mode];
      b.setAttribute('aria-label', text);
      b.setAttribute('title', text);
    });
  }
  function store(mode) {
    try { if (mode === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, mode); } catch (e) {}
  }
  apply(get());
  Array.prototype.forEach.call(document.querySelectorAll('[data-theme-btn]'), function (b) {
    b.addEventListener('click', function () {
      var next = order[(order.indexOf(get()) + 1) % order.length];
      store(next); apply(next);
    });
  });
})();
