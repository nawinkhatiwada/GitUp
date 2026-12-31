// Repo pull request lists: hide bot PRs by default, with a "Bot PR"
// switch beside the Open/Closed tabs. It works by editing GitHub's own search
// query, so counts and pagination stay right.
// Loaded at document_start so a direct visit redirects before the list paints.
(() => {
  const G = globalThis.GitUp;
  const LIST_PATH = /^\/(?!orgs\/|users\/)[^/]+\/[^/]+\/pulls\/?$/;
  // GitHub has no "exclude every bot" search, so bots are listed by app name.
  const BOTS = ['dependabot', 'renovate', 'github-actions'];
  const EXCLUDE = BOTS.map((name) => `-author:app/${name}`);
  const DEFAULT_QUERY = 'is:pr state:open'; // what GitHub shows when the URL has no query
  const PREF = 'gitup:show-bot-prs';

  let showPref = false;
  function readPref() {
    try {
      showPref = localStorage.getItem(PREF) === '1';
    } catch {}
  }
  readPref();
  // The switch was used in another tab.
  window.addEventListener('storage', (e) => {
    if (e.key === PREF || e.key === null) readPref();
  });

  function savePref(show) {
    showPref = show;
    try {
      if (show) localStorage.setItem(PREF, '1');
      else localStorage.removeItem(PREF);
    } catch {}
  }

  /** Split a search on spaces, keeping quoted values (label:"help wanted") whole. */
  const tokens = (query) => query.match(/(?:"[^"]*"?|[^\s"])+/g) || [];
  const isExclusion = (token) => EXCLUDE.includes(token.toLowerCase());
  const currentTokens = () => tokens(new URLSearchParams(location.search).get('q') ?? DEFAULT_QUERY);

  /** URL of this list with bots hidden or shown; the rest of the search is kept. */
  function urlFor(list, show, path = location.pathname) {
    const rest = list.filter((t) => !isExclusion(t));
    const q = (show ? rest : [...rest, ...EXCLUDE]).join(' ');
    return `${path}?${new URLSearchParams({ q })}`;
  }

  /** Only the plain list is redirected; a typed search or filtered link is left alone. */
  function redirect() {
    if (showPref || location.search || !LIST_PATH.test(location.pathname)) return false;
    location.replace(urlFor(currentTokens(), false) + location.hash);
    return true;
  }

  // Links to the plain list, like the repo's "Pull requests" tab, would show it with bots and then
  // reload it without them. Point the link at the filtered list just before GitHub handles the click.
  window.addEventListener(
    'click',
    (e) => {
      const a = e.target.closest?.('a[href]');
      if (showPref || !a || a.origin !== location.origin || a.search || !LIST_PATH.test(a.pathname)) return;
      const href = a.getAttribute('href');
      a.setAttribute('href', urlFor(tokens(DEFAULT_QUERY), false, a.pathname) + a.hash);
      setTimeout(() => a.setAttribute('href', href)); // the switch may change before the next click
    },
    true
  );

  // ---- toggle --------------------------------------------------------------
  let btn = null;

  const isHiding = (list) => {
    const lower = list.map((t) => t.toLowerCase());
    return EXCLUDE.every((t) => lower.includes(t));
  };

  function build() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gitup-bots-btn';
    b.dataset.gitup = '';
    b.setAttribute('role', 'switch');
    b.title = `Show pull requests from ${BOTS.join(', ')}`;
    const track = document.createElement('span');
    track.className = 'gitup-bots-track';
    b.append('Bot PR', track);
    b.addEventListener('click', () => {
      const list = currentTokens();
      const show = isHiding(list);
      savePref(show);
      b.setAttribute('aria-checked', String(show)); // move right away; the page takes a moment to load
      location.assign(urlFor(list, show));
    });
    return b;
  }

  /** The "Closed" tab above the list: "Closed 12", or "12 Closed" in GitHub's older layout. */
  function closedTab() {
    const root = document.querySelector('main') || document.body;
    return [...root.querySelectorAll('a[href*="/pulls?"]')].find(
      (a) => /^\s*(?:[\d,.]+k?\s+)?closed/i.test(a.textContent) && a.getClientRects().length > 0
    );
  }

  G.prListBots = {
    matches: () => true, // also cleans up after leaving the list
    run() {
      if (redirect()) return;
      const list = currentTokens();
      // An explicit author already decides whether bots show, and adding
      // exclusions to an "a OR b" search would only apply to its last part.
      const applies =
        LIST_PATH.test(location.pathname) && !list.some((t) => /^author:/i.test(t) || /^OR$/i.test(t));
      const tab = applies ? closedTab() : null;

      // Pages restored from Turbo's cache hold a copy of the button without its click handler.
      for (const old of document.querySelectorAll('.gitup-bots-btn')) if (old !== btn || !tab) old.remove();
      if (!tab) return;

      btn ||= build();
      btn.setAttribute('aria-checked', String(!isHiding(list)));
      if (tab.nextElementSibling !== btn) tab.insertAdjacentElement('afterend', btn);
    },
  };

  // Back/forward can restore the page as it was left, with the switch already moved.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    readPref();
    btn?.setAttribute('aria-checked', String(!isHiding(currentTokens())));
  });

  redirect();
})();
