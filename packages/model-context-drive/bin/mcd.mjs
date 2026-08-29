#!/usr/bin/env node
// The `mcd` bin: a shim over the built CLI, so the bin field points at one
// stable path while the implementation stays in TypeScript. Setting exitCode
// rather than calling process.exit lets stdout flush the transcript first.
import { runCli } from "../dist/cli.js";

process.exitCode = await runCli(process.argv.slice(2));
