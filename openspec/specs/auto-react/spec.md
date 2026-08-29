# auto-react Specification

## Purpose
Binds the deriver to a React tree with one wrapper component, so a page gets derived tools from one import and one wrapper, no other app code, and hands names to the hooks that claim them.

## Requirements

### Requirement: AutoTools renders its children unchanged
`<AutoTools>` SHALL render its children with no wrapper element, start the engine in a mount effect on the whole document and stop it on unmount; server rendering SHALL emit the children and nothing else.

#### Scenario: No wrapper on the client
- **WHEN** `<AutoTools><App /></AutoTools>` mounts
- **THEN** the DOM equals `<App />` rendered alone and the derived tools register

#### Scenario: Server render
- **WHEN** the tree is rendered to a string
- **THEN** the output is the children's markup only and no registry call was made

### Requirement: subtree scope
With `subtree`, `<AutoTools>` SHALL wrap the children in `<div style="display:contents" data-rmc-auto-scope>` and derive from that element only; `subtree` SHALL take precedence over `root`.

#### Scenario: A list outside the scope stays out
- **GIVEN** a list inside the wrapper and one outside it
- **WHEN** the component mounts with `subtree`
- **THEN** only the inner list's tools register

### Requirement: Registry resolution and overrides
`<AutoTools>` SHALL register through the `registry` prop, else the nearest provider's registry, else the module default the hooks use; an authored hook of the same name in that registry SHALL replace the derived tool and hand it back on unmount; derived calls SHALL appear in that registry's activity feed.

#### Scenario: Hook and wrapper share the default registry
- **GIVEN** no provider
- **WHEN** a `useWebMCPTool({ name: "add_todo" })` mounts next to `<AutoTools>`
- **THEN** the browser lists one `add_todo`, the authored one, and the derived one returns when the hook unmounts

### Requirement: StrictMode costs one registration
Under React StrictMode the wrapper SHALL end with one registration per tool and no unregister/register churn observable through the fake.

#### Scenario: StrictMode mount
- **WHEN** the tree mounts under StrictMode
- **THEN** the fake counts one `registerTool` per derived tool

### Requirement: Props follow the engine
`root`, `prefix`, `discover`, `maxResultItems`, `mode` and `onTool` SHALL be passed to the engine; a change of `root`, `prefix`, `discover`, `maxResultItems` or `mode` SHALL restart it; `onTool` SHALL be read live without a restart.

#### Scenario: Prefix change
- **WHEN** `prefix` changes from "" to "todo_"
- **THEN** the tools re-register under the new names

#### Scenario: Mode change
- **WHEN** `mode` changes from "opt-out" to "opt-in" on an unmarked TodoMVC
- **THEN** every derived tool is released and `tools()` is empty until something is marked

### Requirement: hud prop
With `hud`, the wrapper SHALL mount the standalone HUD once for the component's lifetime (StrictMode included), remove it on unmount, say that WebMCP is off without a model context and switch to the tool list when one appears; a HUD the page refuses SHALL be a console warning and the tools SHALL still register.

#### Scenario: Context arrives after mount
- **GIVEN** no model context at mount
- **WHEN** one is installed
- **THEN** the same HUD host shows the tool list

### Requirement: AutoScope marks a subtree
`<AutoScope derive>` and `<AutoScope ignore>` SHALL render their children inside a `<div style="display:contents" data-webmcp="derive"|"ignore">`, on the server as well as on the client; changing the prop SHALL change the attribute in place without remounting the children.

#### Scenario: Scope around a toolbar
- **GIVEN** `<AutoTools mode="opt-in">` wrapping an app whose toolbar is inside `<AutoScope derive>`
- **THEN** only the toolbar's buttons derive, and switching the scope to `ignore` releases them with `reason: "ignored"`
