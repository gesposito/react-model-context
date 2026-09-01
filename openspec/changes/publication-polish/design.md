## Context

The workspace root is `private: true` with no `license` field; each package under `packages/` already declares MIT. The README's table is the first thing a visitor reads. See proposal.md.

## Public API

None.

## Decisions

**D1. One line for the site, under the table.** The site is the library's only deployment; naming it once beside the packages tells a visitor where to see them run without turning the README into a tour.

**D2. "not published to npm" rather than "private".** The package is in the repository and MIT like the rest; what it is not is on the registry. The words say that.

## Risks / Trade-offs

- [The site repository is not public yet when this lands] → the owner creates the library's repository first, then the site's; the link resolves within the hour.
