import { z } from "zod";
import { GeneratedChallengeContent } from "../../assignment/types.js";

/**
 * Upper bound for the model response accepted by the assessment generator.
 * Anything larger is rejected before it can reach the README or test pipeline.
 */
export const MAX_ASSESSMENT_RESPONSE_CHARACTERS = 64_000;

export const assessmentChallengeSchema = z.object({
  challengeId: z.string().min(1).max(64),
  title: z.string().min(1).max(160),
  overview: z.string().min(1).max(1200),
  problemDescription: z.string().min(1).max(2400),
  requirements: z.array(z.string().min(1).max(400)).max(8),
  expectedBehaviour: z.array(z.string().min(1).max(400)).max(8),
  constraints: z.array(z.string().min(1).max(400)).max(8),
  inputs: z.array(z.string().min(1).max(300)).max(6),
  outputs: z.array(z.string().min(1).max(300)).max(6),
  difficulty: z.enum(["introductory", "intermediate", "advanced"]),
  concepts: z.array(z.string().min(1).max(60)).max(8),
  implementationComplexity: z.enum(["low", "medium", "high"]),
  suggestedDurationMinutes: z.number().int().min(5).max(240),
  edgeCases: z.array(z.string().min(1).max(300)).max(8),
  informationSufficient: z.boolean(),
  informationNote: z.string().max(400),
});

export const testSuggestionSchema = z.object({
  challengeId: z.string().min(1).max(64),
  description: z.string().min(1).max(300),
  input: z.string().min(1).max(400),
  expectedBehaviour: z.string().min(1).max(400),
  evidence: z.array(z.string().min(1).max(200)).min(1).max(5),
  confidence: z.number().min(0).max(1),
});

export const assessmentAiResponseSchema = z.object({
  challenges: z.array(assessmentChallengeSchema).max(10),
  testSuggestions: z.array(testSuggestionSchema).max(20),
});

export type AssessmentAiResponse = z.infer<typeof assessmentAiResponseSchema>;
export type AssessmentChallengeAi = z.infer<typeof assessmentChallengeSchema>;
export type AssessmentTestSuggestionAi = z.infer<
  typeof testSuggestionSchema
>;

export interface AssessmentAiParameter {
  name: string;
  annotation: string | null;
  default: string | null;
  kind: string;
}

export interface AssessmentAiRelatedTest {
  qualifiedName: string;
  filePath: string;
  docstring: string | null;
}

export interface AssessmentAiChallengeContext {
  challengeId: string;
  qualifiedName: string;
  functionName: string;
  filePath: string;
  signature: string;
  docstring: string | null;
  parentClass: string | null;
  classDocstring: string | null;
  decorators: string[];
  parameters: AssessmentAiParameter[];
  returnAnnotation: string | null;
  calls: string[];
  dependencies: string[];
  imports: string[];
  relatedTests: AssessmentAiRelatedTest[];
  surroundingCode: string | null;
}

export interface AssessmentAiRequest {
  schemaVersion: 1;
  repositoryName: string;
  challenges: AssessmentAiChallengeContext[];
}

export type AssessmentAiStatus = "skipped" | "generated" | "fallback";

export interface AssessmentAiSummary {
  status: AssessmentAiStatus;
  provider: string | null;
  model: string | null;
  reason: string | null;
  challengesEnriched: number;
  testSuggestionsAccepted: number;
  testSuggestionsRejected: number;
  contextCharacters: number;
}

export interface AssessmentAiPlan {
  summary: AssessmentAiSummary;
  generatedChallenges: Record<string, GeneratedChallengeContent>;
  testSuggestions: AssessmentTestSuggestionAi[];
  rejectedTestSuggestions: AssessmentTestSuggestionRejection[];
  warnings: string[];
}

export interface AssessmentTestSuggestionRejection {
  challengeId: string;
  description: string;
  reason: string;
}

export interface AssessmentAiSettings {
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface AssessmentAiPreparationInput {
  request: AssessmentAiRequest;
  runtime: {
    generateStructured<T>(input: {
      profile: "assessment" | "assistant";
      schema: z.ZodType<T>;
      prompt: string;
      system?: string;
      temperature?: number;
      maxOutputTokens?: number;
      abortSignal?: AbortSignal;
    }): Promise<T>;
  };
  settings?: AssessmentAiSettings;
}

/** Synchronous generator used by the CLI so `repo-round start` stays sync. */
export type AssessmentAiGenerator = (
  request: AssessmentAiRequest,
) => AssessmentAiWorkerResult;

export type AssessmentAiWorkerResult =
  | { status: "ok"; response: unknown }
  | { status: "fallback"; reason: string; warnings?: string[] };
