import { createAnthropic } from "@ai-sdk/anthropic";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { createOllama } from "ai-sdk-ollama";
import type { LanguageModel } from "ai";
import {
  AI_PROVIDER_IDS,
  AiError,
  AiProviderId,
  ProviderDefinition,
  ResolvedProfile,
} from "./types.js";

const definitions: Record<AiProviderId, ProviderDefinition> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    requiresApiKey: true,
    environmentKeys: ["OPENAI_API_KEY"],
    createModel({ model, apiKey, baseUrl }) {
      return createOpenAI({ apiKey: apiKey ?? undefined, baseURL: baseUrl }).chat(
        model,
      );
    },
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    requiresApiKey: true,
    environmentKeys: ["ANTHROPIC_API_KEY"],
    createModel({ model, apiKey, baseUrl }) {
      return createAnthropic({
        apiKey: apiKey ?? undefined,
        baseURL: baseUrl,
      }).chat(model);
    },
  },
  google: {
    id: "google",
    label: "Google Gemini",
    requiresApiKey: true,
    environmentKeys: ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY"],
    createModel({ model, apiKey, baseUrl }) {
      return createGoogle({
        apiKey: apiKey ?? undefined,
        baseURL: baseUrl,
      }).chat(model);
    },
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    requiresApiKey: true,
    environmentKeys: ["DEEPSEEK_API_KEY"],
    createModel({ model, apiKey, baseUrl }) {
      return createDeepSeek({
        apiKey: apiKey ?? undefined,
        baseURL: baseUrl,
      }).chat(model);
    },
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    requiresApiKey: true,
    environmentKeys: ["OPENROUTER_API_KEY"],
    createModel({ model, apiKey, baseUrl }) {
      return createOpenRouter({
        apiKey: apiKey ?? undefined,
        baseURL: baseUrl,
      }).chat(model);
    },
  },
  ollama: {
    id: "ollama",
    label: "Ollama (local)",
    requiresApiKey: false,
    environmentKeys: ["OLLAMA_API_KEY"],
    defaultBaseUrl: "http://localhost:11434",
    createModel({ model, apiKey, baseUrl }) {
      return createOllama({
        baseURL: baseUrl,
        apiKey: apiKey ?? undefined,
      }).chat(model);
    },
  },
  "openai-compatible": {
    id: "openai-compatible",
    label: "OpenAI-compatible endpoint",
    requiresApiKey: false,
    environmentKeys: ["REPO_ROUND_COMPATIBLE_API_KEY"],
    createModel({ model, apiKey, baseUrl }) {
      if (!baseUrl) {
        throw new AiError(
          "invalid-config",
          'The "openai-compatible" provider requires a base URL (for example an LM Studio or self-hosted endpoint).',
        );
      }
      return createOpenAICompatible({
        name: "repo-round",
        baseURL: baseUrl,
        apiKey: apiKey ?? undefined,
      }).chatModel(model);
    },
  },
};

export function listProviders(): ProviderDefinition[] {
  return AI_PROVIDER_IDS.map((id) => definitions[id]);
}

export function getProvider(id: string): ProviderDefinition {
  if (!(AI_PROVIDER_IDS as readonly string[]).includes(id)) {
    throw new AiError(
      "unsupported-provider",
      `Unsupported AI provider "${id}". Supported providers: ${AI_PROVIDER_IDS.join(", ")}.`,
    );
  }
  return definitions[id as AiProviderId];
}

export function createLanguageModel(profile: ResolvedProfile): LanguageModel {
  const definition = getProvider(profile.provider);
  const model = profile.model.trim();
  if (!model) {
    throw new AiError(
      "invalid-model",
      `No model identifier is configured for the ${profile.profile} profile.`,
    );
  }
  if (definition.requiresApiKey && !profile.apiKey) {
    throw new AiError(
      "missing-credential",
      `The ${definition.label} provider needs an API key for the ${profile.profile} profile. ` +
        `Run \`repo-round config\` or set ${definition.environmentKeys[0] ?? "the provider API key environment variable"}.`,
    );
  }
  return definition.createModel({
    model,
    apiKey: profile.apiKey,
    baseUrl: profile.baseUrl || definition.defaultBaseUrl,
  });
}
