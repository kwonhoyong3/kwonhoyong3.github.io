// Shared behaviour: theme toggle (remembered, follows the OS until the visitor chooses), nav hairline on scroll.
(() => {
  const root = document.documentElement;
  const buttons = document.querySelectorAll('.theme-btn');
  // the "Dark mode" toggle button reports its state: pressed while the dark theme is on
  const showState = () => buttons.forEach(b => b.setAttribute('aria-pressed', String(root.dataset.theme === 'dark')));
  const announce = t => { showState(); document.dispatchEvent(new CustomEvent('hk-theme', { detail: t })); };
  const stored = () => { try { return localStorage.getItem('hk-theme'); } catch (e) { return null; } };
  const setTheme = t => {
    root.dataset.theme = t;
    try { localStorage.setItem('hk-theme', t); } catch (e) {}
    announce(t);
  };
  buttons.forEach(b => b.addEventListener('click', () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark')));
  showState();

  const dark = matchMedia('(prefers-color-scheme: dark)');
  dark.addEventListener('change', e => {
    if (stored()) return;
    const t = e.matches ? 'dark' : 'light';
    root.dataset.theme = t;
    announce(t);
  });

  const nav = document.querySelector('.nav');
  const onScroll = () => nav && nav.classList.toggle('scrolled', scrollY > 4);
  addEventListener('scroll', onScroll, { passive: true }); onScroll();
})();
