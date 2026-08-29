# auto-engine Specification

## Purpose
Derives a small, stable WebMCP tool set from what a React page renders, registers it through a registry, and keeps it in step with the page, so an app gets tools before anyone authors them.

## Requirements

### Requirement: List derivation from an array prop
The engine SHALL recognise a `<ul>`/`<ol>` whose `<li>` rows are rendered by a component receiving a record object (`id`, `_id`, `key` or `uuid`) that is also an element of an array prop on an ancestor component, and SHALL register one read-only `list_<items>` tool named after that prop (singular/plural slugs, lower-case snake_case, at most 40 characters).

#### Scenario: Four tools from an empty list, seven once a row exists
- **GIVEN** a page rendering an empty keyed list with an entry field, one page-level button and filter links
- **WHEN** the engine starts
- **THEN** it registers `list_<items>`, `add_<item>`, one tool for the button and `set_filter`
- **AND WHEN** one row is rendered with a toggle checkbox, a double-click edit trigger and a remove button
- **THEN** `set_<item>_<flag>`, `edit_<item>` and `delete_<item>` join, and the descriptors of the first four are byte-identical to before

#### Scenario: A filter that hides every row keeps the list recognised
- **GIVEN** a list whose current filter renders zero rows
- **WHEN** the engine scans
- **THEN** the list tools keep the name derived from the array prop and the snapshot lists every record with `visible: false`

### Requirement: Snapshot results
The `list_<items>` tool SHALL return `{ ok: true, filter, counts, <items>, truncated, total }` where each item carries its id, its text and boolean fields as inferred from the first row and `visible`; `counts` SHALL carry `total` and, when a boolean field is known, the flagged and remaining counts.

#### Scenario: Snapshot of a list with one flagged row
- **WHEN** `list_todos` is called on two todos of which one is completed
- **THEN** the result has `total: 2`, `counts.completed: 1`, `counts.remaining: 1` and two items with `id`, `title`, `completed` and `visible`

### Requirement: Entry field derivation
The engine SHALL derive `add_<item>` from the first text-like field outside the list that has a React `onKeyDown` handler (Enter strategy) or sits in a form with a React `onSubmit` handler (submit strategy), SHALL type into it the way a user does (native value setter plus `input`) and SHALL report `no_effect` when the app added nothing.

#### Scenario: Add through the Enter strategy
- **WHEN** `add_todo` is called with `{ text: "Milk" }` on a field with `onKeyDown`
- **THEN** the field receives the value and an Enter keydown, and the result carries the created record under `diff.added` with its id

#### Scenario: Empty text is rejected
- **WHEN** `add_todo` is called with `{ text: "  " }`
- **THEN** the result is `{ ok: false, error: { code: "invalid_args" } }` and nothing was typed

### Requirement: Page-level button derivation
The engine SHALL register one click tool per distinct accessible name among page-level buttons (`button`, `[role=button]`) outside the list that have a React `onClick` handler; same-named buttons collapse into one tool bound to the first in DOM order; a button without a name yields no tool; the tool carries `consequentialHint`.

#### Scenario: Click tool for a named button
- **WHEN** a page renders `<button onClick>Clear completed</button>`
- **THEN** a tool `clear_completed` exists whose call clicks the button and returns the list diff it caused

#### Scenario: Hidden button fails typed
- **WHEN** the app hides the button and `clear_completed` is called
- **THEN** the result is `{ ok: false, error: { code: "unavailable" } }`

### Requirement: Filter derivation
The engine SHALL derive one `set_filter` tool from the hash links (`a[href^="#"]`) with text outside the list, with an enum of their slugs; calling it with the current filter SHALL return `{ noop: true }`; an unknown value SHALL fail with `invalid_args` listing the options.

#### Scenario: Switch the filter
- **WHEN** `set_filter` is called with `{ filter: "active" }`
- **THEN** the "Active" link is clicked, the result reports `filter: "active"` and the items carry `visible` flags for that filter

### Requirement: Per-row tools target by id or text
`set_<item>_<flag>`, `edit_<item>` and `delete_<item>` SHALL accept `id` (from the list tool) or the record's text field; a text that matches several records SHALL fail with `ambiguous` and `candidates`; an unknown target SHALL fail with `not_found`; a row without the affordance SHALL fail with `unsupported`.

#### Scenario: Toggle by text
- **WHEN** `set_todo_completed` is called with `{ title: "Milk" }`
- **THEN** the row's checkbox is clicked and `diff.changed` carries before and after

#### Scenario: Ambiguous text
- **GIVEN** two todos titled "Milk"
- **WHEN** `delete_todo` is called with `{ title: "Milk" }`
- **THEN** the result is `{ ok: false, error: { code: "ambiguous" }, candidates: [...] }` and nothing was deleted

#### Scenario: Bulk set through the bulk checkbox
- **WHEN** `set_todo_completed` is called with `{ all: true }` and every row is shown
- **THEN** the page's bulk checkbox is clicked once and every record ends flagged

