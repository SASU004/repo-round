import { AiError } from "../types.js";
import { ASSESSMENT_SYSTEM_PROMPT, buildAssessmentUserPrompt } from "./prompts.js";
import {
  AssessmentAiPreparationInput,
  AssessmentAiResponse,
  AssessmentAiSettings,
  MAX_ASSESSMENT_RESPONSE_CHARACTERS,
  assessmentAiResponseSchema,
} from "./types.js";

export const DEFAULT_ASSESSMENT_TEMPERATURE = 0.2;
export const DEFAULT_ASSESSMENT_MAX_OUTPUT_TOKENS = 4_000;
export const DEFAULT_ASSESSMENT_TIMEOUT_MS = 60_000;

function resolveSettings(
  settings: AssessmentAiSettings | undefined,
): Required<AssessmentAiSettings> {
  const temperature =
    typeof settings?.temperature === "number" ? settings.temperature : DEFAULT_ASSESSMENT_TEMPERATURE;
  const maxOutputTokens =
    Number.isInteger(settings?.maxOutputTokens) && settings!.maxOutputTokens! > 0
      ? settings!.maxOutputTokens!
      : DEFAULT_ASSESSMENT_MAX_OUTPUT_TOKENS;
  const timeoutMs =
    Number.isInteger(settings?.timeoutMs) && settings!.timeoutMs! > 0
      ? settings!.timeoutMs!
      : DEFAULT_ASSESSMENT_TIMEOUT_MS;
  return { temperature, maxOutputTokens, timeoutMs };
}

/**
 * Runs the Assessment Generator against the configured `assessment` profile.
 * The response is Zod-validated by the runtime before it reaches this layer.
 */
export async function generateAssessmentEnrichment(
  input: AssessmentAiPreparationInput,
): Promise<AssessmentAiResponse> {
  const settings = resolveSettings(input.settings);
  const response = await input.runtime.generateStructured({
    profile: "assessment",
    schema: assessmentAiResponseSchema,
    system: ASSESSMENT_SYSTEM_PROMPT,
    prompt: buildAssessmentUserPrompt(input.request),
    temperature: settings.temperature,
    maxOutputTokens: settings.maxOutputTokens,
    abortSignal: AbortSignal.timeout(settings.timeoutMs),
  });

  const serialized = JSON.stringify(response);
  if (serialized.length > MAX_ASSESSMENT_RESPONSE_CHARACTERS) {
    throw new AiError(
      "validation-failed",
      `Assessment AI response exceeded the ${MAX_ASSESSMENT_RESPONSE_CHARACTERS}-character limit.`,
    );
  }

  const parsed = assessmentAiResponseSchema.safeParse(response);
  if (!parsed.success) {
    throw new AiError(
      "validation-failed",
      "Assessment AI response did not match the expected schema.",
      parsed.error.issues,
    );
  }

  return parsed.data;
}
