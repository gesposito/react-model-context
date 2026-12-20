/**
 * The slice of Puppeteer's `page.webmcp` the driver uses. Keeping it to this
 * interface is what lets `drive` run against a stub in the suite, and what
 * bounds the damage when the experimental API moves between Puppeteer
 * releases.
 */
export interface WebmcpLike {
  tools(): readonly WebmcpTool[];
  /**
   * The payload is `unknown` because the four events carry four different
   * shapes and only a few fields of each reach the transcript; `drive` reads
   * them through narrowing helpers rather than trusting a declared shape.
   */
  on(event: WebmcpEventName, listener: (payload: unknown) => void): unknown;
  off?(event: WebmcpEventName, listener: (payload: unknown) => void): unknown;
}

/** One tool descriptor as the browser reports it. */
export interface WebmcpTool {
  readonly name: string;
  readonly description?: string | null;
  /** Chrome 152 hands this over as a JSON string; `parseSchema` normalises it. */
  readonly inputSchema?: unknown;
  readonly annotations?: unknown;
  execute(input: unknown): Promise<WebmcpExecuteResult>;
}

/** What `tool.execute(input)` resolves to; Chrome 152 returns `output` as a string. */
export interface WebmcpExecuteResult {
  readonly status?: string | null;
  readonly output?: unknown;
  readonly errorText?: string | null;
}

export type WebmcpEventName =
  "toolsadded" | "toolsremoved" | "toolinvoked" | "toolresponded";

/** One step of a drive. A steps script is a JSON array of these. */
export type Step =
  | { readonly list: true }
  | {
      readonly call: string;
      readonly input?: Readonly<Record<string, unknown>>;
    }
  | { readonly wait: number }
  | { readonly expect: string; readonly equals: unknown };

/** A tool as the transcript records it, with `inputSchema` parsed. */
export interface TranscriptTool {
  name: string;
  description: string | null;
  inputSchema: unknown;
  annotations: unknown;
}

/** One `call` step. `missing` marks a tool the browser never listed. */
export interface TranscriptCall {
  tool: string;
  input: Record<string, unknown>;
  status: string | null;
  ms: number;
  errorText: string | null;
  result: unknown;
  missing?: true;
}

/** One `page.webmcp` event, stamped with its offset in milliseconds from the drive's start. */
export interface TranscriptEvent {
  at: number;
  type: WebmcpEventName;
  tools?: string[];
  id?: string | number | null;
  tool?: string | null;
  input?: unknown;
  status?: string | null;
  output?: unknown;
  errorText?: string | null;
}

/** One `expect` step: the pointer it read, what it wanted and what it found. */
export interface TranscriptCheck {
  pointer: string;
  equals: unknown;
  actual: unknown;
  ok: boolean;
}

/** Everything a drive saw, and the artifact `mcd` prints on stdout. */
export interface Transcript {
  url: string;
  browser: string | null;
  tools: TranscriptTool[];
  calls: TranscriptCall[];
  events: TranscriptEvent[];
  checks: TranscriptCheck[];
  consoleErrors: string[];
  ok: boolean;
}

export interface DriveOptions {
  /** Recorded in the transcript; the launcher passes the page's URL. */
  url?: string;
  /** Recorded in the transcript; the launcher passes `browser.version()`. */
  browser?: string | null;
  /** Merged into a call's input as `as` when the tool's schema declares that property. */
  as?: string;
  /** Live list the launcher appends page errors to; copied into the transcript at the end. */
  consoleErrors?: readonly string[];
  /** Called for every recorded event, so `mcd watch` can stream it as it arrives. */
  onEvent?: (event: TranscriptEvent) => void;
  /** Progress for a human, on stderr under `mcd`. */
  onProgress?: (line: string) => void;
  /** After the steps, keep recording events until this aborts. `mcd watch` passes its interrupt. */
  until?: AbortSignal;
  /** Clock and sleep, injected so the suite does not wait in real time. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}
