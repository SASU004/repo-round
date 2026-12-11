import {
  generateObject,
  generateText,
  streamText,
  type LanguageModel,
} from "ai";
import { readAiConfig } from "./config.js";
import {
  CredentialStore,
  OsCredentialStore,
  resolveApiKey,
} from "./credentials.js";
import { createLanguageModel } from "./providers.js";
import {
  AiError,
  AiProfileName,
  AiSdkFacade,
  ConnectionTestResult,
  GenerateStructuredInput,
  GenerateTextInput,
  ModelFactory,
  ResolvedProfile,
} from "./types.js";

export interface AiRuntimeOptions {
  configDirectory?: string;
  credentialStore?: CredentialStore;
  environment?: NodeJS.ProcessEnv;
  modelFactory?: ModelFactory;
  sdk?: AiSdkFacade;
}

export interface ResolvedRuntimeProfile extends ResolvedProfile {
  configPath?: string;
}

export interface AiRuntime {
  resolveProfile(profile: AiProfileName): ResolvedRuntimeProfile;
  generateText(input: GenerateTextInput): Promise<string>;
  streamText(input: GenerateTextInput): AsyncGenerator<string, void, unknown>;
  generateStructured<T>(input: GenerateStructuredInput<T>): Promise<T>;
  testConnection(profile: AiProfileName): Promise<ConnectionTestResult>;
}

const defaultSdk: AiSdkFacade = { generateText, streamText, generateObject };

function redact(message: string, secret: string | null): string {
  if (!secret) {
    return message;
  }
  return message.split(secret).join("[redacted]");
}

export function createCredentialStore(
  explicitlyProvided?: CredentialStore,
): CredentialStore {
  return explicitlyProvided ?? new OsCredentialStore();
}

export function createAiRuntime(options: AiRuntimeOptions = {}): AiRuntime {
  const environment = options.environment ?? process.env;
  const store = createCredentialStore(options.credentialStore);
  const sdk = options.sdk ?? defaultSdk;
  const factory = options.modelFactory ?? createLanguageModel;

  const resolveProfile = (profile: AiProfileName): ResolvedRuntimeProfile => {
    const config = readAiConfig(options.configDirectory);
    const profileConfig = config.profiles[profile];
    if (!profileConfig) {
      throw new AiError(
        "missing-config",
        `The ${profile} AI profile is not configured. Run \`repo-round config\` to configure a provider and model.`,
      );
    }
    const credential = resolveApiKey(
      profile,
      profileConfig.provider,
      store,
      environment,
    );
    return {
      profile,
      provider: profileConfig.provider,
      model: profileConfig.model,
      baseUrl: profileConfig.baseUrl,
      apiKey: credential.value,
    };
  };

  const modelFor = (profile: AiProfileName): LanguageModel => {
    const resolved = resolveProfile(profile);
    try {
      return factory(resolved);
    } catch (error) {
      if (error instanceof AiError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new AiError(
        "provider-error",
        `Could not initialize the ${resolved.provider} provider: ${redact(message, resolved.apiKey)}`,
        error,
      );
    }
  };

  const wrapProviderError = (
    profile: AiProfileName,
    error: unknown,
  ): AiError => {
    if (error instanceof AiError) {
      return error;
    }
    let secret: string | null = null;
    try {
      secret = resolveProfile(profile).apiKey;
    } catch {
      secret = null;
    }
    const message = error instanceof Error ? error.message : String(error);
    return new AiError(
      "provider-error",
      `The AI provider request failed: ${redact(message, secret)}`,
      error,
    );
  };

  const runtime: AiRuntime = {
    resolveProfile,

    async generateText(input) {
      try {
        const result = await sdk.generateText({
          model: modelFor(input.profile),
          prompt: input.prompt,
          system: input.system,
          temperature: input.temperature,
          maxOutputTokens: input.maxOutputTokens,
          abortSignal: input.abortSignal,
        });
        return result.text;
      } catch (error) {
        throw wrapProviderError(input.profile, error);
      }
    },

    async *streamText(input) {
      try {
        const result = sdk.streamText({
          model: modelFor(input.profile),
          prompt: input.prompt,
          system: input.system,
          temperature: input.temperature,
          maxOutputTokens: input.maxOutputTokens,
          abortSignal: input.abortSignal,
        });
        for await (const chunk of result.textStream) {
          yield chunk;
        }
      } catch (error) {
        throw wrapProviderError(input.profile, error);
      }
    },

    async generateStructured<T>(input: GenerateStructuredInput<T>): Promise<T> {
      try {
        const result = await sdk.generateObject({
          model: modelFor(input.profile),
          schema: input.schema,
          prompt: input.prompt,
          system: input.system,
          temperature: input.temperature,
          maxOutputTokens: input.maxOutputTokens,
          abortSignal: input.abortSignal,
        });
        const parsed = input.schema.safeParse(result.object);
        if (!parsed.success) {
          throw new AiError(
            "validation-failed",
            `The AI provider returned output that did not match the requested schema: ${parsed.error.issues
              .map((issue) => `${issue.path.join(".") || "output"}: ${issue.message}`)
              .join("; ")}`,
            parsed.error,
          );
        }
        return parsed.data;
      } catch (error) {
        throw wrapProviderError(input.profile, error);
      }
    },

    async testConnection(profile) {
      let resolved: ResolvedRuntimeProfile;
      try {
        resolved = resolveProfile(profile);
      } catch (error) {
        const aiError =
          error instanceof AiError
            ? error
            : new AiError("provider-error", String(error));
        return {
          ok: false,
          profile,
          provider: null,
          model: null,
          message: aiError.message,
        };
      }

      try {
        await sdk.generateText({
          model: modelFor(profile),
          prompt: "Reply with the single word OK.",
          maxOutputTokens: 16,
        });
        return {
          ok: true,
          profile,
          provider: resolved.provider,
          model: resolved.model,
          message: `Connected to ${resolved.provider} model ${resolved.model}.`,
        };
      } catch (error) {
        const aiError = wrapProviderError(profile, error);
        return {
          ok: false,
          profile,
          provider: resolved.provider,
          model: resolved.model,
          message: aiError.message,
        };
      }
    },
  };

  return runtime;
}
