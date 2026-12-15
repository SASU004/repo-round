#!/usr/bin/env node
import { runCli } from "./cli/commands.js";
import { runChatCli } from "./cli/chat.js";
import { runTerminalUi } from "./tui/run.js";

const argv = process.argv.slice(2);

if (argv[0] === "chat") {
  process.exitCode = await runChatCli(argv.slice(1));
} else if (argv[0] === "ui") {
  // The interactive shell owns the terminal, so it runs before the
  // synchronous command layer and never affects the other commands.
  process.exitCode = await runTerminalUi(argv.slice(1));
} else {
  process.exitCode = runCli(argv);
}
