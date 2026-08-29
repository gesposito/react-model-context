## MODIFIED Requirements

### Requirement: Options from the script tag
The script SHALL read `data-prefix`, `data-discover` (`lists` default, `controls`), `data-root` (a CSS selector resolved once), `data-hud` (`off`) and `data-mode` (`opt-out` default, `opt-in`) from `document.currentScript`; an unknown `data-discover` SHALL fall back to `lists` and an unknown `data-mode` SHALL warn and fall back to `opt-out`; a `data-root` that matches nothing or is invalid SHALL warn and use the document; every option SHALL have a default when `currentScript` is null.

#### Scenario: All four attributes
- **GIVEN** `data-prefix="todo_" data-discover="controls" data-root="#app" data-hud="off"`
- **THEN** only `#app`'s tools register, named `todo_*`, and no panel exists

#### Scenario: Mode from the script tag
- **GIVEN** the four attributes above plus `data-mode="opt-in"` and one button inside `#app` marked `data-webmcp="derive"`
- **THEN** only that button's tool registers, named `todo_*`

#### Scenario: Unknown mode
- **GIVEN** `data-mode="whitelist"`
- **THEN** one console warning is emitted and the engine runs in opt-out mode
