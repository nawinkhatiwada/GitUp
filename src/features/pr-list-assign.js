// Pull request lists: an "assign" icon on rows that have no assignee. Clicking
// it selects just that row and opens GitHub's own bulk "Assign" dropdown, so
// GitHub does the assigning with your session — no token, no permissions.
(() => {
  const G = globalThis.GitUp;
  const LIST_PATH = /^\/[^/]+\/[^/]+\/pulls(?:\/|$)/; // repo lists only (they have triage checkboxes)
  const BTN = 'gitup-assign-btn';
  const AVATAR = [
    'img.avatar',
    'img[src*="avatars.githubusercontent.com"]',
    'img[src*="/avatars/"]',
    '.AvatarStack',
    '[aria-label^="Assigned to" i]',
  ].join(', ');
  const TRIGGERS = 'button, summary, [role="button"]';
  const ASSIGN_TEXT = /^\s*assign(?:ees?)?\s*$/i;

  const ours = (el) => G.isOurs(el);
  const visible = (el) => el.getClientRects().length > 0 && !el.closest('[hidden]');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // The person-with-plus glyph, drawn to sit inside a dashed avatar-sized ring.
  const ICON =
    '<svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="6" cy="5" r="2.5"/><path d="M1.75 13.5c.5-2.4 2.2-3.75 4.25-3.75s3.75 1.35 4.25 3.75"/><path d="M12.75 5v4M10.75 7h4"/></svg>';

  const rowCheckbox = (row) =>
    [...row.querySelectorAll('input[type="checkbox"]')].find((cb) => !ours(cb)) || null;

  const hasAssignee = (row) => [...row.querySelectorAll(AVATAR)].some((el) => !ours(el));

  /** GitHub's comment counter in the row's trailing column; we sit right after it. */
  function commentAnchor(row) {
    const svg = [...row.querySelectorAll('svg.octicon-comment')].find((el) => !ours(el));
    return svg ? svg.closest('a') || svg.parentElement : null;
  }

  /** Visible toolbar controls that look like "Assign"/"Assignee", outside the rows. */
  function assignTriggers(rows) {
    const root = document.querySelector('main') || document.body;
    return [...root.querySelectorAll(TRIGGERS)].filter((el) => {
      if (ours(el) || !visible(el) || rows.some((r) => r.contains(el))) return false;
      const label = el.getAttribute('aria-label') || el.textContent || '';
      return ASSIGN_TEXT.test(label.replace(/\s+/g, ' '));
    });
  }

  async function waitFor(fn, timeout = 2000) {
    const end = Date.now() + timeout;
    for (;;) {
      const v = fn();
      if (v || Date.now() > end) return v;
      await wait(50);
    }
  }

  let busy = false;
  async function openAssign(row) {
    if (busy) return;
    busy = true;
    try {
      const rows = [...G.prListRows().keys()];
      const target = rowCheckbox(row);
      if (!target) return;

      // Start from an empty selection so the dropdown only affects this PR,
      // and so we can tell the bulk "Assign" control apart from the filter bar.
      for (const r of rows) {
        const cb = rowCheckbox(r);
        if (cb?.checked) cb.click();
      }
      await waitFor(() => rows.every((r) => !rowCheckbox(r)?.checked), 1000);
      await wait(50);
      const before = new Set(assignTriggers(rows));

      target.click();
      const trigger = await waitFor(() => {
        const now = assignTriggers(rows);
        // Prefer a control that appeared with the selection (the bulk menu);
        // the "Assignee" filter was already there and must not be picked.
        return now.find((el) => !before.has(el)) || now.find((el) => /^\s*assign\s*$/i.test(el.textContent || ''));
      });

      if (!trigger) {
        G.toast('Couldn’t find GitHub’s Assign menu', false);
        return;
      }
      trigger.scrollIntoView({ block: 'nearest' });
      trigger.click();
    } catch (err) {
      console.debug('[GitUp] assign failed', err);
    } finally {
      busy = false;
    }
  }

  function createButton(row, key) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = BTN;
    btn.dataset.gitup = '';
    btn.dataset.key = key;
    btn.title = 'Assign someone';
    btn.setAttribute('aria-label', `Assign someone to ${key}`);
    btn.innerHTML = ICON;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openAssign(row);
    });
    return btn;
  }

  function processRow(row, a, pr) {
    let btn = row.querySelector(`.${BTN}`);
    const want = rowCheckbox(row) && !hasAssignee(row);
    if (!want || (btn && btn.dataset.key !== pr.key)) {
      btn?.remove();
      btn = null;
    }
    if (!want) return;

    const anchor = commentAnchor(row) || a;
    if (btn && anchor.nextElementSibling === btn) return;
    btn ||= createButton(row, pr.key);
    anchor.insertAdjacentElement('afterend', btn);
  }

  G.prListAssign = {
    matches: (path) => LIST_PATH.test(path),
    run() {
      if (!G.prListRows) return;
      for (const [row, { a, pr }] of G.prListRows()) processRow(row, a, pr);
    },
  };
})();
