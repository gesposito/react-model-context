## ADDED Requirements

### Requirement: Opt-in mode derives only marked controls
With `mode: "opt-in"` the engine SHALL treat an element as a candidate only when its nearest ancestor-or-self carrying `data-webmcp` says `derive`; an unmarked control SHALL NOT be derived and SHALL NOT appear in `tools()`. The list pattern SHALL apply when the `<ul>`/`<ol>` or an ancestor is marked `derive`; the entry field, page buttons and filter links SHALL each need a marker of their own or a marked ancestor. `mode` SHALL default to `"opt-out"`, which keeps the current behaviour.

#### Scenario: Only the marked button
- **GIVEN** `mode: "opt-in"` and a TodoMVC whose "Clear completed" button carries `data-webmcp="derive"` and nothing else is marked
- **WHEN** the engine starts
- **THEN** `clear_completed` is the only registered tool and `tools()` lists one entry

#### Scenario: Marking the app root is opt-out again
- **GIVEN** `mode: "opt-in"` and `data-webmcp="derive"` on the TodoMVC's root element
- **THEN** the same seven tools register as in opt-out mode

#### Scenario: Marking later derives later
- **GIVEN** `mode: "opt-in"` and no markers
- **WHEN** the list gains `data-webmcp="derive"`
- **THEN** the attribute mutation triggers a scan and `list_todos` plus the per-row tools register; removing the attribute releases them with `reason: "ignored"`

### Requirement: Markup names and describes a derived tool
`data-webmcp-name` on a button, entry field or filter link SHALL set the tool's name (the `prefix` still applies); `data-webmcp-item` on the list element SHALL set the singular noun the list-family names are built from; `data-webmcp-description` on any of them SHALL replace the generated description. A name that does not match the registry's tool-name pattern SHALL warn once and fall back to the generated slug. An explicit name SHALL NOT be subject to the digits-only folding rule, and under `maxTools` a button with an explicit name SHALL be admitted before buttons without one.

#### Scenario: Named button
- **GIVEN** a button labelled "Clear completed" with `data-webmcp-name="archive_done"` and `data-webmcp-description="Archive every completed todo"`
- **THEN** the registered tool is `archive_done` with that description and no `clear_completed` exists

#### Scenario: Item noun on the list
- **GIVEN** `<ul data-webmcp-item="note">` around rows rendered from `notes`
- **THEN** the tools are `list_notes`, `add_note`, `set_note_<flag>`, `edit_note` and `delete_note`

#### Scenario: Invalid name falls back
- **GIVEN** `data-webmcp-name="Clear Completed!"`
- **THEN** one console warning names the attribute and `clear_completed` registers

#### Scenario: Named buttons keep their digits and their slot
- **GIVEN** `maxTools: 2`, buttons "Page 1 of 5" and "Page 2 of 5" both carrying `data-webmcp-name` (`page_1`, `page_2`) and a third unnamed button
- **THEN** `page_1` and `page_2` register and the unnamed button is reported capped

### Requirement: Markup overrides annotations and sensitivity
`data-webmcp-consequential="true"` or `"false"` on a button or on a row's remove control SHALL set `consequentialHint` on the derived tool; `data-webmcp-sensitive` on a field SHALL make the engine treat it as sensitive: never driven, never read into a snapshot, never derived as the entry field.

#### Scenario: A harmless button
- **GIVEN** a "Show help" button with `data-webmcp-consequential="false"`
- **THEN** its tool's annotations carry `consequentialHint: false`

#### Scenario: A sensitive note field
- **GIVEN** a text input with `data-webmcp-sensitive` and a React `onKeyDown`
- **THEN** no `add_*` tool derives from it and a scan reads nothing from it

### Requirement: Controls of a declarative tool form are left to the browser
The engine SHALL NOT derive from any element inside a `<form>` that carries a `toolname` attribute, in either mode; such a form is a tool through the browser's declarative API already.

#### Scenario: Declarative sprint form
- **GIVEN** a `<form toolname="sprint.start">` containing a text field with a React `onKeyDown` and a submit button
- **THEN** neither an entry tool nor a button tool derives from them, while a button outside the form still does

### Requirement: Markup changes are live
The observer SHALL watch every `data-webmcp*` attribute (`data-webmcp`, `-name`, `-item`, `-description`, `-consequential`, `-sensitive`) so a change re-scans in the next task; a changed name or description SHALL update the tool's descriptor through the registry as one tool-set change, and a name change SHALL keep the tool bound to the same element.

#### Scenario: Description edited in place
- **GIVEN** a registered `clear_completed`
- **WHEN** its button's `data-webmcp-description` changes
- **THEN** the fake's descriptor shows the new description and the budget counted one change

## MODIFIED Requirements

### Requirement: Opt-out with data-webmcp="ignore"
The engine SHALL never derive from an element whose nearest ancestor-or-self carrying `data-webmcp` says `ignore`; `data-webmcp="derive"` on a closer element SHALL re-include it. A tool whose target opts out after derivation SHALL be released (`reason: "ignored"`) and re-acquired when the opt-out is lifted; a call on a target that opted out between the scan and the call SHALL fail with `unavailable`.

#### Scenario: Opt-out after derivation
- **WHEN** the list's ancestor gains `data-webmcp="ignore"`
- **THEN** the list, set, edit and delete tools are released and `tools()` reports them with `reason: "ignored"`
- **AND WHEN** the attribute is removed
- **THEN** they are acquired again with the same descriptors

#### Scenario: Derive inside an ignored subtree
- **GIVEN** `data-webmcp="ignore"` on the app root and `data-webmcp="derive"` on the "Clear completed" button
- **THEN** `clear_completed` is the only registered tool
