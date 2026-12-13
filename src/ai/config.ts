import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";
import { z } from "zod";
import {
  AI_PROFILE_NAMES,
  AI_PROVIDER_IDS,
  AiConfig,
  AiError,
  AiProfileConfig,
  AiProfileName,
} from "./types.js";

const ANSI_OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const ANSI_CSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const ANSI_OTHER = /\u001b[@-_]/g;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

/**
 * Removes terminal control sequences from a configured value.
 *
 * Interactive prompts can capture arrow-key escape bytes while a line is being
 * edited. Those bytes are invisible in the terminal but are persisted into the
 * model or base-URL string, and a provider then rejects the value (Ollama, for
 * example, reports "invalid model name"). Sanitising on read repairs configs
 * that were already written and keeps a corrupted value from being re-saved.
 */
export function sanitizeProfileText(value: string): string {
  return value
    .replace(ANSI_OSC, "")
    .replace(ANSI_CSI, "")
    .replace(ANSI_OTHER, "")
    .replace(CONTROL_CHARACTERS, "")
    .trim();
}

const profileSchema = z.object({
  provider: z.enum(AI_PROVIDER_IDS),
  model: z.preprocess(
    (value) => (typeof value === "string" ? sanitizeProfileText(value) : value),
    z.string().min(1),
  ),
  baseUrl: z.preprocess(
    (value) => (typeof value === "string" ? sanitizeProfileText(value) : value),
    z.string().min(1).optional(),
  ),
});

const configSchema = z.object({
  version: z.literal(1),
  profiles: z.object({
    assessment: profileSchema.nullable(),
    assistant: profileSchema.nullable(),
  }),
});

export function defaultConfigDirectory(
  environment: NodeJS.ProcessEnv = process.env,
): string {
  if (environment.REPO_ROUND_CONFIG_DIR) {
    return resolve(environment.REPO_ROUND_CONFIG_DIR);
  }
  if (process.platform === "win32" && environment.APPDATA) {
    return join(environment.APPDATA, "repo-round");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "repo-round");
  }
  return join(environment.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "repo-round");
}

export function aiConfigPath(directory?: string): string {
  return join(directory ?? defaultConfigDirectory(), "config.json");
}

export function emptyConfig(): AiConfig {
  return {
    version: 1,
    profiles: { assessment: null, assistant: null },
  };
}

export function readAiConfig(directory?: string): AiConfig {
  const path = aiConfigPath(directory);
  if (!existsSync(path)) {
    return emptyConfig();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new AiError(
      "invalid-config",
      `The AI configuration at ${path} is not valid JSON: ${message}`,
    );
  }
  const result = configSchema.safeParse(parsed);
  if (!result.success) {
    throw new AiError(
      "invalid-config",
      `The AI configuration at ${path} is invalid: ${result.error.issues
        .map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`)
        .join("; ")}`,
    );
  }
  return result.data as AiConfig;
}

export function writeAiConfig(config: AiConfig, directory?: string): string {
  const result = configSchema.safeParse(config);
  if (!result.success) {
    throw new AiError(
      "invalid-config",
      `Refusing to write an invalid AI configuration: ${result.error.issues
        .map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`)
        .join("; ")}`,
    );
  }
  const target = resolve(aiConfigPath(directory));
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    mkdirSync(resolve(target, ".."), { recursive: true });
    writeFileSync(temporary, `${JSON.stringify(result.data, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    const message = error instanceof Error ? error.message : String(error);
    throw new AiError(
      "write-failed",
      `Could not save the AI configuration at ${target}: ${message}`,
    );
  }
  return target;
}

export function setProfile(
  config: AiConfig,
  profile: AiProfileName,
  value: AiProfileConfig | null,
): AiConfig {
  return {
    ...config,
    profiles: { ...config.profiles, [profile]: value },
  };
}

export function describeProfile(
  profile: AiProfileName,
  config: AiProfileConfig | null,
): string {
  if (!config) {
    return `${profile}: not configured`;
  }
  const endpoint = config.baseUrl ? `, base URL ${config.baseUrl}` : "";
  return `${profile}: ${config.provider} / ${config.model}${endpoint}`;
}

export function configuredProfiles(config: AiConfig): AiProfileName[] {
  return AI_PROFILE_NAMES.filter((profile) => config.profiles[profile] !== null);
}
