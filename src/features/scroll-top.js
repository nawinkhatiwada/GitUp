// Every page: a floating "scroll to top" button once you've scrolled down.
(() => {
  const G = globalThis.GitUp;
  const SHOW_AFTER = 400; // px scrolled

  let btn = null;
  let panel = null; // last scrolled inner panel; some GitHub views scroll one instead of the window
  let frame = 0;

  /** Big enough to be the page's main content, not a sidebar, menu or code block. */
  const isMainPanel = (el) =>
    el.clientHeight >= window.innerHeight * 0.5 && el.clientWidth >= window.innerWidth * 0.5;

  function update() {
    frame = 0;
    if (panel && !panel.isConnected) panel = null;
    btn?.classList.toggle('gitup-top--show', window.scrollY > SHOW_AFTER || (panel?.scrollTop || 0) > SHOW_AFTER);
  }

  function toTop() {
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    window.scrollTo({ top: 0, behavior });
    panel?.scrollTo({ top: 0, behavior });
  }

  function build() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gitup-top';
    b.dataset.gitup = '';
    b.title = 'Scroll to top';
    b.setAttribute('aria-label', 'Scroll to top');
    b.innerHTML = G.icons.arrowUp;
    b.addEventListener('click', toTop);
    return b;
  }

  // Scroll events don't bubble, so capture them to also hear inner panels.
  document.addEventListener(
    'scroll',
    (e) => {
      if (e.target instanceof Element && e.target !== panel && isMainPanel(e.target)) panel = e.target;
      if (!frame) frame = requestAnimationFrame(update);
    },
    { capture: true, passive: true }
  );

  G.scrollTop = {
    matches: () => true,
    run() {
      btn ||= build();
      if (!btn.isConnected) {
        // Pages restored from Turbo's cache hold a copy of the button without its click handler.
        document.querySelectorAll('.gitup-top').forEach((old) => old.remove());
        document.body.appendChild(btn);
      }
      update();
    },
  };
})();