### Requirement: Hidden rows are reached through the filters
When the target row is not rendered, the engine SHALL switch the filter (the "all" link first) to render it, act, and restore the original filter; the result SHALL carry `filterSwitched`; when no filter renders it the call SHALL fail with `not_rendered`.

#### Scenario: Edit a row hidden by the current filter
- **GIVEN** the filter "Active" and a completed todo "Milk"
- **WHEN** `edit_todo` is called with `{ title: "Milk", newTitle: "Oat milk" }`
- **THEN** the filter is switched, the edit flow (double-click, type, Enter) runs, the filter is restored and the result carries `filterSwitched`

### Requirement: Every action result carries the diff and counts
Every successful action result SHALL be `{ ok: true, action, diff: { added, removed, changed, truncated }, counts: { before, after }, filter, <items>, truncated, total }`; lists inside a result SHALL be capped at `maxResultItems` (default 50) with `truncated: true` marking a cut.

#### Scenario: Result cap
- **GIVEN** `maxResultItems: 2` and three todos
- **WHEN** any action tool is called
- **THEN** the result's item list has two entries and `truncated: true`

### Requirement: Typed failures, never exceptions
A derived tool SHALL never throw; failures SHALL be `{ ok: false, error: { code, message } }` with `code` one of `unavailable`, `not_found`, `ambiguous`, `invalid_args`, `no_effect`, `unsupported`, `not_rendered`, `internal`, and SHALL carry the current snapshot fields.

#### Scenario: An app handler that throws
- **WHEN** the app's click handler throws during a derived call
- **THEN** the call resolves with `error.code: "internal"` and the page keeps working

### Requirement: Calls are serialised
Derived tool calls SHALL run one at a time in arrival order, so a call never observes the DOM of another call in flight.

#### Scenario: Two concurrent adds
- **WHEN** `add_todo` is called twice without awaiting
- **THEN** both records exist and each result's `diff.added` holds exactly its own record

### Requirement: Annotations and sensitivity
Every derived tool SHALL carry `untrustedContentHint: true`; the list tool `readOnlyHint: true`; button and delete tools `consequentialHint: true`. Password-like fields (`type=password`, credential autocompletes, names matching password/secret/token/otp/cvv/card/iban/ssn/pin) SHALL never be driven or read.

#### Scenario: A password field is skipped as the entry
- **GIVEN** a password input before the todo entry in DOM order, both with `onKeyDown`
- **WHEN** the engine scans
- **THEN** `add_<item>` binds to the todo entry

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

### Requirement: Authored tools replace derived ones by name
When application code claims a derived tool's name in the same registry, the derived tool SHALL be released with `reason: "overridden"` and the authored descriptor served; when the claim is released the derived tool SHALL return; a name claimed before the engine started SHALL never be acquired by it.

#### Scenario: Hook takes add_todo
- **WHEN** an authored `add_todo` registers in the registry
- **THEN** the browser lists the authored descriptor once and `tools()` shows the derived `add_todo` as released, overridden
- **AND WHEN** the authored tool unregisters
- **THEN** the derived `add_todo` registers again

### Requirement: Prefix, onTool and discover
A `prefix` SHALL be prepended to every derived name; `onTool(def, { kind })` SHALL run before registration, `false` vetoing (`reason: "vetoed"`) and a returned definition replacing; `discover: "controls"` SHALL skip the list and per-row tools and keep the entry, buttons and filters.

#### Scenario: Prefix and veto
- **GIVEN** `prefix: "todo_"` and `onTool` returning `false` for kind `delete`
- **THEN** every tool is named `todo_*` and no delete tool registers

### Requirement: Name stability for a control whose accessible name changes
A control SHALL keep the tool it first produced when its accessible name changes while the element stays connected; the tool's name and descriptor SHALL not change and its call SHALL still act on that element.

#### Scenario: A toggle named after the live count
- **GIVEN** a button whose label reads "WebMCP on · 21 tools" derived as `webmcp_on_21_tools`
- **WHEN** the label becomes "WebMCP on · 22 tools" and a scan runs
- **THEN** the tool set is unchanged: one tool, still `webmcp_on_21_tools`, bound to that button, and the registry counted no tool-set change

### Requirement: Bounded growth
A scan SHALL NOT register a button tool whose slug differs from an existing derived button tool's slug only in digits; the number of tools the engine holds SHALL never exceed `maxTools` (default 64), and reaching it SHALL warn once on the console and report further candidates in `tools()` with `status: "released", reason: "capped"` — the `maxTools` of them nearest the cut and no more, so the report does not grow with the page. Slots under the cap SHALL be admitted in a fixed priority regardless of discovery order: the list tool, the entry tool, `set_filter`, the per-row tools (`set_*`, `edit_*`, `delete_*`), then page-level buttons in document order; a page-level button holding a slot SHALL yield it (`reason: "capped"`) when a higher-priority intent appears in a later scan, and SHALL be acquired again with the same descriptor when a slot frees.

#### Scenario: Digits-only variant is not a new tool
- **GIVEN** a derived `page_1_of_5` tool
- **WHEN** a second button named "Page 2 of 5" appears
- **THEN** no `page_2_of_5` tool registers

