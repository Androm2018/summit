// Night mode switch. Loaded in <head> so the saved choice applies before the page paints.
// The light theme stays the default; night mode is only on when the visitor picks it.
(function () {
  var KEY = 'summit_theme';
  var root = document.documentElement;
  function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function apply(t) {
    if (t === 'night') root.setAttribute('data-theme', 'night'); else root.removeAttribute('data-theme');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'night' ? '#0E1517' : (meta.getAttribute('data-light') || '#F2F3EC'));
  }
  apply(saved());

  var MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/></svg>';
  var SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';

  function label(btn) {
    var night = root.getAttribute('data-theme') === 'night';
    btn.innerHTML = night ? SUN : MOON;
    btn.setAttribute('aria-label', night ? 'Switch to day mode' : 'Switch to night mode');
    btn.setAttribute('title', night ? 'Day mode' : 'Night mode');
    btn.setAttribute('aria-pressed', night ? 'true' : 'false');
  }

  function makeButton(floating) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-toggle' + (floating ? ' floating' : '');
    label(b);
    b.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'night' ? 'day' : 'night';
      try { localStorage.setItem(KEY, next); } catch (e) {}
      apply(next);
      document.querySelectorAll('.theme-toggle').forEach(label);
    });
    return b;
  }

  function mount() {
    var navs = document.querySelectorAll('#landing .nav-links, .p-nav-links, body > nav .nav-links');
    if (!navs.length) navs = document.querySelectorAll('body > nav > div:last-child');
    if (navs.length) navs.forEach(function (n) { n.insertBefore(makeButton(false), n.firstChild); });
    // The signed-in app puts the switch in each page header; pages with no nav get a small floating one.
    var heads = document.querySelectorAll('#app .page-header');
    if (heads.length) heads.forEach(function (h) { h.appendChild(makeButton(false)); });
    else if (!navs.length) document.body.appendChild(makeButton(true));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();

// Keyboard support for clickable non-button elements (role="button")
document.addEventListener('keydown', e => {
  const el = e.target;
  if (!(el instanceof HTMLElement) || el.getAttribute('role') !== 'button' || el.tagName === 'BUTTON') return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
});
