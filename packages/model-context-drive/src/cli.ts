import { USAGE } from "./usage.js";

/** Where the CLI writes; the suite passes collectors instead of the console. */
export interface CliIo {
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
}

/**
 * The body of `mcd`. Returns the exit code the bin hands to the process: 0 when
 * the drive is ok, 1 when a step failed, 2 when the browser could not be
 * reached or the command line made no sense.
 */
export async function runCli(argv: readonly string[], io: CliIo = {}): Promise<number> {
  const stdout = io.stdout ?? ((line: string) => console.log(line));
  const stderr = io.stderr ?? ((line: string) => console.error(line));

  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    stdout(USAGE);
    return 0;
  }

  stderr(`mcd: unknown command ${JSON.stringify(argv[0])}`);
  stderr(USAGE);
  return 2;
}
