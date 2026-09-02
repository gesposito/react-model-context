## Context

The workspace root is `private: true` with no `license` field; each package under `packages/` already declares MIT. The README's table is the first thing a visitor reads. See proposal.md.

## Public API

None.

## Decisions

**D1. One line for the site, under the table.** The site is the library's only deployment; naming it once beside the packages tells a visitor where to see them run without turning the README into a tour.

**D2. "not published to npm" rather than "private".** The package is in the repository and MIT like the rest; what it is not is on the registry. The words say that.

## Risks / Trade-offs

- [The site repository is not public yet when this lands] → the owner creates the library's repository first, then the site's; the link resolves within the hour.

## Deviation

**2026-09-02 — the site line names the repository, not its URL.** The proposal and task
1.1 first asked the README line to name the demo site's repository by its GitHub URL.
That URL carries a personal handle, and the repository's privacy rule keeps a personal
handle out of every tracked file — the proposal and the task line included — so all
three name the repository by its name, `withreact`, and link only the live site,
https://webmcp.withreact.com. A visitor still learns where the packages run, and the
handle stays out of the tree.
