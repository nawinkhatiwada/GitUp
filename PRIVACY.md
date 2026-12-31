# GitUp — Privacy Policy

_Last updated: 2026-12-31_

GitUp is a browser extension that adds branch information, copy buttons, branch filters and file download buttons to
github.com.

## What GitUp does with data

- **Runs only on `https://github.com/*`.** It reads the GitHub page you are viewing to find branch and tag names.
- **Talks only to GitHub.** These requests are made by your browser with your existing GitHub session, exactly as if you
  opened those pages yourself:
  - **PR lists and tag-triggered Actions runs:** pages from github.com (e.g. a PR page, a PR hovercard, or the "branches
    containing this commit" fragment), to show branch names.
  - **Pull request Actions tab:** the pull request's Commits page and the repository's Actions page for its branch, requested
    when you open a pull request, to list its workflow runs. The page of the run you
    are viewing is requested when you open the tab, and again every 15 seconds while it is in progress. While any
    run is in progress, the list is also refreshed every 30 seconds. These include the GitHub usernames of people who started a run.
    They are kept only in the page's memory.
  - **Branch filter:** the repository's branch list, requested when you open "Filter by", and its Activity page, requested
    when you use "Created by". These include branch names, dates, and the GitHub usernames of people who created or last
    committed to a branch. They are used only to show the filter and its results.
  - **File downloads:** the file you click to download. GitHub serves it from raw.githubusercontent.com.
- **Keeps a short-lived cache** of branch names in your browser's `sessionStorage` for github.com
  (expires after 10 minutes and is cleared when the tab closes). Branch filter data, including usernames, is kept only in
  the page's memory and is gone when you reload or close the page.
- **Remembers one setting:** whether you chose to show bot pull requests, in your browser's `localStorage` for github.com.
- **Clipboard:** writes a branch/tag name to your clipboard only when you click a copy button. It never reads your clipboard.

## What GitUp does NOT do

- No analytics, tracking, telemetry or advertising.
- No data is sent to the developer or any third party. There is no GitUp server.
- No personal information, credentials, or browsing history is collected, stored, sold or shared.

## Permissions

GitUp requests no special browser permissions. It only declares a content script for `https://github.com/*`.

## Contact

Developer: Nabin Khatiwada — https://github.com/nawinkhatiwada

Questions or issues: https://github.com/nawinkhatiwada/GitUp/issues
