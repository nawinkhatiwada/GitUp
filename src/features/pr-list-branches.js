// Pull request lists (/owner/repo/pulls and /pulls): show "<base> ← <head>" per row.
// The list HTML has no branch names, so each PR's branches are fetched
// (same-origin, so private repos work) and cached for the session.
(() => {
  const G = globalThis.GitUp;
  const LIST_PATH = /^\/(?:[^/]+\/[^/]+\/)?pulls(?:\/|$)/;
  const PR_HREF = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/;
  const ROW = '.js-issue-row, [data-testid="list-row"], [role="listitem"], [role="row"], li, .Box-row';
  const WIDGET = 'gitup-row-branches';
  const CACHE_TTL = 10 * 60 * 1000;
  const MAX_CONCURRENT = 4;

  // ---- cache (memory + sessionStorage) -------------------------------------
  const memory = new Map(); // key -> Promise<info|null>
  const storeKey = (key) => `gitup:pr-branches:${key}`;
  function readStore(key) {
    try {
      const raw = sessionStorage.getItem(storeKey(key));
      if (!raw) return null;
      const { t, info } = JSON.parse(raw);
      return Date.now() - t < CACHE_TTL ? info : null;
    } catch {
      return null;
    }
  }
  function writeStore(key, info) {
    try {
      sessionStorage.setItem(storeKey(key), JSON.stringify({ t: Date.now(), info }));
    } catch {}
  }

  // ---- fetching ------------------------------------------------------------
  let active = 0;
  const queue = [];
  const limit = (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      pump();
    });
  function pump() {
    while (active < MAX_CONCURRENT && queue.length) {
      const { fn, resolve, reject } = queue.shift();
      active++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          active--;
          pump();
        });
    }
  }

  let hovercardWorks = true; // flips off after the first miss to avoid double requests

  async function fetchHtml(url, headers = {}) {
    const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html', ...headers } });
    return res.ok ? res.text() : null;
  }

  async function fetchBranches({ owner, repo, num }) {
    const path = `/${owner}/${repo}/pull/${num}`;
    if (hovercardWorks) {
      try {
        const html = await fetchHtml(`${path}/hovercard`, { 'X-Requested-With': 'XMLHttpRequest' });
        const info = html && G.parsePrBranchesHtml(html);
        if (info) return info;
      } catch {}
      hovercardWorks = false;
    }
    try {
      const html = await fetchHtml(path);
      return (html && G.parsePrBranchesHtml(html)) || null;
    } catch {
      return null;
    }
  }

  function getBranches(pr) {
    if (memory.has(pr.key)) return memory.get(pr.key);
    const cached = readStore(pr.key);
    const p = cached
      ? Promise.resolve(cached)
      : limit(() => fetchBranches(pr)).then((info) => {
          if (info) writeStore(pr.key, info);
          else memory.delete(pr.key); // allow a retry on a later navigation
          return info;
        });
    memory.set(pr.key, p);
    return p;
  }

  // ---- DOM -----------------------------------------------------------------
  function parsePrLink(a) {
    let url;
    try {
      url = new URL(a.getAttribute('href'), location.origin);
    } catch {
      return null;
    }
    if (url.origin !== location.origin || url.hash) return null;
    const m = url.pathname.match(PR_HREF);
    return m ? { owner: m[1], repo: m[2], num: m[3], key: `${m[1]}/${m[2]}#${m[3]}` } : null;
  }

  /** Map each list row to its first (title) PR link. */
  function collectRows() {
    const root = document.querySelector('main') || document.body;
    const rows = new Map();
    for (const a of root.querySelectorAll('a[href*="/pull/"]')) {
      if (G.isOurs(a)) continue;
      const row = a.closest(ROW);
      if (!row || rows.has(row)) continue;
      const pr = parsePrLink(a);
      if (pr) rows.set(row, { a, pr });
    }
    return rows;
  }

  /**
   * The row's meta line ("#123 · user opened … · Review required · ✓ 4/4").
   * Elements are matched on their full textContent because React often splits
   * "#123" into separate text nodes ("#", "123"). In document order the first
   * match is the outermost one, i.e. the whole line — as long as it doesn't
   * also contain the title link.
   */
  function findMetaLine(row, titleLink, num) {
    const startsWithNum = new RegExp(`^\\s*#\\s*${num}(?!\\d)`);
    for (const el of row.querySelectorAll('*')) {
      if (el.contains(titleLink) || titleLink.contains(el) || G.isOurs(el)) continue;
      if (startsWithNum.test(el.textContent || '')) return el;
    }
    return null;
  }

  /**
   * The CI checks counter ("4/4") in the meta line. Returns the *innermost*
   * element whose text is just that (usually the link itself): outer wrappers
   * can be stretched flex items, which would push our widget to the far right.
   */
  function findChecks(meta) {
    const isCount = (el) => /^\s*\d+\s*\/\s*\d+\s*$/.test(el.textContent || '');
    let found = null;
    for (const el of meta.querySelectorAll('*')) {
      if (G.isOurs(el) || !isCount(el)) continue;
      if (!found || found.contains(el)) found = el; // keep descending
    }
    return found;
  }

  /**
   * Where the widget belongs: right after the checks counter ("✓ 4/4"), else
   * after the "opened … by user" part of the meta line. (The very end of the
   * meta line can be a stretched flex slot that sits at the far right.)
   */
  function slot(row, a, pr) {
    const meta = findMetaLine(row, a, pr.num);
    if (meta) {
      const checks = findChecks(meta);
      if (checks) return { after: checks, meta: true, checks: true };
      const time = meta.querySelector('relative-time, time');
      if (time) {
        let item = time;
        while (item.parentElement && item.parentElement !== meta) item = item.parentElement;
        return { after: item, meta: true, checks: false };
      }
      return { inside: meta, meta: true, checks: false };
    }
    const heading = a.closest('h1, h2, h3, h4');
    return { after: heading && row.contains(heading) ? heading : a, meta: false, checks: false };
  }

  function place(widget, where) {
    widget.classList.toggle('gitup-row-branches--meta', where.meta);
    if (where.after) {
      if (where.after.nextElementSibling !== widget) where.after.insertAdjacentElement('afterend', widget);
    } else if (where.inside.lastElementChild !== widget) {
      where.inside.appendChild(widget);
    }
  }

  // GitHub renders the checks status a moment after the row. Rather than show
  // the branches somewhere and then jump, wait (briefly) for the counter.
  const CHECKS_GRACE_MS = 1500;
  const state = new Map(); // pr.key -> { seen, info }  (info: undefined = loading)
  const rerun = (ms = 0) => setTimeout(() => G.prListBranches.run(), ms);

  function processRow(row, a, pr) {
    let widget = row.querySelector(`.${WIDGET}`);
    if (widget && widget.dataset.key === pr.key) {
      place(widget, slot(row, a, pr)); // keep it next to the checks if they re-render
      return;
    }
    widget?.remove();

    let st = state.get(pr.key);
    if (!st) {
      st = { seen: Date.now(), info: undefined };
      state.set(pr.key, st);
      getBranches(pr).then((info) => {
        st.info = info;
        rerun();
      });
      rerun(CHECKS_GRACE_MS + 50);
    } else if (st.info && Date.now() - st.seen > 10000) {
      // Back on the list after navigating away: give the checks time again.
      st.seen = Date.now();
      rerun(CHECKS_GRACE_MS + 50);
    }
    if (!st.info) return; // still loading, or nothing to show

    const where = slot(row, a, pr);
    if (!where.checks && Date.now() - st.seen < CHECKS_GRACE_MS) return;

    widget = document.createElement('span');
    widget.className = WIDGET;
    widget.dataset.gitup = '';
    widget.dataset.key = pr.key;
    widget.append(...G.buildBranchPair(st.info, { compact: true }));
    place(widget, where);
  }

  G.prListBranches = {
    matches: (path) => LIST_PATH.test(path),
    run() {
      for (const [row, { a, pr }] of collectRows()) processRow(row, a, pr);
    },
  };
})();
