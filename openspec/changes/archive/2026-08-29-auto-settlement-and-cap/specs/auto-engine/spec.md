## ADDED Requirements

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

## MODIFIED Requirements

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
