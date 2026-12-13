import { spawnSync } from "child_process";
import { readSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import {
  credentialStatus,
  type CredentialStore,
} from "./credentials.js";
import {
  defaultConfigDirectory,
  describeProfile,
  readAiConfig,
  sanitizeProfileText,
  setProfile,
  writeAiConfig,
} from "./config.js";
import { getProvider, listProviders } from "./providers.js";
import {
  AI_PROFILE_NAMES,
  AiConfig,
  AiError,
  AiProfileConfig,
  AiProfileName,
  ConnectionTestResult,
} from "./types.js";

export type Write = (text: string) => void;
export type Prompt = (question: string, secret?: boolean) => string;

export interface ConfigCliDependencies {
  configDirectory?: string;
  credentialStore?: CredentialStore;
  environment?: NodeJS.ProcessEnv;
  prompt?: Prompt;
  write: Write;
  /** Injected connectivity check used by `config test` in tests. */
  configTest?: (profile: AiProfileName) => ConnectionTestResult;
}

function readLine(secret: boolean): string {
  const stdin = process.stdin;
  const interactive = Boolean(stdin.isTTY);
  const previousRaw = interactive ? Boolean(stdin.isRaw) : false;
  if (interactive && !previousRaw) {
    stdin.setRawMode?.(true);
  }
  const buffer = Buffer.alloc(1);
  let value = "";
  let reachedEnd = false;
  try {
    while (true) {
      let bytes = 0;
      try {
        bytes = readSync(0, buffer, 0, 1, null);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "EAGAIN") {
          continue;
        }
        throw error;
      }
      if (bytes === 0) {
        reachedEnd = true;
        break;
      }
      const character = buffer.toString("utf8");
      if (character === "\r" || character === "\n") {
        break;
      }
      if (character === "\u0003") {
        throw new Error("Configuration cancelled.");
      }
      if (character === "\u007f" || character === "\b") {
        if (value.length > 0) {
          value = value.slice(0, -1);
          if (interactive && !secret) {
            process.stdout.write("\b \b");
          }
        }
        continue;
      }
      if (character === "\u0004" && value.length === 0) {
        break;
      }
      value += character;
      if (interactive && !secret) {
        process.stdout.write(character);
      }
    }
  } finally {
    if (interactive && !previousRaw) {
      stdin.setRawMode?.(false);
    }
    process.stdout.write("\n");
  }
  if (reachedEnd && value.length === 0) {
    throw new Error("Configuration input ended before all questions were answered.");
  }
  return value;
}

export function createStdioPrompt(write: Write): Prompt {
  return (question, secret = false) => {
    write(question);
    return readLine(secret);
  };
}

function ask(
  prompt: Prompt,
  question: string,
  secret = false,
): string {
  return prompt(question, secret).trim();
}

function currentOrDefault(
  current: string | undefined,
  fallback: string,
): string {
  return current && current.length > 0 ? current : fallback;
}

function chooseProvider(prompt: Prompt, current: AiProfileConfig | null): string {
  const providers = listProviders();
  const lines = providers
    .map((provider, index) => `  ${index + 1}. ${provider.label} (${provider.id})`)
    .join("\n");
  const hint = current ? ` [current: ${current.provider}]` : "";
  while (true) {
    const answer = ask(
      prompt,
      `Choose a provider${hint}:\n${lines}\nProvider (number or id): `,
    );
    if (!answer && current) {
      return current.provider;
    }
    if (/^\d+$/.test(answer)) {
      const index = Number(answer) - 1;
      if (index >= 0 && index < providers.length) {
        return providers[index].id;
      }
    } else if (answer) {
      const definition = providers.find((provider) => provider.id === answer);
      if (definition) {
        return definition.id;
      }
    }
    prompt("Please choose one of the listed providers.\n");
  }
}

