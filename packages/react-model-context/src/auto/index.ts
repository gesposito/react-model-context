// The `react-model-context/auto` subpath: the deriver bound to a React tree.
// The engine itself lives in `model-context-auto` so the browser bundle and
// pages without React can use it without React on the import path; this entry
// adds the wrapper component and re-exports the engine's surface.

/** Marks the `subtree` wrapper; `display: contents` keeps it out of layout. */
export const SCOPE_ATTRIBUTE = "data-rmc-auto-scope";
