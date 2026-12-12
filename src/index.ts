#!/usr/bin/env node
import { runCli } from "./cli/commands.js";
import { runChatCli } from "./cli/chat.js";

const argv = process.argv.slice(2);

if (argv[0] === "chat") {
  process.exitCode = await runChatCli(argv.slice(1));
} else {
  process.exitCode = runCli(argv);
}