function chooseModel(
  prompt: Prompt,
  current: AiProfileConfig | null,
): string {
  const hint = current ? ` [${current.model}]` : "";
  while (true) {
    const answer = ask(
      prompt,
      `Model identifier${hint} (enter any model ID supported by the provider): `,
    );
    const model = sanitizeProfileText(
      currentOrDefault(answer, current?.model ?? ""),
    );
    if (model) {
      return model;
    }
    prompt("A model identifier is required.\n");
  }
}

function chooseBaseUrl(
  prompt: Prompt,
  providerId: string,
  current: AiProfileConfig | null,
): string | undefined {
  const definition = getProvider(providerId);
  const required = providerId === "openai-compatible";
  const hint = current?.baseUrl
    ? ` [current: ${current.baseUrl}]`
    : definition.defaultBaseUrl
      ? ` [default: ${definition.defaultBaseUrl}]`
      : "";
  while (true) {
    const answer = ask(
      prompt,
      `Base URL${hint}${required ? " (required)" : " (optional, press Enter to skip)"}: `,
    );
    if (answer) {
      const cleaned = sanitizeProfileText(answer);
      if (cleaned) {
        return cleaned;
      }
    }
    if (current?.baseUrl) {
      return current.baseUrl;
    }
    if (definition.defaultBaseUrl) {
      return undefined;
    }
    if (!required) {
      return undefined;
    }
    prompt("This provider requires a base URL.\n");
  }
}

function chooseApiKey(
  prompt: Prompt,
  profile: AiProfileName,
  providerId: string,
  store: CredentialStore,
  write: Write,
): void {
  const definition = getProvider(providerId);
  let existing: string | null = null;
  try {
    existing = store.get(profile);
  } catch {
    existing = null;
  }
  const hint = existing
    ? " [stored key present; press Enter to keep it]"
    : definition.requiresApiKey
      ? " (required unless set via an environment variable)"
      : " (optional)";
  const secret = ask(prompt, `API key${hint}: `, true);
  if (!secret) {
    return;
  }
  try {
    store.set(profile, secret);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    write(
      `Warning: could not save the API key in the operating-system credential store: ${message}\n` +
        `The key was not saved. Set ${definition.environmentKeys[0] ?? "the provider API key environment variable"} instead.\n`,
    );
  }
}

function configureProfile(
  deps: ConfigCliDependencies,
  config: AiConfig,
  profile: AiProfileName,
): AiConfig {
  const prompt = deps.prompt ?? createStdioPrompt(deps.write);
  const write = deps.write;
  const store = deps.credentialStore as CredentialStore;
  const current = config.profiles[profile];
  const verb = current ? "Update" : "Configure";
  const answer = ask(
    prompt,
    `${verb} the ${profile} profile? ${current ? "[y/N]" : "[Y/n]"}: `,
  ).toLowerCase();
  const enabled = answer ? answer === "y" || answer === "yes" : !current;
  if (!enabled) {
    return config;
  }

  const provider = chooseProvider(prompt, current);
  const model = chooseModel(prompt, current);
  const baseUrl = chooseBaseUrl(prompt, provider, current);
  chooseApiKey(prompt, profile, provider, store, write);

  const next = setProfile(config, profile, { provider, model, baseUrl } as AiProfileConfig);
  writeAiConfig(next, deps.configDirectory);
  write(`Saved ${describeProfile(profile, next.profiles[profile])}.\n`);
  return next;
}

export function formatConfigShow(
  config: AiConfig,
  options: {
    directory: string;
    credentialStore: CredentialStore;
    environment?: NodeJS.ProcessEnv;
  },
): string {
  const lines = AI_PROFILE_NAMES.map((profile) => {
    const value = config.profiles[profile];
    if (!value) {
      return `  ${profile}: not configured`;
    }
    const status = credentialStatus(
      profile,
      value.provider,
      options.credentialStore,
      options.environment,
    );
    const endpoint = value.baseUrl ? `, base URL ${value.baseUrl}` : "";
    return `  ${profile}: ${value.provider} / ${value.model}${endpoint}\n    API key: ${status}`;
  });

  return `Repo Round — AI configuration

Config file: ${join(options.directory, "config.json")}

${lines.join("\n")}

Configure with "repo-round config" and check connectivity with "repo-round config test".
`;
}

