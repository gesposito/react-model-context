# declarative-forms Specification

## Purpose
Declarative forms let Chrome register a `<form toolname>` as a tool on its own; this capability types the attributes for React and bridges Chrome's agent-invoked submit to a React handler without breaking a human's submit.

## Requirements

### Requirement: Attribute types
Importing `react-model-context/jsx` SHALL type `toolname`, `tooltitle`, `tooldescription` and `toolautosubmit` on `<form>` and `toolparamtitle` / `toolparamdescription` on `<input>`, `<select>` and `<textarea>`, and the attributes SHALL render to the DOM unchanged.

#### Scenario: Rendered attributes
- **WHEN** `<form toolname="start_timer" tooldescription="Starts">` with a `toolparamdescription` input renders
- **THEN** the DOM elements carry those attributes verbatim and the file typechecks

### Requirement: Agent submit is answered through respondWith
For a submit whose native event has `agentInvoked === true` and a `respondWith` function, the `onSubmit` returned by `useAgentSubmit(handler)` SHALL call `preventDefault()`, SHALL call `respondWith(promise)` before running anything else, SHALL run `handler(form, event)` inside `startTransition`, and SHALL resolve the promise with the handler's result (`undefined` becoming `null`).

#### Scenario: Order of operations
- **WHEN** an agent submit is dispatched
- **THEN** `respondWith` was called before `handler` ran, the default was prevented and the promise resolves with the handler's return value

### Requirement: Handler errors become data
A thrown handler error SHALL resolve the promise with `{ ok: false, error: { code, message } }` where `code` is the error's name or `EXECUTE_FAILED`; `onError` SHALL map the error, and a throwing `onError` SHALL produce a failure from the mapper's error.

#### Scenario: Thrown error
- **WHEN** the handler throws `new TypeError("bad")`
- **THEN** the agent receives `{ ok: false, error: { code: "TypeError", message: "bad" } }`

### Requirement: Human submit passes through
A submit without `agentInvoked` SHALL NOT be prevented, so a React `action` or a native submit proceeds, and `onHumanSubmit` SHALL run for it.

#### Scenario: Human click
- **WHEN** a human submits the form
- **THEN** `onHumanSubmit` runs, the event is not prevented and `respondWith` is never called

### Requirement: Agent submits appear in the activity feed
An agent submit SHALL open an entry in the nearest registry's activity feed under the form's `toolname` with the form fields as arguments (files as `[file <name>]`) and settle it with the result.

#### Scenario: Feed entry
- **WHEN** an agent submits a form with `minutes=5` under a `<ModelContextProvider>`
- **THEN** the registry's feed holds an entry `tool: "start_timer"`, `args: '{"minutes":"5"}'`, `status: "ok"`

### Requirement: Server render
A form using `useAgentSubmit` SHALL render on the server without errors.

#### Scenario: renderToString
- **WHEN** the form component is rendered with `renderToString`
- **THEN** the markup contains the `toolname` attribute and no error is thrown
