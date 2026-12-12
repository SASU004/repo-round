import { readFileSync } from "fs";
import { createAiRuntime } from "../runtime.js";
import { generateAssessmentEnrichment } from "./generate.js";
import {
  AssessmentAiPreparationInput,
  AssessmentAiRequest,
  AssessmentAiSettings,
} from "./types.js";

interface Payload {
  request?: AssessmentAiRequest;
  settings?: AssessmentAiSettings;
}

function emit(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function readPayload(): Payload {
  try {
    const raw = readFileSync(0, "utf8").trim();
    return raw ? (JSON.parse(raw) as Payload) : {};
  } catch {
    return {};
  }
}

const payload = readPayload();
if (!payload.request) {
  emit({ status: "fallback", reason: "Assessment AI worker expected a request payload." });
  process.exitCode = 2;
} else {
  const input: AssessmentAiPreparationInput = {
    request: payload.request,
    settings: payload.settings,
    runtime: createAiRuntime({
      configDirectory: process.env.REPO_ROUND_CONFIG_DIR,
    }),
  };

  try {
    const response = await generateAssessmentEnrichment(input);
    emit({ status: "ok", response });
    process.exitCode = 0;
  } catch (error) {
    emit({
      status: "fallback",
      reason: (error as Error).message || "Assessment AI generation failed.",
    });
    process.exitCode = 1;
  }
}
