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
  const RETRY_MS = [2000, 5000, 15000]; // after the list fails to load
  const MAX_LOG_LINES = 5000; // per step

  // { pr, repo, status: 'loading' | 'ready' | 'error', runs, more, branch, picked: run id chosen by the user }
  let state = null;
  let listTimer = null;
  // The run on screen: { id, url: its summary, view: the page of it that's showing, print, live, timer, hash, steps }
  let shown = null;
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
      target.failures = 0;
    } catch (err) {
      console.debug('[GitUp]', err);
      if (!quiet || !target.runs) target.status = 'error';
      target.failures = (target.failures || 0) + 1;
    }
    if (target !== state) return;
    render();
    clearTimeout(listTimer);
    const retry = target.status === 'error' && RETRY_MS[target.failures - 1];
    if (retry) listTimer = setTimeout(() => pollList(target), retry);
    else if (target.runs?.some((r) => !statusOf(r).done)) listTimer = setTimeout(() => pollList(target), LIST_POLL_MS);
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
      if (shown?.id === run.id) showView(shown.url); // back to its summary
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
    message(body, text, href);
  }

  function message(node, text, href) {
    const p = el('p', 'gitup-pa-note', text);
    if (href) p.append(' ', newTabLink(href, 'Open in Actions'));
    node.replaceChildren(p);
  }

  /** A link that onPanelClick doesn't open in the panel. */
  function newTabLink(href, text) {
    const a = link(href, text);
    a.dataset.gitupNewTab = '';
    return a;
  }

  // ---- run screen ----------------------------------------------------------

  const IN_PROGRESS = /Status\s*(In progress|Queued|Waiting|Pending|Requested)/i;

  function parseRunPage(html, target) {
    const layout = new DOMParser().parseFromString(html, 'text/html').querySelector('main split-page-layout');
    if (!layout) throw new Error('run screen not found');
    // Not needed here; the favicon marker would change the PR tab's icon.
    for (const x of layout.querySelectorAll('link[rel="modulepreload"], [data-favicon-override]')) x.remove();
    const job = layout.querySelector('check-steps');
    const steps = job && buildSteps(job, target);
    const icons = [...layout.querySelectorAll('svg[aria-label]')].map((x) => x.getAttribute('aria-label'));
    return {
      layout,
      steps,
      print: `${layout.querySelector('.PageLayout-wrapper')?.textContent.replace(/\s+/g, ' ')}${icons}${
        steps ? [...steps.values()].map((x) => x.dataset.print) : ''
      }`.replace(
        /\{"props".*?\}\}/g, // the job list's settings hold a new token on every load
        ''
      ),
      live: job
        ? job.dataset.jobStatus !== 'completed'
        : IN_PROGRESS.test(layout.querySelector('.actions-workflow-stats')?.textContent || ''),
    };
  }

  function stopRun() {
    clearTimeout(shown?.timer);
    shown = null;
  }

  function showRun(run, body) {
    if (shown?.id === run.id) return;
    note(body, 'Loading run…');
    const url = new URL(run.runUrl, location.origin).pathname;
    shown = { id: run.id, url, view: url, print: null, live: false, timer: null };
    refreshRun(shown);
  }

  /** Show another page of the same run: its summary, a job, usage, or the workflow file. */
  function showView(view, hash = '') {
    if (view === shown.view && shown.print) {
      goToHash(shown, hash);
      return;
    }
    const { id, url } = shown;
    stopRun();
    shown = { id, url, view, hash, print: null, live: false, timer: null };
    // Keep the old page, dimmed, until the new one is here.
    document.querySelector(`.${PANEL} .gitup-pa-body`)?.setAttribute('aria-busy', 'true');
    refreshRun(shown);
  }

  /** "← Go Back" to the summary (the job graph), on every page of a run but the summary itself. */
  function backButton({ view, url }) {
    if (view === url) return [];
    const back = el('button', 'gitup-pa-back');
    back.type = 'button';
    back.innerHTML = G.icons.arrowLeft;
    back.append('Go Back');
    back.addEventListener('click', () => showView(url));
    return [back];
  }

  /** The page of the shown run that a link leads to, or null if it can't be shown in the panel. */
  function viewOf(a) {
    if (!shown || 'gitupNewTab' in a.dataset) return null;
    const path = a.pathname.replace(/\/$/, '');
    if (path === shown.url) return path;
    if (path.startsWith(`${shown.url}/`)) {
      const rest = path.slice(shown.url.length);
      return /^(\/attempts\/\d+)?(\/(job\/\d+|usage|workflow|lockfile))?$/.test(rest) ? path : null;
    }
    // The usage page links to jobs as /owner/repo/runs/<job>.
    const job = path.match(/^(\/[^/]+\/[^/]+)\/runs\/(\d+)$/);
    return job && job[1].toLowerCase() === state.repo.toLowerCase() ? `${shown.url}/job/${job[2]}` : null;
  }

  function goToHash(target, hash) {
    const step = hash.match(/^#step:(\d+)/); // "#step:4:12", as used by annotations
    const node = step
      ? target.steps?.get(step[1])
      : hash.length > 1 && document.querySelector(`.${PANEL} .gitup-pa-body #${CSS.escape(hash.slice(1))}`);
    if (!node) return;
    if (step) node.open = true;
    node.scrollIntoView({ block: 'start' });
  }

  async function refreshRun(target) {
    clearTimeout(target.timer);
    let page = null;
    try {
      page = parseRunPage(await getHtml(target.view), target);
    } catch (err) {
      console.debug('[GitUp]', err);
    }
    const body = document.querySelector(`.${PANEL} .gitup-pa-body`);
    if (target !== shown || !body) return; // closed, or another run was picked meanwhile

    if (!page && !target.print) {
      body.removeAttribute('aria-busy');
      if (target.view === target.url) note(body, 'Couldn’t load this run.', target.url);
      else {
        message(body, 'Couldn’t load this page here.', target.view);
        body.prepend(...backButton(target));
      }
      return;
    }
    // Don't pull the screen from under an open menu or dialog.
    const busy = body.querySelector('dialog[open], details[open]:not(.gitup-pa-fold), [popover]:popover-open');
    if (page && page.print !== target.print && !(target.print && busy)) {
      const expanded = [...body.querySelectorAll('.js-graph-matrix[data-gitup-expanded]')].map((m) => m.dataset.jobId);
      const isFirst = !target.print;
      const layout = document.importNode(page.layout, true);
      if (page.steps) {
        layout.querySelector('check-steps').replaceWith(...page.steps.values());
        target.steps = page.steps;
      }
      body.replaceChildren(...backButton(target), layout);
      body.removeAttribute('aria-busy');
      drawGraph();
      for (const m of body.querySelectorAll('.js-graph-matrix')) if (expanded.includes(m.dataset.jobId)) expandMatrix(m);
      const finished = target.live && !page.live;
      target.print = page.print;
      target.live = page.live;
      if (isFirst) {
        const failed = [...(target.steps?.values() || [])].find((x) => x.querySelector('summary .gitup-pa-icon--x'));
        if (failed) failed.open = true;
        if (target.hash) goToHash(target, target.hash);
      }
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

  // ---- job steps and logs --------------------------------------------------
  // GitHub's log script isn't loaded on pull request pages. Its markup lists the steps and where their logs are.

  function stepStatus({ conclusion, startedAt }) {
    if (!conclusion) return startedAt ? { icon: 'spinner', label: 'In progress' } : { icon: 'dot', label: 'Queued' };
    const icon = { success: 'check', failure: 'x', timed_out: 'x', action_required: 'dot' }[conclusion] || 'skip';
    return { icon, label: conclusion.charAt(0).toUpperCase() + conclusion.slice(1).replace(/_/g, ' ') };
  }

  function duration(from, to) {
    const sec = Math.round((new Date(to) - new Date(from)) / 1000);
    if (!(sec >= 0)) return '';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return [h && `${h}h`, m && `${m}m`, `${sec % 60}s`].filter(Boolean).join(' ');
  }

  /** Step number → its <details>. Unchanged steps keep their element, so open logs stay open on refresh. */
  function buildSteps(job, target) {
    const steps = new Map();
    for (const { dataset: d } of job.querySelectorAll('check-step')) {
      const status = stepStatus(d);
      const print = [d.name, status.label, d.completedAt, d.logUrl].join('|');
      const old = target.steps?.get(d.number);
      if (old?.dataset.print === print) {
        steps.set(d.number, old);
        continue;
      }
      const step = el('details', 'gitup-pa-fold gitup-pa-step');
      step.dataset.print = print;
      const head = el('summary');
      const time = d.conclusion && d.conclusion !== 'skipped' ? duration(d.startedAt, d.completedAt) : '';
      head.append(statusIcon(status), el('span', 'gitup-pa-step-name', d.name), el('span', 'gitup-pa-meta', time));
      const log = el('div', 'gitup-pa-log');
      step.append(head, log);
      const page = `${target.view}#step:${d.number}:1`;
      let loaded = false;
      step.addEventListener('toggle', async () => {
        if (!step.open || loaded) return;
        loaded = true;
        if (!d.conclusion) return message(log, 'The log shows here once this step finishes.', page);
        if (!d.logUrl) return message(log, 'No log for this step.', page);
        message(log, 'Loading log…');
        try {
          const text = await getHtml(d.logUrl);
          if (/^\s*<!doctype html/i.test(text)) throw new Error('not a log');
          renderLog(log, text, page);
        } catch (err) {
          console.debug('[GitUp]', err);
          loaded = false; // reopening the step tries again
          message(log, 'Couldn’t load this log.', page);
        }
      });
      steps.set(d.number, step);
    }
    return steps;
  }

  function renderLog(log, text, page) {
    const lines = text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '').split(/\r?\n/);
    const skipped = Math.max(0, lines.length - MAX_LOG_LINES);
    const out = document.createDocumentFragment();
    if (skipped) {
      const p = el('p', 'gitup-pa-note', `Showing the last ${MAX_LOG_LINES} of ${lines.length} lines.`);
      p.append(' ', newTabLink(page, 'Open in Actions'));
      out.append(p);
    }
    let into = out;
    for (let i = skipped; i < lines.length; i++) {
      const [, time, rest] = lines[i].match(/^(?:(\d{4}-\d\d-\d\dT[\d:.]+Z) ?)?(.*)$/s);
      const [, kind, content] = rest.match(/^(?:##\[(\w+)\])?(.*)$/s);
      if (kind === 'endgroup') {
        into = out;
        continue;
      }
      const line = el(kind === 'group' ? 'summary' : 'div', 'gitup-pa-line');
      if (/^(error|warning|notice|command|debug|section)$/.test(kind || '')) line.classList.add(`gitup-pa-line--${kind}`);
      if (time) line.title = time;
      const code = el('span', 'gitup-pa-code');
      appendAnsi(code, content);
      line.append(el('span', 'gitup-pa-num', i + 1), code);
      if (kind === 'group') {
        into = el('details', 'gitup-pa-fold');
        out.append(into);
      }
      into.append(line);
    }
    log.replaceChildren(out);
  }

  const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

  /** Add text with terminal color codes as colored spans. Other terminal codes are dropped. */
  function appendAnsi(node, text) {
    let color = '';
    let bold = false;
    // Splitting on a group gives text, codes, text, codes, …; codes is undefined for the dropped ones.
    text.split(/\x1b\[(?:([\d;]*)m|[\d;?]*[A-Za-ln-z])/).forEach((part, i) => {
      if (i % 2 === 0) {
        if (!part) return;
        const name = [color && `gitup-ansi-${color}`, bold && 'gitup-ansi-bold'].filter(Boolean).join(' ');
        node.append(name ? el('span', name, part) : part);
        return;
      }
      if (part === undefined) return;
      const codes = part.split(';').map(Number);
      for (let c = 0; c < codes.length; c++) {
        const n = codes[c];
        if (n === 0) [color, bold] = ['', false];
        else if (n === 1) bold = true;
        else if (n === 22) bold = false;
        else if (n === 39) color = '';
        else if (n >= 30 && n <= 37) color = ANSI[n - 30];
        else if (n >= 90 && n <= 97) color = ANSI[n - 90];
        else if (n === 38 || n === 48) c += codes[c + 1] === 5 ? 2 : 4; // 256 and RGB colors: skip their values
      }
    });
  }

  // ---- graph ---------------------------------------------------------------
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
    if (e.metaKey || e.ctrlKey || e.shiftKey) return; // new tab or window, as usual
    if (a.getAttribute('href').startsWith('#')) {
      e.preventDefault();
      if (shown) goToHash(shown, a.hash);
      return;
    }
    const view = viewOf(a);
    if (view) {
      e.preventDefault();
      showView(view, a.hash);
    } else a.target = '_blank'; // files, commits, downloads etc. aren't part of the run screen
  }

  /** Update the tab's count and the open panel. */
  function render() {
    const tab = document.querySelector(`.${TAB}`);
    if (tab) {
      const counter = tab.querySelector('.gitup-pa-count');
      const waiting = state.status === 'loading' || (state.status === 'error' && state.failures <= RETRY_MS.length);
      counter.textContent = state.runs ? `${state.runs.length}${state.more ? '+' : ''}` : '…';
      counter.hidden = !state.runs && !waiting;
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
