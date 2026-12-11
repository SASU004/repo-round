#!/usr/bin/env node
import { runCli } from "./cli/commands.js";

process.exitCode = runCli(process.argv.slice(2));
