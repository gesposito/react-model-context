# panel-catalog Specification

## Purpose
Lets a product tell the panel what the registry cannot know about its tools - grouping, badges, reasons, samples, and what the page withholds on purpose - so the panel reads as the product's own.

## Requirements

### Requirement: Groups
`catalog.groups` SHALL render in order with their `title`, each with its live count, or `appeared N s ago` for the first 30 s after its first tool went live; a group key used by an entry but not declared SHALL become a group titled after the key; an entry without a group SHALL join the ungrouped tools.

#### Scenario: Groups in order with counts
- **GIVEN** groups core, vote, selection and two live core tools
- **THEN** the sections render in that order and core reads `2`

### Requirement: Entries
Each entry SHALL map a registered name to its `group`, `badges` (`read-only`, `asks-you`, `destructive`, `form`), `sample` (seeds the console), `note` (the reason while not live) and `tag` (a chip ahead of the badges); a tool the catalog does not name SHALL show the badges derived from the browser's annotations (`read-only` from `readOnlyHint`, `consequential` from `consequentialHint`).

#### Scenario: Tag and badges
- **GIVEN** an entry with `tag: "3 notes"` and `badges: ["destructive"]`
- **THEN** the row shows the chip before the destructive badge

#### Scenario: Badges from annotations
- **GIVEN** no entry for `list_todos` registered with `readOnlyHint: true`
- **THEN** its row shows `read-only`

### Requirement: Reasons for tools that are off
A tool that is not live SHALL show, in this order of precedence, its entry's `note`, its group's `hint`, or its registry status (`scope off` for a disabled sticky tool).

#### Scenario: Group hint as the reason
- **GIVEN** the vote group with `hint: "vote phase"` and no live vote tool
- **THEN** each vote tool reads `vote phase` under `not right now`

### Requirement: Withheld
`catalog.withheld` SHALL list names the page never registers under `never` with their `why`; `withheldNote` SHALL replace that list with one line; the heading of the tools the catalog does not name SHALL be `ungroupedTitle`, defaulting to `not in the catalog` when the catalog has entries and `tools` otherwise.

#### Scenario: Withheld list
- **GIVEN** `withheld: [{ name: "board.decide", why: "deciding stays human" }]`
- **THEN** a `never` row reads `board.decide` with the reason and `data-status="withheld"`

#### Scenario: Derived mode note
- **GIVEN** `ungroupedTitle: "derived"` and `withheldNote: "nothing is withheld: the deriver registers whatever it can click"`
- **THEN** the heading reads `derived` and the note replaces the withheld list
