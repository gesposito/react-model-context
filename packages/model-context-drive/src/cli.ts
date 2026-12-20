import { readFile } from "node:fs/promises";
import { drive } from "./drive.js";
import { launch } from "./launch.js";
import type { LaunchOptions, Session } from "./launch.js";
import type { Step, TranscriptEvent } from "./types.js";
import { USAGE } from "./usage.js";

/** The four commands the bin accepts. */
const COMMANDS = ["list", "call", "watch", "run"] as const;
type Command = (typeof COMMANDS)[number];

const VALUE_FLAGS = new Set(["--chrome", "--as", "--timeout"]);
const BOOLEAN_FLAGS = new Set(["--headful", "--help", "-h"]);

/** Exit codes, as the `agent-drivers` spec names them. */
const OK = 0;
const STEP_FAILED = 1;
const UNREACHABLE = 2;

/** Where the CLI writes and what it drives; the suite replaces every one of these. */
export interface CliDeps {
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  launch?: (url: string, options: LaunchOptions) => Promise<Session>;
  readFile?: (path: string) => Promise<string>;
  env?: Record<string, string | undefined>;
  /** Ends `mcd watch`; the bin wires an interrupt to it. */
  signal?: AbortSignal;
}

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | true>;
}

class UsageError extends Error {}

const parseArgs = (argv: readonly string[]): ParsedArgs => {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] as string;
    if (!argument.startsWith("--") && argument !== "-h") {
      positionals.push(argument);
      continue;
    }
    if (BOOLEAN_FLAGS.has(argument)) {
      flags.set(argument, true);
      continue;
    }
    if (!VALUE_FLAGS.has(argument))
      throw new UsageError(`unknown option ${JSON.stringify(argument)}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--"))
      throw new UsageError(`${argument} needs a value`);
    flags.set(argument, value);
    index += 1;
  }
  return { positionals, flags };
};

const flagValue = (
  flags: Map<string, string | true>,
  name: string,
): string | undefined => {
  const value = flags.get(name);
  return typeof value === "string" ? value : undefined;
};

const parseInput = (raw: string | undefined): Record<string, unknown> => {
  if (raw === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new UsageError(`the input is not JSON: ${raw}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new UsageError("the input has to be a JSON object");
  return parsed as Record<string, unknown>;
};

const parseSteps = (raw: string, path: string): Step[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new UsageError(`${path} is not JSON`);
  }
  if (!Array.isArray(parsed))
    throw new UsageError(`${path} has to be a JSON array of steps`);
  for (const step of parsed) {
    const keys =
      step !== null && typeof step === "object"
        ? Object.keys(step as object)
        : [];
    if (
      !keys.some(
        (key) =>
          key === "list" ||
          key === "call" ||
          key === "wait" ||
          key === "expect",
      )
    ) {
      throw new UsageError(
        `${path} has a step that is none of list, call, wait or expect: ${JSON.stringify(step)}`,
      );
    }
  }
  return parsed as Step[];
};

/** The steps each command runs, and whether it keeps watching afterwards. */
const planFor = (
  command: Command,
  positionals: readonly string[],
  readSteps: (path: string) => Promise<string>,
): Promise<Step[]> | Step[] => {
  if (command === "list" || command === "watch") return [{ list: true }];
  if (command === "call") {
    const tool = positionals[2];
    if (tool === undefined) throw new UsageError("call needs a tool name");
    return [{ list: true }, { call: tool, input: parseInput(positionals[3]) }];
  }
  const path = positionals[2];
  if (path === undefined) throw new UsageError("run needs a steps file");
  return readSteps(path).then((raw) => parseSteps(raw, path));
};

/**
 * The body of `mcd`. Returns the exit code the bin hands to the process: 0 when
 * the drive is ok, 1 when a step failed, 2 when the browser could not be
 * reached or the command line made no sense.
 */
export async function runCli(
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<number> {
  const stdout = deps.stdout ?? ((line: string) => console.log(line));
  const stderr = deps.stderr ?? ((line: string) => console.error(line));
  const open = deps.launch ?? launch;
  const readSteps = deps.readFile ?? ((path: string) => readFile(path, "utf8"));

  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    stdout(USAGE);
    return OK;
  }

  let plan: Step[];
  let command: Command;
  let url: string;
  let options: LaunchOptions;
  let actor: string | undefined;
  try {
    const { positionals, flags } = parseArgs(argv);
    const named = positionals[0];
    if (named === undefined || !COMMANDS.includes(named as Command))
      throw new UsageError(`unknown command ${JSON.stringify(named ?? "")}`);
    command = named as Command;
    const target = positionals[1];
    if (target === undefined) throw new UsageError(`${command} needs a url`);
    url = target;
    actor = flagValue(flags, "--as");
    const timeout = flagValue(flags, "--timeout");
    options = {
      chrome: flagValue(flags, "--chrome"),
      headless: flags.get("--headful") !== true,
      env: deps.env,
      ...(timeout === undefined ? {} : { timeout: Number(timeout) }),
    };
    plan = await planFor(command, positionals, readSteps);
  } catch (error) {
    stderr(`mcd: ${error instanceof Error ? error.message : String(error)}`);
    stderr(USAGE);
    return UNREACHABLE;
  }

  let session: Session;
  stderr(`mcd ${command} ${url}`);
  try {
    session = await open(url, options);
  } catch (error) {
    stderr(`mcd: ${error instanceof Error ? error.message : String(error)}`);
    return UNREACHABLE;
  }
  stderr(`browser ${session.browser}`);

  try {
    const transcript = await drive(session.webmcp, plan, {
      url: session.url,
      browser: session.browser,
      consoleErrors: session.consoleErrors,
      onProgress: stderr,
      ...(actor === undefined ? {} : { as: actor }),
      ...(command === "watch"
        ? {
            until: deps.signal ?? new AbortController().signal,
            onEvent: (event: TranscriptEvent) => stdout(JSON.stringify(event)),
          }
        : {}),
    });
    stdout(JSON.stringify(transcript, null, 2));
    return transcript.ok ? OK : STEP_FAILED;
  } catch (error) {
    stderr(`mcd: ${error instanceof Error ? error.message : String(error)}`);
    return UNREACHABLE;
  } finally {
    await session.close().catch(() => undefined);
  }
}
