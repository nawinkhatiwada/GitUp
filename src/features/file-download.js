// Repo file lists: a download button next to every file, so you can grab it
// without opening the file page first.
(() => {
  const G = globalThis.GitUp;
  // Repo root or any directory view: /owner/repo, /owner/repo/tree/<ref>/<path>
  const LIST_PATH = /^\/[^/]+\/[^/]+(?:\/tree\/.+)?\/?$/;
  const BLOB = /^(\/[^/]+\/[^/]+)\/blob\/(.+)$/;

  // The directory table (current React UI) and the older grid markup.
  const FILE_LINKS = [
    'table[aria-labelledby="folders-and-files"] a[href*="/blob/"]',
    '.react-directory-row a[href*="/blob/"]',
    '[role="grid"] [role="rowheader"] a[href*="/blob/"]',
  ].join(', ');

  const safeDecode = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };

  /** { raw, name } for a file link, or null if it isn't a plain file entry. */
  function fileInfo(a) {
    let url;
    try {
      url = new URL(a.getAttribute('href'), location.origin);
    } catch {
      return null;
    }
    if (url.origin !== location.origin) return null;
    const m = url.pathname.match(BLOB);
    if (!m) return null;
    const name = safeDecode(m[2].slice(m[2].lastIndexOf('/') + 1));
    // Only the filename link itself, not e.g. a commit message mentioning a file.
    if (!name || (a.textContent || '').trim() !== name) return null;
    return { raw: `${m[1]}/raw/${m[2]}`, name };
  }

  function setIcon(btn, icon) {
    btn.innerHTML = G.icons[icon];
  }

  async function download(btn, info) {
    if (btn.classList.contains('gitup-dl-btn--busy')) return;
    btn.classList.add('gitup-dl-btn--busy');
    try {
      // Same-origin /raw/ URL; GitHub redirects to raw.githubusercontent.com
      // (with a short-lived token for private repos), which allows CORS.
      const res = await fetch(info.raw);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = info.name;
      a.dataset.gitup = '';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 30000);
      G.toast(`Downloading “${info.name}”`);
      setIcon(btn, 'check');
      btn.classList.add('gitup-dl-btn--done');
      setTimeout(() => {
        setIcon(btn, 'download');
        btn.classList.remove('gitup-dl-btn--done');
      }, 1500);
    } catch (err) {
      console.debug('[GitUp] download failed, opening raw file instead', err);
      // Fall back to the raw file in a new tab; the browser can save it from there.
      window.open(info.raw, '_blank', 'noopener');
      G.toast('Opened raw file in a new tab', false);
    } finally {
      btn.classList.remove('gitup-dl-btn--busy');
    }
  }

  function createButton(info) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gitup-dl-btn';
    btn.dataset.gitup = '';
    btn.dataset.key = info.raw;
    btn.title = `Download ${info.name}`;
    btn.setAttribute('aria-label', `Download ${info.name}`);
    setIcon(btn, 'download');
    btn.addEventListener('click', (e) => {
      // The whole row is clickable in GitHub's file list — don't navigate.
      e.preventDefault();
      e.stopPropagation();
      download(btn, info);
    });
    return btn;
  }

  function decorate() {
    for (const a of document.querySelectorAll(FILE_LINKS)) {
      if (G.isOurs(a)) continue;
      // Long names live in a truncating wrapper; sit next to it so we're not clipped.
      const anchor = a.parentElement && /truncate/i.test(a.parentElement.className) ? a.parentElement : a;
      const next = anchor.nextElementSibling;
      const prev = next && next.classList.contains('gitup-dl-btn') ? next : null;
      const info = fileInfo(a);
      // React reuses row elements when you change directory, so re-check the key.
      if (prev) {
        if (info && prev.dataset.key === info.raw) continue;
        prev.remove();
      }
      if (!info) continue;
      anchor.insertAdjacentElement('afterend', createButton(info));
      anchor.closest('tr, [role="row"]')?.classList.add('gitup-dl-row');
    }
  }

  G.fileDownload = {
    matches: (path) => LIST_PATH.test(path),
    run: decorate,
  };
})();
