// Pull request page: an "Actions" tab showing GitHub's own run screen for this PR's workflow runs.
// GitHub doesn't allow its pages in frames, so the run page is fetched and its content placed in the tab.
(() => {
  const G = globalThis.GitUp;
  const PR_PATH = /^(\/[^/]+\/[^/]+)\/pull\/(\d+)(?:\/|$)/;
  const TAB = 'gitup-pa-tab';
  const PANEL = 'gitup-pa-panel';
  const OPEN = 'data-gitup-pa-open'; // on the header; CSS hides GitHub's content after it
  const MAX_PAGES = 4; // 25 runs per page
  const POLL_MS = 15 * 1000; // while the shown run is in progress
  const LIST_POLL_MS = 30 * 1000; // while any run is in progress, for the tab's status icon

  // { pr, repo, status: 'loading' | 'ready' | 'error', runs, more, branch, picked: run id chosen by the user }
  let state = null;
  let listTimer = null;
  let shown = null; // the run on screen: { id, url, print, live, timer }
  let opened = null; // { path, header, current, currentClass, tab, tabClass }

  // ---- data ----------------------------------------------------------------

  const getHtml = (url, headers) =>
    G.limit(async () => {
      const res = await fetch(url, { credentials: 'same-origin', headers });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return res.text();
    });

  /** The PR's head branch and commits. Read from its Commits page, which looks the same in every PR layout. */
  async function loadPr(pr) {
    const html = await getHtml(`${pr}/commits`);
    const m = html.match(/"headBranch":("(?:[^"\\]|\\.)*")/);
    const branch = m ? JSON.parse(m[1]) : G.parsePrBranchesHtml(html)?.head.branch;
    if (!branch) throw new Error('head branch not found');
    const shas = new Set([...html.matchAll(/\/commits\/([0-9a-f]{40})/g)].map((x) => x[1]));
    const head = html.match(/"headSha":"([0-9a-f]{40})"/);
    if (head) shas.add(head[1]);
    return { branch, shas };
  }

  /** Runs are embedded as JSON in the Actions page. */
  function parseRuns(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const s of doc.querySelectorAll('script[data-target="react-app.embeddedData"]')) {
      const route = JSON.parse(s.textContent)?.payload?.allWorkflowRunsRoute;
      // GitHub leaves workflowRuns out when nothing matches.
      if (route) return { runs: route.workflowRuns || [], pages: route.totalPages || 1 };
    }
    throw new Error('workflow runs not found');
  }

  const runsUrl = (repo, branch) => `${repo}/actions?query=${encodeURIComponent(`branch:${branch}`)}`;

  /** Other PRs, and forks, can use the same branch name, so the branch alone isn't enough. */
  function belongs(run, pr, shas) {
    const linked = run.actions?.pullRequestUrl || run.description?.linkUrl || '';
    const path = new URL(linked, location.origin).pathname;
    if (path.toLowerCase() === pr.toLowerCase()) return true;
    const sha = path.match(/\/commit\/([0-9a-f]{40})$/);
    return !!sha && shas.has(sha[1]);
  }

  /** quiet: a background refresh, which doesn't show "Loading…" and keeps the old runs if it fails. */
  async function load(target, quiet = false) {
    clearTimeout(listTimer);
    if (!quiet) {
      target.status = 'loading';
      render();
    }
    try {
      const { branch, shas } = await loadPr(target.pr);
      target.branch = branch;
      const url = runsUrl(target.repo, branch);
      const first = parseRuns(await getHtml(url));
      const last = Math.min(first.pages, MAX_PAGES);
      const rest = await Promise.all(
        Array.from({ length: last - 1 }, async (_, i) => parseRuns(await getHtml(`${url}&page=${i + 2}`)).runs)
      );
      // New runs can shift pages between requests, so drop repeats.
      const byId = new Map([first.runs, ...rest].flat().map((r) => [r.id, r]));
      target.runs = [...byId.values()].filter((r) => belongs(r, target.pr, shas));
      target.more = first.pages > MAX_PAGES;
      target.status = 'ready';
    } catch (err) {
      console.debug('[GitUp]', err);
      if (!quiet || !target.runs) target.status = 'error';
    }
    if (target !== state) return;
    render();
    clearTimeout(listTimer);
    if (target.runs?.some((r) => !statusOf(r).done)) listTimer = setTimeout(() => pollList(target), LIST_POLL_MS);
  }

  function pollList(target) {
    // After leaving the pull request, run() refreshes the list if the user comes back.
    if (target !== state || !document.querySelector(`.${TAB}`)) return;
    if (document.hidden) document.addEventListener('visibilitychange', () => pollList(target), { once: true });
    else load(target, true);
  }

  // ---- rendering -----------------------------------------------------------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function link(href, text, className) {
    const a = el('a', className, text);
    const url = new URL(href, location.origin);
    if (url.origin === location.origin) a.href = url.href;
    return a;
  }

  /** "WORKFLOW_RUN_CONCLUSION_TIMED_OUT" → "TIMED_OUT" */
  const enumName = (v) => (v || '').replace(/^WORKFLOW_RUN_(STATUS|CONCLUSION)_/, '');

  function statusOf(run) {
    const status = enumName(run.state?.status);
    const name = (status === 'COMPLETED' && enumName(run.state.conclusion)) || status || 'UNKNOWN';
    const done = status === 'COMPLETED';
    let icon = 'skip';
    if (!done) icon = status === 'IN_PROGRESS' ? 'spinner' : 'dot';
    else if (name === 'SUCCESS') icon = 'check';
    else if (name === 'ACTION_REQUIRED') icon = 'dot';
    else if (['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE'].includes(name)) icon = 'x';
    return { done, name, icon, label: name.charAt(0) + name.slice(1).toLowerCase().replace(/_/g, ' ') };
  }

  function statusIcon({ icon, label }) {
    const node = el('span', `gitup-pa-icon gitup-pa-icon--${icon}`);
    node.title = label;
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', label);
    if (icon !== 'spinner') node.innerHTML = G.icons[icon];
    return node;
  }

  /** One status for the whole PR, from the latest run of each workflow: a re-run replaces an old failure. */
  function overallStatus(runs) {
    const latest = new Map();
    for (const r of runs) {
      const key = r.workflowFilePath || r.workflowName || r.name;
      const other = latest.get(key);
      if (!other || r.runNumber > other.runNumber) latest.set(key, r);
    }
    const all = [...latest.values()].map(statusOf);
    for (const icon of ['x', 'spinner', 'dot', 'check', 'skip']) {
      const hit = all.find((s) => s.icon === icon);
      if (hit) return hit;
    }
    return null;
  }

  /** The user's pick, else a run in progress, else the newest run that did something. */
  function currentRun() {
    const runs = state.runs || [];
    return (
      runs.find((r) => r.id === state.picked) ||
      runs.find((r) => !statusOf(r).done) ||
      runs.find((r) => statusOf(r).name !== 'SKIPPED') ||
      runs[0]
    );
  }

  /** One run in the left column, with the same details as GitHub's runs list. */
  function runItem(run, isCurrent) {
    const status = statusOf(run);
    const { done, label } = status;
    const item = el('li', 'gitup-pa-run');

    const info = el('div', 'gitup-pa-info');
    const pick = el('button', 'gitup-pa-pick', run.title || run.workflowName || run.name);
    pick.type = 'button';
    pick.dataset.run = run.id;
    if (isCurrent) pick.setAttribute('aria-current', 'true');
    pick.addEventListener('click', () => {
      state.picked = run.id;
      render();
    });

    const branch = G.cleanBranch((run.branch?.name || state.branch || '').replace(/^refs\/heads\//, ''));
    const chip = el('span', 'gitup-actions-ref');
    chip.title = branch;
    chip.append(el('span', 'gitup-chip-text', branch), G.createCopyButton(branch, 'branch'));

    const d = run.description || {};
    const by = [d.primaryText, d.linkText, d.action, d.actorName && `by ${d.actorName}`].filter(Boolean).join(' ');
    const what = el('div', 'gitup-pa-meta');
    what.append(el('strong', '', run.workflowName || run.name), ` #${run.runNumber}: ${by}`);

    const when = el('div', 'gitup-pa-meta');
    const created = new Date(run.createdAt?.timestamp);
    if (!isNaN(created)) {
      // GitHub's own element turns this into "1 minute ago" and keeps it current.
      const time = el('relative-time', '', created.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
      time.setAttribute('datetime', created.toISOString());
      when.append(time, ' · ');
    }
    const timed = done && /DURATION$/.test(run.timing?.kind || '');
    when.append(timed ? `${label} in ${run.timing.text}` : label);

    info.append(pick, chip, what, when);
    item.append(statusIcon(status), info);
    return item;
  }

  function fillPanel(panel) {
    const { status, runs, more, repo, branch } = state;
    const run = currentRun();
    const old = panel.querySelector('.gitup-pa-side');

    const side = el('div', 'gitup-pa-side');
    const head = el('div', 'gitup-pa-head');
    head.append(el('strong', '', 'Workflow runs'));
    const refresh = el('button', 'gitup-pa-refresh', status === 'loading' ? 'Loading…' : 'Refresh');
    refresh.type = 'button';
    refresh.disabled = status === 'loading';
    refresh.addEventListener('click', () => {
      load(state);
      if (shown) refreshRun(shown);
    });
    head.append(refresh);
    side.append(head);

    const list = el('ul', 'gitup-pa-list');
    list.append(...(runs || []).map((r) => runItem(r, r === run)));
    if (runs?.length) side.append(list);
    if (more) side.append(link(runsUrl(repo, branch), `From the branch’s latest ${MAX_PAGES * 25} runs`, 'gitup-pa-more'));

    const focused = old.contains(document.activeElement) && document.activeElement.dataset.run;
    const scroll = old.querySelector('.gitup-pa-list')?.scrollTop || 0;
    old.replaceWith(side);
    list.scrollTop = scroll;
    if (focused) list.querySelector(`[data-run="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });

    const body = panel.querySelector('.gitup-pa-body');
    if (run) showRun(run, body);
    else if (status === 'error') {
      note(body, 'Couldn’t load the workflow runs.', branch ? runsUrl(repo, branch) : `${repo}/actions`);
    } else note(body, status === 'loading' ? 'Loading workflow runs…' : 'No workflow runs for this pull request.');
  }

  function note(body, text, href) {
    stopRun();
    const p = el('p', 'gitup-pa-note', text);
    if (href) p.append(' ', link(href, 'Open in Actions'));
    body.replaceChildren(p);
  }

  // ---- run screen ----------------------------------------------------------

  const IN_PROGRESS = /Status\s*(In progress|Queued|Waiting|Pending|Requested)/i;

  function parseRunPage(html) {
    const layout = new DOMParser().parseFromString(html, 'text/html').querySelector('main split-page-layout');
    if (!layout) throw new Error('run screen not found');
    // Not needed here; the favicon marker would change the PR tab's icon.
    for (const x of layout.querySelectorAll('link[rel="modulepreload"], [data-favicon-override]')) x.remove();
    const icons = [...layout.querySelectorAll('svg[aria-label]')].map((x) => x.getAttribute('aria-label'));
    return {
      layout,
      print: `${layout.querySelector('.PageLayout-wrapper')?.textContent.replace(/\s+/g, ' ')}${icons}`.replace(
        /\{"props".*?\}\}/g, // the job list's settings hold a new token on every load
        ''
      ),
      live: IN_PROGRESS.test(layout.querySelector('.actions-workflow-stats')?.textContent || ''),
    };
  }

  function stopRun() {
    clearTimeout(shown?.timer);
    shown = null;
  }

  function showRun(run, body) {
    if (shown?.id === run.id) return;
    note(body, 'Loading run…');
    shown = { id: run.id, url: new URL(run.runUrl, location.origin).pathname, print: null, live: false, timer: null };
    refreshRun(shown);
  }

  async function refreshRun(target) {
    clearTimeout(target.timer);
    let page = null;
    try {
      page = parseRunPage(await getHtml(target.url));
    } catch (err) {
      console.debug('[GitUp]', err);
    }
    const body = document.querySelector(`.${PANEL} .gitup-pa-body`);
    if (target !== shown || !body) return; // closed, or another run was picked meanwhile

    if (!page && !target.print) {
      note(body, 'Couldn’t load this run.', target.url);
      return;
    }
    // Don't pull the screen from under an open menu or dialog.
    const busy = body.querySelector('dialog[open], details[open], [popover]:popover-open');
    if (page && page.print !== target.print && !(target.print && busy)) {
      const expanded = [...body.querySelectorAll('.js-graph-matrix[data-gitup-expanded]')].map((m) => m.dataset.jobId);
      body.replaceChildren(document.importNode(page.layout, true));
      drawGraph();
      for (const m of body.querySelectorAll('.js-graph-matrix')) if (expanded.includes(m.dataset.jobId)) expandMatrix(m);
      const finished = target.live && !page.live;
      target.print = page.print;
      target.live = page.live;
      if (finished) load(state); // update its status in the list
    }
    clearTimeout(target.timer);
    if (target.live) target.timer = setTimeout(() => poll(target), POLL_MS);
  }

  function poll(target) {
    if (target !== shown) return;
    if (document.hidden) document.addEventListener('visibilitychange', () => poll(target), { once: true });
    else refreshRun(target);
  }

  // GitHub's graph script isn't loaded on pull request pages, so do its essentials here.

  /** Connect the job cards. GitHub's markup names both ends of every line. */
  function drawGraph() {
    for (const stages of document.querySelectorAll(`.${PANEL} [data-target="action-graph.stages"]`)) {
      const origin = stages.getBoundingClientRect();
      const svg = stages.querySelector('svg.WorkflowConnectors');
      if (!svg || !origin.width) continue;
      svg.setAttribute('width', origin.width);
      const cards = new Map([...stages.querySelectorAll('.WorkflowCard[id]')].map((c) => [c.id, c]));
      // Lines run between the dots on the cards' edges.
      const point = (card, port) => {
        const r = (card.querySelector(`.WorkflowCard-port--${port}`) || card).getBoundingClientRect();
        return [r.left + r.width / 2 - origin.left, r.top + r.height / 2 - origin.top];
      };
      for (const path of svg.querySelectorAll('path[data-from]')) {
        const from = cards.get(path.dataset.from);
        const to = cards.get(path.dataset.to);
        if (!from || !to) continue;
        const [x1, y1] = point(from, 'output');
        const [x2, y2] = point(to, 'input');
        const mid = Math.max(x2 - 28, (x1 + x2) / 2); // turn just before the target
        const r = Math.min(12, Math.abs(y2 - y1) / 2);
        const dir = Math.sign(y2 - y1);
        path.setAttribute(
          'd',
          r < 1
            ? `M${x1} ${y1}H${x2}`
            : `M${x1} ${y1}H${mid - r}Q${mid} ${y1} ${mid} ${y1 + dir * r}V${y2 - dir * r}Q${mid} ${y2} ${mid + r} ${y2}H${x2}`
        );
      }
    }
  }

  async function expandMatrix(matrix) {
    const url = matrix.querySelector('button[data-update-url]')?.dataset.updateUrl;
    if (!url) return;
    try {
      const doc = new DOMParser().parseFromString(await getHtml(url, { 'X-Requested-With': 'XMLHttpRequest' }), 'text/html');
      const next = doc.querySelector('.js-graph-matrix');
      if (!next || !matrix.isConnected) return;
      const open = /[?&]expanded=true/.test(url);
      const node = document.importNode(next, true);
      if (open) node.dataset.gitupExpanded = '';
      matrix.replaceWith(node);
      drawGraph();
    } catch (err) {
      console.debug('[GitUp]', err);
    }
  }

  function onPanelClick(e) {
    const toggle = e.target.closest('.js-graph-matrix button[data-update-url]');
    if (toggle) {
      e.preventDefault();
      expandMatrix(toggle.closest('.js-graph-matrix'));
      return;
    }
    const a = e.target.closest('a[href]');
    if (!a || new URL(a.href).origin !== location.origin) return;
    e.stopPropagation(); // keep GitHub's router from replacing the pull request
    if (a.pathname === shown?.url) e.preventDefault(); // "Summary" is already showing
    else a.target = '_blank'; // job logs etc. need GitHub's own page
  }

  /** Update the tab's count and the open panel. */
  function render() {
    const tab = document.querySelector(`.${TAB}`);
    if (tab) {
      const counter = tab.querySelector('.gitup-pa-count');
      counter.textContent = state.runs ? `${state.runs.length}${state.more ? '+' : ''}` : '';
      counter.hidden = !state.runs;
      const overall = overallStatus(state.runs || []);
      const old = tab.querySelector('.gitup-pa-icon');
      if (!overall) old?.remove();
      else if (old?.title !== overall.label) {
        old?.remove();
        tab.append(statusIcon(overall));
      }
      if (state.branch) tab.href = runsUrl(state.repo, state.branch);
    }
    const panel = document.querySelector(`.${PANEL}`);
    if (panel) fillPanel(panel);
  }

  // ---- open / close --------------------------------------------------------

  function close() {
    stopRun();
    document.querySelector(`.${PANEL}`)?.remove();
    if (!opened) return;
    const { header, current, currentClass, tab, tabClass } = opened;
    opened = null;
    header.removeAttribute(OPEN);
    tab.className = tabClass;
    tab.removeAttribute('aria-current');
    // If GitHub has already changed this tab, leave it alone.
    if (current && current.className === tabClass.replace(` ${TAB}`, '')) {
      current.className = currentClass;
      current.setAttribute('aria-current', 'page');
    }
  }

  function open(tab, tabs) {
    if (opened) return;
    const header = tab.closest('main header') || tab.closest('.tabnav') || tab.closest('nav');
    const current = tabs.find((a) => a.matches('[aria-current="page"], [aria-current="true"], .selected')) || null;
    opened = {
      path: location.pathname,
      header,
      current,
      currentClass: current?.className,
      tab,
      tabClass: tab.className,
    };
    // Swap the selected look with GitHub's current tab.
    if (current) {
      const plain = tab.className.replace(` ${TAB}`, '');
      tab.className = `${current.className} ${TAB}`;
      current.className = plain;
      current.removeAttribute('aria-current');
    }
    tab.setAttribute('aria-current', 'page');
    header.setAttribute(OPEN, '');

    const panel = el('section', PANEL);
    panel.dataset.gitup = '';
    panel.setAttribute('aria-label', 'Workflow runs for this pull request');
    panel.append(el('div', 'gitup-pa-side'), el('div', 'gitup-pa-body'));
    panel.addEventListener('click', onPanelClick, true);
    header.insertAdjacentElement('afterend', panel);
    if (state.status !== 'loading') load(state); // show what we have, then refresh it
    else render();
  }

  // ---- tab -----------------------------------------------------------------

  /** GitHub's PR tabs: the closest element holding both the Commits and the Checks link. */
  function findTabs(pr) {
    const main = document.querySelector('main');
    for (const checks of main?.querySelectorAll('nav a[href$="/checks"]') || []) {
      if (checks.pathname.toLowerCase() !== `${pr}/checks`.toLowerCase()) continue;
      let list = checks.parentElement;
      while (list && list !== main && !list.querySelector('a[href$="/commits"]')) list = list.parentElement;
      if (!list || list === main) continue;
      let item = checks;
      while (item.parentElement !== list) item = item.parentElement;
      return { checks, list, item, links: [...list.querySelectorAll('a')].filter((a) => !G.isOurs(a)) };
    }
    return null;
  }

  function addTab({ checks, item, list, links }) {
    // Match GitHub's tabs, whichever layout is in use: borrow the classes of one that isn't selected.
    const model = links.find((a) => !a.matches('[aria-current="page"], [aria-current="true"], .selected')) || checks;
    const tab = el('a', `${model.className} ${TAB}`);
    tab.dataset.gitup = '';
    tab.href = `${state.repo}/actions`;
    const icon = el('span', 'gitup-pa-tab-icon');
    icon.innerHTML = G.icons.play;
    const count = el('span', 'gitup-pa-count');
    count.hidden = true;
    tab.append(icon, 'Actions', count);

    tab.addEventListener('click', (e) => {
      e.stopPropagation(); // keep GitHub's router out of it
      if (e.metaKey || e.ctrlKey || e.shiftKey) return; // new tab: the repo's Actions page
      e.preventDefault();
      open(tab, findTabs(state.pr)?.links || []);
    });

    let node = tab;
    if (item !== checks) {
      node = item.cloneNode(false); // e.g. <li>
      node.removeAttribute('id');
      node.dataset.gitup = '';
      node.append(tab);
    }
    item.insertAdjacentElement('afterend', node);

    if (list.dataset.gitupPa) return;
    list.dataset.gitupPa = '1';
    list.addEventListener(
      'click',
      (e) => {
        const a = e.target.closest('a');
        if (!opened || !a || G.isOurs(a) || e.metaKey || e.ctrlKey || e.shiftKey) return;
        // GitHub thinks this tab is still showing, so just uncover it.
        if (a === opened.current) {
          e.preventDefault();
          e.stopPropagation();
        }
        close();
      },
      true
    );
  }

  G.prActions = {
    matches: (path) => PR_PATH.test(path),
    run() {
      const [, repo, number] = location.pathname.match(PR_PATH);
      const path = `${repo}/pull/${number}`;
      if (opened && (opened.path !== location.pathname || !opened.tab.isConnected || !opened.header.isConnected)) close();

      const tabs = findTabs(path);
      if (!tabs) return;
      const isNew = state?.pr !== path;
      if (isNew) state = { pr: path, repo, status: 'loading', runs: null, more: false, branch: null, picked: null };
      if (!document.querySelector(`.${TAB}`)) {
        addTab(tabs);
        render();
        if (!isNew && state.status !== 'loading') load(state, true); // back on this PR
      }
      if (isNew) load(state);
      if (opened) drawGraph(); // GitHub's live updates can replace the graph
    },
  };
})();
