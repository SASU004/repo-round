import { FunctionInfo, RepositoryAnalysis } from "../../analysis/index.js";
import { GeneratedChallengeContent } from "../../assignment/types.js";
import { readAiConfig } from "../config.js";
import { AiProfileConfig } from "../types.js";
import { decideAiConsent } from "./consent.js";
import { buildAssessmentAiContext } from "./context.js";
import { createAssessmentAiWorker } from "./workerClient.js";
import {
  AssessmentAiChallengeContext,
  AssessmentAiGenerator,
  AssessmentAiPlan,
  AssessmentAiRequest,
  AssessmentAiSettings,
  AssessmentAiSummary,
  AssessmentTestSuggestionAi,
  AssessmentTestSuggestionRejection,
  AssessmentAiWorkerResult,
  MAX_ASSESSMENT_RESPONSE_CHARACTERS,
  assessmentAiResponseSchema,
} from "./types.js";

/** Minimum confidence required before an AI test suggestion is used. */
export const MIN_TEST_SUGGESTION_CONFIDENCE = 0.6;

const LITERAL_EXPECTATION =
  /^(?:None|True|False|-?\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\[[^\n]*\]|\{[^\n]*\}|\([^\n]*\))$/;

export interface PlanAssessmentAiInput {
  analysis: RepositoryAnalysis;
  challenges: Array<{ challengeId: string; function: FunctionInfo }>;
  /** Whether the user asked for AI enrichment at all. */
  enabled: boolean;
  /** Explicit consent to transmit repository-derived source to a cloud provider. */
  consent: boolean;
  configDirectory?: string;
  environment?: NodeJS.ProcessEnv;
  settings?: AssessmentAiSettings;
  /** Injected in tests; defaults to the synchronous worker bridge. */
  generator?: AssessmentAiGenerator;
  maxContextCharacters?: number;
}

function skipped(
  reason: string,
  provider: string | null = null,
  model: string | null = null,
): AssessmentAiPlan {
  const summary: AssessmentAiSummary = {
    status: "skipped",
    provider,
    model,
    reason,
    challengesEnriched: 0,
    testSuggestionsAccepted: 0,
    testSuggestionsRejected: 0,
    contextCharacters: 0,
  };
  return {
    summary,
    generatedChallenges: {},
    testSuggestions: [],
    rejectedTestSuggestions: [],
    warnings: [],
  };
}

function toContent(challenge: {
  title: string;
  overview: string;
  problemDescription: string;
  requirements: string[];
  expectedBehaviour: string[];
  constraints: string[];
  inputs: string[];
  outputs: string[];
  difficulty: "introductory" | "intermediate" | "advanced";
  concepts: string[];
  implementationComplexity: "low" | "medium" | "high";
  suggestedDurationMinutes: number;
  edgeCases: string[];
  informationNote: string;
}): GeneratedChallengeContent {
  return {
    title: challenge.title,
    overview: challenge.overview,
    problemDescription: challenge.problemDescription,
    requirements: challenge.requirements,
    expectedBehaviour: challenge.expectedBehaviour,
    constraints: challenge.constraints,
    inputs: challenge.inputs,
    outputs: challenge.outputs,
    difficulty: challenge.difficulty,
    concepts: challenge.concepts,
    implementationComplexity: challenge.implementationComplexity,
    suggestedDurationMinutes: challenge.suggestedDurationMinutes,
    edgeCases: challenge.edgeCases,
    informationNote: challenge.informationNote,
  };
}

function rejectionReason(
  suggestion: AssessmentTestSuggestionAi,
): string | null {
  if (suggestion.confidence < MIN_TEST_SUGGESTION_CONFIDENCE) {
    return `confidence ${suggestion.confidence.toFixed(2)} is below the ${MIN_TEST_SUGGESTION_CONFIDENCE} threshold`;
  }
  if (/[\r\n]/.test(suggestion.input)) {
    return "input is not a single line";
  }
  if (suggestion.input.trimStart().startsWith(">>>")) {
    return "input must not contain doctest prompts";
  }
  if (/^raises\s/i.test(suggestion.expectedBehaviour.trim())) {
    return "expected exceptions are not supported by generated doctests";
  }
  if (/[\r\n]/.test(suggestion.expectedBehaviour)) {
    return "expected behaviour is not a single line";
  }
  if (!LITERAL_EXPECTATION.test(suggestion.expectedBehaviour.trim())) {
    return "expected behaviour is not a concrete literal value";
  }
  return null;
}

function profileDetails(
  config: AiProfileConfig | null,
): { provider: string | null; model: string | null } {
  return config
    ? { provider: config.provider, model: config.model }
    : { provider: null, model: null };
}

/**
 * Prepares AI enrichment synchronously. Every failure path degrades to a
 * deterministic assessment; this function never throws for provider problems.
 */