#### Scenario: The cap holds
- **GIVEN** `maxTools: 3`
- **WHEN** five distinct buttons render
- **THEN** three tools register, one console warning is emitted and `tools()` lists two entries as capped

#### Scenario: The report stays bounded
- **GIVEN** `maxTools: 3`
- **WHEN** twelve distinct buttons render
- **THEN** three tools register and `tools()` lists three capped entries, the three next in document order

#### Scenario: Structure outranks buttons
- **GIVEN** `maxTools: 8` and a page with a two-row todo list, an entry field, three filter links and ten distinct page-level buttons
- **WHEN** the engine starts
- **THEN** the registered set is `list_todos`, `add_todo`, `set_filter`, `set_todo_completed`, `edit_todo`, `delete_todo` and the first two buttons in document order, and `tools()` lists the other eight buttons as capped

#### Scenario: A late list takes a button's slot
- **GIVEN** `maxTools: 4` and four distinct page-level buttons registered
- **WHEN** a todo list with an entry field renders and a scan runs
- **THEN** `list_todos` and `add_todo` register, the last two buttons in document order are released as capped, and the registry counted one tool-set change for the scan

### Requirement: Tools of controls that are gone are released
A derived tool whose target left the page SHALL be released with `reason: "gone"` after two consecutive scans without it, and SHALL be acquired again with the same descriptor when the target renders again: for a page-level button the target is gone when its element is disconnected and no page-level button carries its accessible name; for the list, the entry field and the filter links it is gone when the intent resolves to no connected element. A released tool SHALL give its slot back, so a candidate the cap turned away takes it on that same scan.

#### Scenario: A dialog's button
- **WHEN** the help dialog closes and two scans run
- **THEN** `got_it` is released, and reopening the dialog registers it again unchanged

#### Scenario: A list that unmounts frees its slots
- **GIVEN** `maxTools: 4`, a page of four distinct page-level buttons and a todo list with an entry field, so `list_todos`, `add_todo` and the first two buttons hold the slots
- **WHEN** the list and its entry field unmount and two scans run
- **THEN** `list_todos` and `add_todo` are released as gone, all four buttons are registered, and remounting the list registers both again with the descriptors they had

### Requirement: Lifecycle
`startAutoTools` SHALL return a controller with `stop()` (releases every derived tool, disconnects the observer, lets an in-flight call finish through the registry's drain), `tools()` (name, kind, status, reason per intent) and `rescan()`; the engine SHALL re-scan after DOM mutations in the root (coalesced to one scan per task) and after `data-webmcp` attribute changes.

#### Scenario: stop() drains an in-flight call
- **WHEN** `stop()` is called while `add_todo` is executing
- **THEN** the call resolves with its result, then every tool is unregistered and `tools()` reports them released

### Requirement: Client parity
The engine SHALL register the same tool set on the chrome152, chrome153 and chatgpt presets of the testing fake.

#### Scenario: Same names on every preset
- **WHEN** the same page starts under each preset
- **THEN** the sorted tool names are identical

### Requirement: Registry notifications cost no DOM work
On a registry notification the engine SHALL re-examine only the claims on the names holding a slot under `maxTools` (`registry.isClaimed(name, "app")`) and SHALL NOT read the DOM; a candidate the cap turned away holds nothing to release and SHALL be re-examined by the next scan instead. The ignore subtree (`data-webmcp="ignore"`) SHALL be re-evaluated only by a scan. The notification path SHALL keep answering an authored claim in a microtask, so the derived tool is released before the browser's next `getTools()` (Chrome commits the tool set once per task; the testing fake does the same).

#### Scenario: Settlement reads no DOM
- **GIVEN** an engine holding 40 derived tools on the `chrome152` fake, with a spy on `Element.prototype.closest` and `Document.prototype.querySelectorAll`
- **WHEN** the fake resolves each `registerTool` and the registry notifies its listeners 40 times
- **THEN** neither spy is called during those notifications, and `tools()` still lists 40 registered tools

#### Scenario: Settling costs a lookup per slot, not one per candidate
- **GIVEN** `maxTools: 8` on a page of 40 distinct page-level buttons, settled, with a spy on `registry.isClaimed`
- **WHEN** an authored tool sharing no name with a derived one is released and the registry notifies its listeners
- **THEN** the engine asks about the eight names holding a slot and about no other

#### Scenario: An authored claim is still answered before the next task
- **GIVEN** a derived `add_todo`
- **WHEN** an authored `add_todo` is acquired in the same registry
- **THEN** before the next macrotask `tools()` reports the derived `add_todo` as released, overridden, and the fake's tool set lists the authored descriptor once

#### Scenario: A subtree ignored after a notification is seen by the next scan
- **GIVEN** a derived `clear_completed` button tool
- **WHEN** the button's parent gains `data-webmcp="ignore"`
- **THEN** the attribute mutation triggers a scan and the next scan releases `clear_completed` with `reason: "ignored"`; a registry notification alone would not have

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
