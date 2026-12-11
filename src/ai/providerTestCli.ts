#!/usr/bin/env node
import { createAiRuntime } from "./runtime.js";
import { AI_PROFILE_NAMES, AiProfileName } from "./types.js";

const profile = process.argv[2] as AiProfileName | undefined;
if (!profile || !(AI_PROFILE_NAMES as readonly string[]).includes(profile)) {
  process.stdout.write(
    `${JSON.stringify({ ok: false, message: "Expected an AI profile name." })}\n`,
  );
  process.exitCode = 2;
} else {
  const runtime = createAiRuntime({
    configDirectory: process.env.REPO_ROUND_CONFIG_DIR,
  });
  const result = await runtime.testConnection(profile);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}