export function planAssessmentAi(input: PlanAssessmentAiInput): AssessmentAiPlan {
  if (!input.enabled) {
    return skipped("AI enrichment was not requested.");
  }

  let profile: AiProfileConfig | null = null;
  try {
    profile = readAiConfig(input.configDirectory).profiles.assessment;
  } catch (error) {
    return skipped(
      `Assessment AI configuration could not be read: ${(error as Error).message}`,
    );
  }

  const details = profileDetails(profile);
  if (!profile) {
    return skipped(
      "The assessment AI profile is not configured. Run `repo-round config` to set it up.",
    );
  }

  const consent = decideAiConsent(profile, input.consent);
  if (!consent.allowed) {
    return skipped(consent.reason ?? "Source transmission was not consented.", details.provider, details.model);
  }

  let request: AssessmentAiRequest;
  try {
    request = buildAssessmentAiContext({
      analysis: input.analysis,
      challenges: input.challenges,
      maxCharacters: input.maxContextCharacters,
    });
  } catch (error) {
    return fallbackPlan(
      `Assessment AI context could not be built: ${(error as Error).message}`,
      details,
      0,
      [],
    );
  }

  const contextCharacters = JSON.stringify(request).length;
  const generator =
    input.generator ??
    createAssessmentAiWorker({
      configDirectory: input.configDirectory,
      environment: input.environment,
      settings: input.settings,
    });

  let result: AssessmentAiWorkerResult;
  try {
    result = generator(request);
  } catch (error) {
    result = {
      status: "fallback" as const,
      reason: (error as Error).message,
    };
  }

  const warnings: string[] = [...(result.status === "fallback" ? result.warnings ?? [] : [])];

  if (result.status === "fallback") {
    return {
      summary: {
        status: "fallback",
        provider: details.provider,
        model: details.model,
        reason: result.reason,
        challengesEnriched: 0,
        testSuggestionsAccepted: 0,
        testSuggestionsRejected: 0,
        contextCharacters,
      },
      generatedChallenges: {},
      testSuggestions: [],
      rejectedTestSuggestions: [],
      warnings,
    };
  }

  const serialized = JSON.stringify(result.response);
  if (serialized.length > MAX_ASSESSMENT_RESPONSE_CHARACTERS) {
    return fallbackPlan(
      `Assessment AI response exceeded the ${MAX_ASSESSMENT_RESPONSE_CHARACTERS}-character limit.`,
      details,
      contextCharacters,
      warnings,
    );
  }

  const parsed = assessmentAiResponseSchema.safeParse(result.response);
  if (!parsed.success) {
    return fallbackPlan(
      "Assessment AI response did not match the expected schema.",
      details,
      contextCharacters,
      warnings,
    );
  }

  const known = new Map(
    request.challenges.map((challenge) => [challenge.challengeId, challenge]),
  );
  const seen = new Set<string>();
  const generatedChallenges: Record<string, GeneratedChallengeContent> = {};
  let unknownChallenges = 0;
  let duplicates = 0;

  for (const challenge of parsed.data.challenges) {
    if (!known.has(challenge.challengeId)) {
      unknownChallenges += 1;
      continue;
    }
    if (seen.has(challenge.challengeId)) {
      duplicates += 1;
      continue;
    }
    seen.add(challenge.challengeId);

    if (!challenge.informationSufficient) {
      warnings.push(
        `AI did not have enough evidence for ${challenge.challengeId}; deterministic content was kept.`,
      );
      continue;
    }
    generatedChallenges[challenge.challengeId] = toContent(challenge);
  }

  const testSuggestions: AssessmentTestSuggestionAi[] = [];
  const rejectedTestSuggestions: AssessmentTestSuggestionRejection[] = [];
  for (const suggestion of parsed.data.testSuggestions) {
    const reason = !known.has(suggestion.challengeId)
      ? "unknown challenge ID"
      : rejectionReason(suggestion);
    if (reason) {
      rejectedTestSuggestions.push({
        challengeId: suggestion.challengeId,
        description: suggestion.description,
        reason,
      });
      continue;
    }
    testSuggestions.push(suggestion);
  }

  if (unknownChallenges > 0) {
    warnings.push(`Ignored ${unknownChallenges} AI challenge entries with unknown IDs.`);
  }
  if (duplicates > 0) {
    warnings.push(`Ignored ${duplicates} duplicate AI challenge entries.`);
  }
  if (rejectedTestSuggestions.length > 0) {
    warnings.push(
      `Rejected ${rejectedTestSuggestions.length} AI test suggestions that were unsupported or ambiguous.`,
    );
  }

  return {
    summary: {
      status: "generated",
      provider: details.provider,
      model: details.model,
      reason: null,
      challengesEnriched: Object.keys(generatedChallenges).length,
      testSuggestionsAccepted: testSuggestions.length,
      testSuggestionsRejected: rejectedTestSuggestions.length,
      contextCharacters,
    },
    generatedChallenges,
    testSuggestions,
    rejectedTestSuggestions,
    warnings,
  };
}

function fallbackPlan(
  reason: string,
  details: { provider: string | null; model: string | null },
  contextCharacters: number,
  warnings: string[],
): AssessmentAiPlan {
  return {
    summary: {
      status: "fallback",
      provider: details.provider,
      model: details.model,
      reason,
      challengesEnriched: 0,
      testSuggestionsAccepted: 0,
      testSuggestionsRejected: 0,
      contextCharacters,
    },
    generatedChallenges: {},
    testSuggestions: [],
    rejectedTestSuggestions: [],
    warnings,
  };
}

/** Exposed for tests that validate the bounded-context contract. */
export type { AssessmentAiChallengeContext };
