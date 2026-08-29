## ADDED Requirements

### Requirement: AutoScope marks a subtree
`<AutoScope derive>` and `<AutoScope ignore>` SHALL render their children inside a `<div style="display:contents" data-webmcp="derive"|"ignore">`, on the server as well as on the client; changing the prop SHALL change the attribute in place without remounting the children.

#### Scenario: Scope around a toolbar
- **GIVEN** `<AutoTools mode="opt-in">` wrapping an app whose toolbar is inside `<AutoScope derive>`
- **THEN** only the toolbar's buttons derive, and switching the scope to `ignore` releases them with `reason: "ignored"`

## MODIFIED Requirements

### Requirement: Props follow the engine
`root`, `prefix`, `discover`, `maxResultItems`, `mode` and `onTool` SHALL be passed to the engine; a change of `root`, `prefix`, `discover`, `maxResultItems` or `mode` SHALL restart it; `onTool` SHALL be read live without a restart.

#### Scenario: Prefix change
- **WHEN** `prefix` changes from "" to "todo_"
- **THEN** the tools re-register under the new names

#### Scenario: Mode change
- **WHEN** `mode` changes from "opt-out" to "opt-in" on an unmarked TodoMVC
- **THEN** every derived tool is released and `tools()` is empty until something is marked
