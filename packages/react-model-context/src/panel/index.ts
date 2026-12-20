// Public surface of the panel entry: <AgentPanel>, the tool-set view model
// behind it and the helpers a page's own status pill can share with it.
export { AgentPanel } from "./panel";
export type {
  AgentPanelProps,
  PanelBadge,
  PanelCatalog,
  PanelCatalogEntry,
  PanelCatalogGroup,
  PanelLayout,
  PanelTheme,
  PanelWithheld,
} from "./panel";
export { mountAgentPanel } from "./mount";
export { HOST_TAG } from "./styles";
export { describeClient, executeRegisteredTool, useToolsView } from "./view";
export type {
  ClientDescription,
  ToolsView,
  ToolView,
  ToolViewSource,
} from "./view";
