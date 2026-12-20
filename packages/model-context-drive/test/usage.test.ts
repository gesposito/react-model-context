import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { USAGE } from "../src/usage.js";

/** Collects what the CLI would write to each stream. */
const io = () => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout: (line: string) => stdout.push(line),
    stderr: (line: string) => stderr.push(line),
    out: stdout,
    err: stderr,
  };
};

describe("mcd usage", () => {
  it("prints the four commands under --help and exits 0", async () => {
    const streams = io();

    const code = await runCli(["--help"], streams);

    expect(code).toBe(0);
    const help = streams.out.join("\n");
    for (const command of ["mcd list", "mcd call", "mcd watch", "mcd run"])
      expect(help).toContain(command);
    expect(streams.err).toEqual([]);
  });

  it("prints the usage with no arguments", async () => {
    const streams = io();

    const code = await runCli([], streams);

    expect(code).toBe(0);
    expect(streams.out.join("\n")).toContain(USAGE);
  });

  it("names the unknown command on stderr and exits 2", async () => {
    const streams = io();

    const code = await runCli(["fly"], streams);

    expect(code).toBe(2);
    expect(streams.err.join("\n")).toContain('unknown command "fly"');
    expect(streams.out).toEqual([]);
  });
});
