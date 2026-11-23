// Repo pages: copy buttons for branch/tag names
//  - on every branch/tag in the picker dropdown (Branches + Tags tabs)
//  - on the /tags list page (/branches already has GitHub's own copy button)
(() => {
  const G = globalThis.GitUp;
  const REPO_PATH = /^\/[^/]+\/[^/]+(?:\/|$)/;
  const DONE = 'gitupRefCopy';

  const MENU_ITEM = '[role="menuitemradio"], [role="option"], [role="menuitem"]';
  // Badges inside a row ("default", counters) — not part of the ref name.
  const BADGE = /(^|[\s-])(Label|Token|Counter|TrailingVisual|TrailingAction)/;

  const safeDecode = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };

  const smallCopy = (text, what) => {
    const btn = G.createCopyButton(text, what);
    btn.classList.add('gitup-copy-btn--sm', 'gitup-ref-copy');
    return btn;
  };

  // ---- picker dropdown ------------------------------------------------------

  /** The open picker overlay(s): anything holding a branch/tag filter input. */
  function pickerOverlays() {
    const inputs = document.querySelectorAll(
      'input[placeholder*="branch" i], input[placeholder*="tag" i], input[aria-label*="branch" i], input[aria-label*="tag" i]'
    );
    const out = new Set();
    for (const input of inputs) {
      if (G.isOurs(input)) continue;
      const root =
        input.closest('[role="dialog"], [data-component="AnchoredOverlay"], ref-selector, details-menu, .SelectMenu') ||
        input.closest('div[class*="Overlay"]');
      if (root) out.add(root);
    }
    return out;
  }

  function activeKind(overlay) {
    const tab = overlay.querySelector('[role="tab"][aria-selected="true"], .SelectMenu-tab[aria-selected="true"]');
    return tab && /tag/i.test(tab.textContent) ? 'tag' : 'branch';
  }

  /** The element holding the ref name inside a menu item. */
  function itemLabel(item) {
    return (
      item.querySelector('[class*="ItemLabel"], [data-menu-button-text], [data-filter-item-text], .css-truncate-target') ||
      item.querySelector('span')
    );
  }

  const isBadge = (el) =>
    BADGE.test(el.className && typeof el.className === 'string' ? el.className : '') ||
    /^(Label|Token|CounterLabel|TrailingVisual)$/.test(el.getAttribute('data-component') || '');

  /** Visible text of el, minus badges like "default" and our own buttons. */
  function refText(el) {
    const parts = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      let skip = false;
      for (let p = n.parentElement; p && p !== el.parentElement; p = p.parentElement) {
        if (p.hasAttribute('data-gitup') || (p !== el && isBadge(p))) {
          skip = true;
          break;
        }
      }
      if (!skip) parts.push(n.nodeValue);
    }
    let text = parts.join('').trim();
    // Fallback if the badge had no recognisable class: drop a trailing "default".
    if (/\S\s*default$/i.test(text) && [...el.querySelectorAll('*')].some((e) => /^default$/i.test(e.textContent.trim())))
      text = text.replace(/\s*default$/i, '');
    return text;
  }

  function itemName(item, label) {
    const link = item.matches('a[href]') ? item : item.querySelector('a[href]');
    const href = link && link.getAttribute('href');
    // "View all branches/tags" and "Create branch" are footer links, not refs.
    if (href && /\/(branches|tags)(?:[/?#]|$)/.test(href)) return null;
    if (/^(view all|create branch|create tag)/i.test((item.textContent || '').trim())) return null;
    const fromHref = href && href.match(/\/(?:tree|releases\/tag)\/([^?#]+)/);
    if (fromHref) return G.cleanBranch(safeDecode(fromHref[1]));
    return G.cleanBranch(refText(label || item)) || G.cleanBranch(refText(item));
  }

  function decoratePickerMenus() {
    for (const overlay of pickerOverlays()) {
      const kind = activeKind(overlay);
      for (const item of overlay.querySelectorAll(MENU_ITEM)) {
        if (G.isOurs(item)) continue;
        const label = itemLabel(item);
        const name = itemName(item, label);
        const key = `${kind}:${name || ''}`;
        const prev = item.querySelector(':scope .gitup-ref-copy--menu');
        // Virtualized lists recycle rows, so re-check the name every pass.
        if (prev) {
          if (prev.dataset.key === key) continue;
          prev.remove();
        }
        if (!name) continue;
        const copy = G.createCopyButton(name, kind);
        copy.classList.add('gitup-ref-copy', 'gitup-ref-copy--menu');
        copy.dataset.key = key;
        // Keyboard users select with Enter/Space on the item itself; keep our
        // button out of the menu's roving tab order.
        copy.tabIndex = -1;
        for (const ev of ['mousedown', 'pointerdown', 'mouseup', 'pointerup']) {
          copy.addEventListener(ev, (e) => e.stopPropagation());
        }
        const host = label && label.parentElement && label !== item ? label : null;
        if (host) host.insertAdjacentElement('afterend', copy);
        else item.appendChild(copy);
        item.classList.add('gitup-ref-item');
      }
    }
  }

  // ---- /tags page ----------------------------------------------------------

  function decorateTagsPage() {
    const sel = 'a[href*="/releases/tag/"], a[href*="/tree/"][class*="Link--primary"]';
    for (const a of document.querySelectorAll(sel)) {
      if (G.isOurs(a) || a.dataset[DONE] || a.closest('nav, header, [role="menu"], [role="dialog"]')) continue;
      const m = (a.getAttribute('href') || '').match(/\/(?:releases\/tag|tree)\/([^?#]+)/);
      const name = G.cleanBranch(m ? safeDecode(m[1]) : a.textContent);
      // Only the heading link per tag row, not "Notes"/"Downloads" links.
      if (!name || (a.textContent || '').trim() !== name) continue;
      a.dataset[DONE] = '1';
      a.insertAdjacentElement('afterend', smallCopy(name, 'tag'));
    }
  }

  G.refCopy = {
    matches: (path) => REPO_PATH.test(path),
    run() {
      decoratePickerMenus();
      if (/^\/[^/]+\/[^/]+\/tags(?:\/|$)/.test(location.pathname)) decorateTagsPage();
    },
  };
})();
