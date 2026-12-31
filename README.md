<p align="center">
  <img src="icons/icon128.png" width="96" alt="GitUp logo">
</p>

<h1 align="center">GitUp – Pro tools for GitHub</h1>

<p align="center">
  A tiny Chrome extension that makes github.com feel pro: copy branches in one click, see them on PR lists and in
  Actions, hide bot PRs, filter branches, download files, and scroll to top.
</p>

<p align="center">
  <img alt="Manifest V3" src="https://img.shields.io/badge/manifest-v3-2ea44f">
  <img alt="No permissions" src="https://img.shields.io/badge/permissions-none-2ea44f">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue">
</p>

---

![Base ← head branches on every row of PR lists](store/screenshot-1.png)

![Branch & tag chips with copy in GitHub Actions](store/screenshot-2.png)

## Features

### Pull requests
- A bar under the PR title showing `INTO <base> ← FROM <head>`, each with a one-click copy button.
- Fork PRs show `user:branch`, but copying gives just `branch`, ready for `git checkout`.
- An **Actions** tab next to **Checks** shows GitHub's run screen (jobs, graph, annotations) without leaving the pull
  request. Its workflow runs are listed on the left and the
  selected one opens on the right; a run in progress refreshes by itself. Jobs with their step logs, Usage and the
  Workflow file open there too. An icon on the tab shows
  whether the latest runs passed, failed or are still running.

### Pull request lists
- Every row on `/owner/repo/pulls` and your global `/pulls` dashboard shows `<base> ← <head>` with copy buttons.
- Works on private repos too. Branches are fetched from github.com with your existing session (4 at a time, cached for
  10 minutes per tab).
- Pull requests from Dependabot, Renovate and GitHub Actions are hidden by default on a repo's list. Turn on
  the **Bot PR** switch next to the Open/Closed tabs to show them; your choice is remembered. While they're hidden,
  the count on the list's **Pull requests** tab leaves them out too. Searches you type and filtered
  links are left as they are.

### GitHub Actions
- **Runs list:** the branch or tag appears as a compact chip with a copy button under each run title.
- **Run detail pages:** GitHub's branch label is restyled in place with a copy button.
- Branches are green and tags are amber. Tag-triggered runs also show the branch the tag points into:
  `v1.2.0 ⧉ on ⑂ main ⧉`.

### Repo file lists
- Every file in a repo's file list (root and any folder) gets a download button, so you can save it without opening
  the file first. It works on private repos too, using your existing session.

### Branch and tag names
- Every branch and tag in a repo's branch/tag picker has a copy button, and so does every tag on the **Tags** page.

### Branches page
- A **Filter by** menu next to the title on the **Branches**, **Active**, **Stale** and **All** views filters by creator,
  last commit author, last update and name prefix, across every page of that view. The search box narrows the results too.
- Creators come from the repo's Activity page and load only when you use **Created by**. Very old branches may show as
  "Unknown".

### Every page
- A floating **scroll to top** button appears in the bottom-right corner once you scroll down, handy on long pull requests.

Copying shows a checkmark and a toast. Styling follows GitHub's own theme, so light and dark mode both work.

## Install

### Chrome Web Store
[Install GitUp from the Chrome Web Store](https://chromewebstore.google.com/detail/hbgdpcpbmnfanijdfgplmladldbeccgd)

### From source
1. Download or clone this repo:
   ```
   git clone https://github.com/nawinkhatiwada/GitUp.git
   ```
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `GitUp` folder.
4. Refresh any open GitHub tabs.

Works in Chrome, Edge, Brave, Arc and other Chromium browsers.

## Privacy

GitUp has **no tracking, no analytics and no servers**. It runs only on `https://github.com/*`, talks only to
GitHub using your existing session, and asks for no browser permissions. See the full
[privacy policy](PRIVACY.md).

## Development

```
manifest.json                     MV3 manifest (no permissions needed)
src/utils.js                      icons, clipboard, toast, branch parsing helpers
src/branches.js                   PR base/head detection + branch chip rendering (shared)
src/features/pr-branches.js       PR base/head bar
src/features/pr-actions.js        "Actions" tab with this PR's run screen
src/features/pr-list-branches.js  base/head per row on PR lists
src/features/pr-list-bots.js      hides bot PRs + "Bot PR" switch on repo PR lists
src/features/actions-branches.js  Actions branch copy buttons
src/features/branch-filter.js     "Filter by" on the Branches page
src/features/scroll-top.js        floating scroll-to-top button
src/main.js                       runs features on load + GitHub SPA navigation
src/styles.css
```

Each feature exposes `{ matches(pathname), run() }` and is registered in `src/main.js`. `run()` must be idempotent
because it's re-invoked on DOM changes.

After editing code, click the reload icon on the extension card in `chrome://extensions`, then refresh GitHub.

GitHub changes its markup often, so detection uses layered fallbacks (classic selectors → link heuristics → text
parsing). If something stops appearing, check the selectors in the relevant feature file.

### Releasing

```
python3 scripts/make_icons.py        # regenerate icons/ and store/ promo tiles (needs Pillow)
python3 scripts/make_screenshots.py  # store/raw/*.png -> store/screenshot-N.png
./scripts/package.sh                 # -> dist/gitup-<version>.zip for the Chrome Web Store
```

Bump `version` in `manifest.json` for every store upload. Store listing copy and privacy answers live in
[`store/LISTING.md`](store/LISTING.md).

## Contributing

Bug reports and PRs are welcome. Please [open an issue](https://github.com/nawinkhatiwada/GitUp/issues) if a
feature stops working after a GitHub UI change, and include the page URL pattern.

## Author

Nabin Khatiwada · [@nawinkhatiwada](https://github.com/nawinkhatiwada)

## License

MIT, see [LICENSE](LICENSE).
