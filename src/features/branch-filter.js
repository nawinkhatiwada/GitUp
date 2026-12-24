// /branches, /branches/all, /active and /stale: a "Filter by" menu next to the title (creator, last commit
// author, last update, prefix).
// GitHub pages this list 20 at a time, so filtering only the visible rows would
// miss most branches. On demand we load every page and show our own result list.
//  - branches + last commit author: the JSON behind the /branches/<view> page
//  - creator: "branch_creation" events from the repo's Activity page (git itself
//    doesn't record who created a branch; very old branches may be unknown).
//    Up to 60 requests in sequence, so only loaded once "Created by" is used.
//    (Activity's own actor filter comes back empty for branch creations.)
(() => {
  const G = globalThis.GitUp;
  const PAGE = /^\/([^/]+)\/([^/]+)\/branches(?:\/([^/]+))?\/?$/;
  const BATCH = 4; // branch pages requested at once
  const MAX_BRANCH_PAGES = 100; // 20 per page
  const MAX_ACTIVITY_PAGES = 60; // 30 per page
  const DAY = 24 * 60 * 60 * 1000;
  const UNKNOWN = '\u0000unknown'; // can't clash with a login or prefix
  const NO_PREFIX = '\u0000none';
  const LOAD_CREATORS = '\u0000load'; // menu action, never an active filter

  const UPDATED = [
    ['7', 'Last 7 days', (age) => age <= 7 * DAY],
    ['30', 'Last 30 days', (age) => age <= 30 * DAY],
    ['90', 'Last 90 days', (age) => age <= 90 * DAY],
    ['old', 'Older than 90 days', (age) => age > 90 * DAY],
  ];

  let st = null; // state for the repo being viewed
  /** Which branch list a view filters; null = no filter there. The overview covers every branch. */
  const listFor = (view) => (!view ? 'all' : ['all', 'active', 'stale'].includes(view) ? view : null);

  const newState = (repo) => ({
    repo,
    view: undefined, // last part of the path; undefined = overview
    list: 'all', // all | active | stale
    open: false, // menu open
    section: '', // filter whose choices are showing in the menu
    load: 0, // bumped to abandon a load in progress
    branches: [],
    creators: new Map(), // branch name -> login
    branchesReady: null, // promise for the branch list load
    loadingBranches: false,
    creatorState: 'none', // none | loading | done
    error: '',
    creatorError: '',
    truncated: false,
    filters: { creator: '', author: '', updated: '', prefix: '' },
  });

  // ---- data ----------------------------------------------------------------

  const getJson = (url) =>
    G.limit(async () => {
      const res = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store', // same URL as the HTML page: never let the JSON be cached for it
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()).payload;
    });

  async function loadBranches(s, stale) {
    const byName = new Map(); // a push while loading can shift a branch onto two pages
    for (let page = 1; page <= MAX_BRANCH_PAGES; page += BATCH) {
      const pages = await Promise.all(
        Array.from({ length: BATCH }, (_, i) => getJson(`${s.repo}/branches/${s.list}?page=${page + i}`))
      );
      if (stale()) return;
      for (const p of pages) for (const b of p.branches) if (!byName.has(b.name)) byName.set(b.name, b);
      s.branches = [...byName.values()];
      render();
      if (pages.some((p) => !p.has_more)) return;
    }
    s.truncated = true;
  }

  async function loadCreators(s, stale) {
    let after = '';
    for (let i = 0; i < MAX_ACTIVITY_PAGES; i++) {
      if (s.branches.every((b) => s.creators.has(b.name))) return;
      const { activityList: list } = await getJson(
        `${s.repo}/activity?activity_type=branch_creation${after && `&after=${encodeURIComponent(after)}`}`
      );
      if (stale()) return;
      // Newest first, so the first event per name is the current branch, not a deleted namesake.
      for (const { ref, pusher } of list.items) {
        const name = (ref || '').replace(/^refs\/heads\//, '');
        if (name && !s.creators.has(name)) s.creators.set(name, pusher?.login || null);
      }
      render();
      if (!list.hasNextPage || !list.endCursor) return;
      after = list.endCursor;
    }
  }

  async function load(s) {
    const id = ++s.load;
    const stale = () => s !== st || id !== s.load;
    Object.assign(s, { branches: [], creators: new Map(), creatorState: 'none', error: '', creatorError: '', truncated: false });
    s.loadingBranches = true;
    render();
    try {
      await loadBranches(s, stale);
    } catch {
      if (!stale()) s.error = 'Couldn’t load every branch. Reopen “Filter by” to retry.';
    }
    if (stale()) return;
    s.loadingBranches = false;
    render();
  }

  /** Load creators on first use of "Created by"; later uses reuse them. */
  async function ensureCreators(s) {
    if (s.creatorState !== 'none') return;
    const id = s.load;
    const stale = () => s !== st || id !== s.load;
    s.creatorState = 'loading';
    s.creatorError = '';
    render();
    await s.branchesReady; // the search for creators stops once every branch has one
    if (stale()) return;
    try {
      await loadCreators(s, stale);
      if (!stale()) s.creatorState = 'done';
    } catch {
      if (stale()) return;
      s.creatorState = 'none'; // picking again retries
      s.creatorError = 'Couldn’t load every creator. Choose “Load all creators” to retry.';
    }
    if (!stale()) render();
  }

  // ---- filtering -----------------------------------------------------------

  const creatorOf = (b) => st.creators.get(b.name) || UNKNOWN;
  const authorOf = (b) => b.author?.login || UNKNOWN;
  const prefixOf = (b) => (b.name.includes('/') ? b.name.slice(0, b.name.indexOf('/')) : NO_PREFIX);

  function matching(query) {
    const f = st.filters;
    const inAge = UPDATED.find(([v]) => v === f.updated)?.[2];
    return st.branches.filter(
      (b) =>
        (!f.creator || creatorOf(b) === f.creator) &&
        (!f.author || authorOf(b) === f.author) &&
        (!f.prefix || prefixOf(b) === f.prefix) &&
        (!inAge || inAge(Date.now() - Date.parse(b.authoredDate))) &&
        (!query || b.name.toLowerCase().includes(query))
    );
  }

  /** [value, label] pairs, A–Z; you, if present, at the top and "unknown" last. */
  function options(keyOf, unknownLabel) {
    const me = document.querySelector('meta[name="user-login"]')?.content;
    const rank = (k) => (k === UNKNOWN || k === NO_PREFIX ? 2 : k === me ? 0 : 1);
    return [...new Set(st.branches.map(keyOf))]
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
      .map((k) => [k, rank(k) === 2 ? unknownLabel : me && k === me ? `${k} (you)` : k]);
  }

  /** Until creators are loaded, offer the last commit authors: usually the same people. */
  function creatorOptions() {
    if (st.creatorState === 'done') return options(creatorOf, 'Unknown');
    const people = options(authorOf, '').filter(([k]) => k !== UNKNOWN);
    return st.creatorState === 'loading' ? people : [...people, [LOAD_CREATORS, 'Load all creators…']];
  }

  // ---- UI ------------------------------------------------------------------
  // Two parts: the button + menu beside the page title, and the active filters +
  // results below GitHub's search box (empty, so no space used, until filtering).

  const SECTIONS = [
    ['creator', 'Created by', creatorOptions],
    ['author', 'Last committed by', () => options(authorOf, 'Unknown')],
    ['updated', 'Updated', () => UPDATED],
    ['prefix', 'Prefix', () => options(prefixOf, 'No prefix')],
  ];

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const icon = (cls, name) => {
    const n = el('span', cls);
    if (name) n.innerHTML = G.icons[name];
    return n;
  };
  const button = (cls, text, onClick) => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  const menuEl = () => document.querySelector('.gitup-bf');
  const outEl = () => document.querySelector('.gitup-bf-out');
  const isFiltering = () => Object.values(st.filters).some(Boolean);

  /** Readable form of a filter's current value. */
  function valueLabel(key) {
    const v = st.filters[key];
    if (key === 'updated') return UPDATED.find(([k]) => k === v)?.[1] || '';
    return v === UNKNOWN ? 'Unknown' : v === NO_PREFIX ? 'No prefix' : v;
  }

  function setOpen(open) {
    st.open = open;
    if (open && (!st.branchesReady || st.error)) {
      st.branchesReady = load(st);
      if (st.filters.creator) ensureCreators(st);
    }
    if (!open) st.section = '';
    render();
  }

  function choose(key, value) {
    if (value === LOAD_CREATORS) {
      ensureCreators(st);
      return;
    }
    st.filters[key] = value;
    setOpen(false);
    menuEl()?.querySelector('.gitup-bf-btn').focus();
    if (key === 'creator' && value) ensureCreators(st);
  }

  function clearFilters() {
    st.filters = newState().filters;
    render();
  }

  function buildMenu() {
    const root = el('div', 'gitup-bf');
    root.dataset.gitup = '';
    const pop = el('div', 'gitup-bf-pop');
    const left = el('div', 'gitup-bf-col');
    for (const [key, label] of SECTIONS) {
      const item = button('gitup-bf-item', '', () => {
        st.section = st.section === key ? '' : key;
        render();
      });
      item.dataset.section = key;
      item.append(el('span', '', label), el('span', 'gitup-bf-value'), icon('gitup-bf-caret', 'chevronRight'));
      left.append(item);
    }
    const note = el('div', 'gitup-bf-note');
    note.setAttribute('role', 'status');
    left.append(note);
    pop.append(left, el('div', 'gitup-bf-col gitup-bf-choices'));
    const toggle = button('gitup-bf-btn', '', () => setOpen(!st.open));
    toggle.append(icon('gitup-bf-icon', 'filter'), el('span', '', 'Filter by'), icon('gitup-bf-icon', 'chevronDown'));
    root.append(toggle, pop);
    return root;
  }

  function buildOut() {
    const out = el('div', 'gitup-bf-out');
    out.dataset.gitup = '';
    const bar = el('div', 'gitup-bf-bar');
    const status = el('span', 'gitup-bf-status');
    status.setAttribute('role', 'status');
    bar.append(el('span', 'gitup-bf-active'), status, button('gitup-bf-link', 'Clear all', clearFilters));
    out.append(bar, el('div', 'gitup-bf-results'));
    return out;
  }

  function renderChoices(box) {
    const [key, label, getOptions] = SECTIONS.find(([k]) => k === st.section) || [];
    box.hidden = !key;
    if (!key) {
      box.replaceChildren();
      delete box.dataset.sig;
      return;
    }
    const current = st.filters[key];
    const list = [['', 'Any'], ...getOptions().map(([v, text]) => [v, text])];
    // Data arrives in pages: only rebuild on a real change, keeping scroll and focus.
    const sig = JSON.stringify([key, current, list]);
    if (box.dataset.sig === sig) return;
    const sameSection = box.dataset.section === key;
    const scroll = sameSection ? box.scrollTop : 0;
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset.value : null;
    box.dataset.sig = sig;
    box.dataset.section = key;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', label);
    box.replaceChildren(
      ...list.map(([value, text]) => {
        const b = button('gitup-bf-item', '', () => choose(key, value));
        b.dataset.value = value;
        b.title = text;
        b.setAttribute('aria-pressed', String(value === current));
        b.append(icon('gitup-bf-check', value === current && 'check'), el('span', 'gitup-bf-text', text));
        return b;
      })
    );
    box.scrollTop = scroll;
    if (focused !== null) [...box.children].find((b) => b.dataset.value === focused)?.focus({ preventScroll: true });
  }

  function renderMenu(root) {
    root.querySelector('.gitup-bf-btn').setAttribute('aria-expanded', String(st.open));
    root.querySelector('.gitup-bf-pop').hidden = !st.open;
    for (const item of root.querySelectorAll('[data-section].gitup-bf-item')) {
      const key = item.dataset.section;
      item.setAttribute('aria-expanded', String(st.section === key));
      item.querySelector('.gitup-bf-value').textContent = valueLabel(key);
    }
    renderChoices(root.querySelector('.gitup-bf-choices'));
    const note = root.querySelector('.gitup-bf-note');
    note.textContent = st.error || st.creatorError || progress();
    note.hidden = !note.textContent;
  }

  const progress = () =>
    st.loadingBranches ? 'Loading branches…' : st.creatorState === 'loading' ? 'Finding creators…' : '';

  function person(login) {
    if (login === UNKNOWN) return el('span', 'gitup-bf-muted', 'Unknown');
    return el('span', '', login);
  }

  function resultRow(b) {
    const row = el('tr');
    const name = el('td');
    const chip = el('span', 'gitup-chip');
    const link = el('a', 'gitup-chip-text', b.name);
    link.href = b.path;
    link.title = b.name;
    chip.append(link, G.createCopyButton(b.name, 'branch'));
    name.append(chip);
    if (b.isDefault) name.append(el('span', 'gitup-bf-muted', ' default'));
    row.append(name);

    if (st.filters.creator) {
      const creator = el('td');
      creator.append(person(creatorOf(b)));
      row.append(creator);
    }
    const author = el('td');
    author.append(person(authorOf(b)));

    const updated = el('td');
    const date = new Date(b.authoredDate);
    // GitHub's own element; the plain date shows if it isn't available.
    const time = el('relative-time', '', date.toLocaleDateString());
    time.setAttribute('datetime', b.authoredDate);
    updated.append(time);

    row.append(author, updated);
    return row;
  }

  function resultTable(rows) {
    const table = el('table', 'gitup-bf-table');
    const head = el('tr');
    for (const h of ['Branch', ...(st.filters.creator ? ['Created by'] : []), 'Last committed by', 'Updated']) {
      const th = el('th', '', h);
      th.scope = 'col';
      head.append(th);
    }
    const thead = el('thead');
    thead.append(head);
    const tbody = el('tbody');
    tbody.append(...rows.map(resultRow));
    table.append(thead, tbody);
    return table;
  }

  const searchInput = () =>
    [...document.querySelectorAll('input[placeholder^="Search branches" i]')].find((i) => !G.isOurs(i));

  /** Hide GitHub's paged table while our results are showing (or bring it back). */
  function hideNative(out, hide) {
    for (let n = out.nextElementSibling; n; n = n.nextElementSibling) n.classList.toggle('gitup-hidden', hide);
  }

  function renderResults(out) {
    const filtering = isFiltering();
    out.hidden = !filtering;
    hideNative(out, filtering);
    const results = out.querySelector('.gitup-bf-results');
    if (!filtering) {
      results.replaceChildren();
      return;
    }

    out.querySelector('.gitup-bf-active').replaceChildren(
      ...SECTIONS.filter(([key]) => st.filters[key]).map(([key, label]) => {
        const text = `${label}: ${valueLabel(key)}`;
        const tag = button('gitup-bf-tag', text, () => {
          st.filters[key] = '';
          render();
        });
        tag.append(icon('gitup-bf-icon', 'x'));
        tag.setAttribute('aria-label', `Remove filter ${text}`);
        return tag;
      })
    );

    const rows = matching((searchInput()?.value || '').trim().toLowerCase());
    out.querySelector('.gitup-bf-status').textContent = [
      `${rows.length} of ${st.branches.length}${st.truncated ? '+' : ''} ${st.list === 'all' ? '' : `${st.list} `}branches`,
      progress(),
      st.error,
      st.creatorError,
    ]
      .filter(Boolean)
      .join(' · ');

    if (rows.length) results.replaceChildren(resultTable(rows));
    else {
      const busy = st.loadingBranches || (st.creatorState === 'loading' && st.filters.creator);
      results.replaceChildren(el('p', 'gitup-bf-empty', busy ? 'Searching…' : 'No branches match these filters.'));
    }
  }

  function render() {
    const root = menuEl();
    const out = outEl();
    if (!st || !root || !out) return;
    renderMenu(root);
    renderResults(out);
  }

  // GitHub's search box also narrows our results by name.
  document.addEventListener('input', (e) => {
    if (st && isFiltering() && e.target === searchInput()) render();
  });
  document.addEventListener('pointerdown', (e) => {
    if (st?.open && !menuEl()?.contains(e.target)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !st?.open) return;
    setOpen(false);
    menuEl()?.querySelector('.gitup-bf-btn').focus();
  });

  function remove() {
    const out = outEl();
    if (out) hideNative(out, false);
    out?.remove();
    menuEl()?.remove();
    if (st) st.load++;
    st = null;
  }

  G.branchFilter = {
    matches: (path) => PAGE.test(path),
    run() {
      const [, owner, name, view] = location.pathname.match(PAGE);
      const repo = `/${owner}/${name}`;
      // GitHub may keep the DOM when switching views, so clean up on the others.
      const list = listFor(view);
      if (!list) return remove();
      if (st && (st.repo !== repo || st.list !== list)) remove();

      const input = searchInput();
      const bar = input && input.closest('search, form, [role="search"]');
      if (!bar) return;
      st ||= Object.assign(newState(repo), { view, list });
      if (st.view !== view) {
        // Overview <-> All: start unfiltered, but keep what's already loaded.
        Object.assign(st, { view, open: false, section: '', filters: newState().filters });
        render();
      }

      const title = [...document.querySelectorAll('h1')].find(
        (h) => !G.isOurs(h) && /^\s*((all|active|stale) )?branches\s*$/i.test(h.textContent)
      );
      const menuAt = title || bar; // no title found: sit just above the results
      if (menuEl()?.previousElementSibling === menuAt && outEl()?.previousElementSibling === (title ? bar : menuEl())) {
        // Runs on every DOM change: only re-hide what GitHub re-rendered, don't rebuild.
        hideNative(outEl(), isFiltering());
        return;
      }
      menuEl()?.remove();
      outEl()?.remove();
      const root = buildMenu();
      menuAt.insertAdjacentElement('afterend', root);
      (title ? bar : root).insertAdjacentElement('afterend', buildOut());
      render();
    },
  };
})();
