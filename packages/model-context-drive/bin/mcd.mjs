#!/usr/bin/env node
// The `mcd` bin: a shim over the built CLI, so the bin field points at one
// stable path while the implementation stays in TypeScript. Setting exitCode
// rather than calling process.exit lets stdout flush the transcript first.
import { runCli } from "../dist/cli.js";

// `mcd watch` runs until it is interrupted: the first Ctrl-C ends the watch so
// the transcript is still printed, a second one leaves at once.
const interrupt = new AbortController();
let interrupted = false;
process.on("SIGINT", () => {
  if (interrupted) process.exit(130);
  interrupted = true;
  interrupt.abort();
});

process.exitCode = await runCli(process.argv.slice(2), {
  signal: interrupt.signal,
});
