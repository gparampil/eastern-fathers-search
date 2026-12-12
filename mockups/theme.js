/* Theme switch: Auto -> Light -> Dark -> Auto. Stored in localStorage "efs-theme"; absent = Auto. */
(function () {
  var KEY = 'efs-theme', order = ['auto', 'light', 'dark'];
  var label = { auto: 'Auto', light: 'Light', dark: 'Dark' };
  function get() { try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch (e) { return 'auto'; } }
  function apply(mode) {
    var root = document.documentElement;
    if (mode === 'auto') delete root.dataset.theme; else root.dataset.theme = mode;
    Array.prototype.forEach.call(document.querySelectorAll('[data-theme-btn]'), function (b) {
      b.textContent = label[mode];
      b.setAttribute('aria-label', 'Colour theme: ' + label[mode]);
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
