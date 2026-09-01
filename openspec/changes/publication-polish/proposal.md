## Why

The repository goes public before the submission closes. A first visitor meets three small things: the root `package.json` has no `license` field beside the MIT LICENSE file; the README's package table says `private:` for `model-context-drive`, which reads as "not in this repository" when it means "not published to npm"; and the README never names the demo site that vendors these packages.

## What Changes

- Root `package.json`: `"license": "MIT"`.
- README package table: the `model-context-drive` row starts "not published to npm:" instead of "private:".
- README: one line under the table naming the demo site's repository, https://github.com/gesposito/withreact, and the live site, https://webmcp.withreact.com.

## Non-goals

- Any code change; publishing to npm; a README restructure.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- none; metadata and wording only, so the change sets `skip_specs: true`.

## Impact

- Changed: `package.json`, `README.md`.
