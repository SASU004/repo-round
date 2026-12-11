import type { LanguageModel } from "ai";
import type { z } from "zod";

export const AI_PROVIDER_IDS = [
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "openrouter",
  "ollama",
  "openai-compatible",
] as const;

export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export const AI_PROFILE_NAMES = ["assessment", "assistant"] as const;
export type AiProfileName = (typeof AI_PROFILE_NAMES)[number];

export interface AiProfileConfig {
  provider: AiProviderId;
  model: string;
  /** Optional base URL override, primarily for local or compatible endpoints. */
  baseUrl?: string;
}

export interface AiConfig {
  version: 1;
  profiles: Record<AiProfileName, AiProfileConfig | null>;
}

export interface ResolvedProfile {
  profile: AiProfileName;
  provider: AiProviderId;
  model: string;
  baseUrl?: string;
  apiKey: string | null;
}

export interface ProviderDefinition {
  id: AiProviderId;
  label: string;
  requiresApiKey: boolean;
  /** Standard environment variables checked when a profile key is absent. */
  environmentKeys: string[];
  defaultBaseUrl?: string;
  createModel(options: {
    model: string;
    apiKey: string | null;
    baseUrl?: string;
  }): LanguageModel;
}

export interface GenerateTextInput {
  profile: AiProfileName;
  prompt: string;
  system?: string;
  temperature?: number;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
}

export interface GenerateStructuredInput<T> extends GenerateTextInput {
  schema: z.ZodType<T>;
}

export interface ConnectionTestResult {
  ok: boolean;
  profile: AiProfileName;
  provider: AiProviderId | null;
  model: string | null;
  message: string;
}

export interface AiSdkFacade {
  generateText: typeof import("ai").generateText;
  streamText: typeof import("ai").streamText;
  generateObject: typeof import("ai").generateObject;
}

export type ModelFactory = (profile: ResolvedProfile) => LanguageModel;

export type AiErrorCode =
  | "invalid-config"
  | "missing-config"
  | "missing-credential"
  | "unsupported-provider"
  | "invalid-model"
  | "provider-error"
  | "credential-store-error"
  | "validation-failed"
  | "write-failed";

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "AiError";
  }
}
