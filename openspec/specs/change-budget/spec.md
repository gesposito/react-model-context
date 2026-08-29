# change-budget Specification

## Purpose
The change budget counts what a ChatGPT-style host observes (tool-set changes and descriptor bytes) so pages stay under the host's cut-off, and exposes the numbers so other packages can build guards on them.

## Requirements

### Requirement: One change per macrotask
The registry SHALL count one change per macrotask in which the serialised tool set (sorted names, descriptions, closed schemas) differs from the last observation, however many registrations the macrotask contains; a StrictMode remount or a same-tick handoff SHALL NOT count.

#### Scenario: Batch of registrations
- **WHEN** five tools are acquired in one tick
- **THEN** `registry.budget.changes` is 1 after the macrotask

#### Scenario: Remount and handoff
- **WHEN** a tool is acquired, released and re-acquired in one tick, then handed to another holder in one tick
- **THEN** `changes` stays at 1

### Requirement: Warnings on the ChatGPT shim
In dev on the `chatgpt-shim` client the registry SHALL warn once when `changes` reaches 6 and once when it reaches 10, naming the limit; it SHALL warn when `descriptorBytes` exceeds 65,536.

#### Scenario: Sixth and tenth change
- **WHEN** a non-sticky tool is toggled until the tenth change
- **THEN** exactly two budget warnings are emitted, at the 6th and the 10th change

#### Scenario: Descriptor bytes
- **WHEN** a tool with a 70,000-byte description is registered on the chatgpt preset
- **THEN** a warning naming the byte limit is emitted

### Requirement: Sticky toggles spend nothing
A sticky holder toggled `enabled` eleven times SHALL never re-register and SHALL spend one change; a non-sticky holder toggled eleven times SHALL cost twelve changes and the registry SHALL have warned before the host cuts the page off.

#### Scenario: Sticky
- **WHEN** a sticky holder is disabled and enabled eleven times
- **THEN** the fake records one register and `changes` is 1

#### Scenario: Non-sticky
- **WHEN** a non-sticky holder is toggled eleven times on the chatgpt preset
- **THEN** `changes` is 12, the 6th and 10th warnings were emitted, and the fake's budget reports the page disabled

### Requirement: A scope that empties from inside its own execution costs one change
Registrations released while another released registration is still draining SHALL abort in the same task as the drained one, waiting at most 2 s; a re-acquire SHALL cancel a joined abort; a drain that ends in a re-acquire SHALL still run the joined aborts.

#### Scenario: Empty from inside execute
- **WHEN** a tool's `execute` releases three sibling tools and its own holder before returning
- **THEN** the four aborts land in one task and `changes` grows by 1

#### Scenario: Joined abort cancelled
- **WHEN** a joined sibling is re-acquired before the drain ends
- **THEN** its registration is kept

#### Scenario: Drain never settles
- **WHEN** the draining execution never settles
- **THEN** the joined aborts run on their own after 2 s

### Requirement: Budget is readable
`registry.budget` SHALL return a copy of `{ changes, descriptorBytes, warnAt: 6, limit: 10, byteLimit: 65536 }`, and the constants SHALL be exported as `CHANGE_BUDGET`, so a consumer can build a guard (the auto deriver's loop guard) on the numbers.

#### Scenario: Copy semantics
- **WHEN** a consumer mutates the object returned by `registry.budget`
- **THEN** the next read is unaffected