function runProviderTest(
  deps: ConfigCliDependencies,
  directory: string,
  profile: AiProfileName,
): ConnectionTestResult {
  if (deps.configTest) {
    return deps.configTest(profile);
  }
  const helperPath = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "ai",
    "providerTestCli.js",
  );
  const environment: NodeJS.ProcessEnv = {
    ...(deps.environment ?? process.env),
    REPO_ROUND_CONFIG_DIR: directory,
  };
  const result = spawnSyncResult(helperPath, profile, environment);
  return result;
}

function spawnSyncResult(
  helperPath: string,
  profile: AiProfileName,
  environment: NodeJS.ProcessEnv,
): ConnectionTestResult {
  const run = spawnSync(process.execPath, [helperPath, profile], {
    encoding: "utf8",
    env: environment,
  });
  const stdout = (run.stdout ?? "").trim();
  const lastLine = stdout.split(/\r?\n/).filter(Boolean).pop();
  if (!lastLine) {
    return {
      ok: false,
      profile,
      provider: null,
      model: null,
      message:
        run.error?.message ??
        (run.stderr ?? "").trim() ??
        "The provider test did not produce a result.",
    };
  }
  try {
    return JSON.parse(lastLine) as ConnectionTestResult;
  } catch {
    return {
      ok: false,
      profile,
      provider: null,
      model: null,
      message: "The provider test returned an unreadable result.",
    };
  }
}

export function runConfigShow(deps: ConfigCliDependencies): number {
  const directory = deps.configDirectory ?? defaultConfigDirectory(deps.environment);
  const config = readAiConfig(directory);
  const store = deps.credentialStore as CredentialStore;
  deps.write(
    formatConfigShow(config, {
      directory,
      credentialStore: store,
      environment: deps.environment,
    }),
  );
  return 0;
}

export function runConfigTest(deps: ConfigCliDependencies): number {
  const directory = deps.configDirectory ?? defaultConfigDirectory(deps.environment);
  const config = readAiConfig(directory);
  const configured = AI_PROFILE_NAMES.filter(
    (profile) => config.profiles[profile] !== null,
  );
  if (configured.length === 0) {
    deps.write(
      `Repo Round — AI connectivity\n\nNo AI profiles are configured. Run "repo-round config" first.\n`,
    );
    return 0;
  }

  const lines: string[] = [];
  let failed = 0;
  for (const profile of configured) {
    const value = config.profiles[profile]!;
    const result = runProviderTest(deps, directory, profile);
    if (!result.ok) {
      failed += 1;
    }
    const target = `${profile} (${value.provider} / ${value.model})`;
    lines.push(
      `  ${target}: ${result.ok ? "OK" : "FAILED"} — ${result.message}`,
    );
  }

  deps.write(
    `Repo Round — AI connectivity\n\n${lines.join("\n")}\n` +
      (failed > 0 ? `\n${failed} profile(s) could not connect.\n` : ""),
  );
  return failed > 0 ? 1 : 0;
}

export function runInteractiveConfig(deps: ConfigCliDependencies): number {
  const directory = deps.configDirectory ?? defaultConfigDirectory(deps.environment);
  const store = deps.credentialStore as CredentialStore;
  const write = deps.write;
  let config = readAiConfig(directory);

  write(
    `Repo Round — AI configuration\n\nConfig file: ${join(directory, "config.json")}\n` +
      `API keys are stored in the operating-system credential store with environment-variable fallback.\n\n`,
  );

  for (const profile of AI_PROFILE_NAMES) {
    config = configureProfile({ ...deps, credentialStore: store }, config, profile);
  }

  write(
    `\n${formatConfigShow(config, {
      directory,
      credentialStore: store,
      environment: deps.environment,
    })}`,
  );
  return 0;
}
