import { Entry } from "@napi-rs/keyring";
import {
  AiError,
  AiProfileName,
  AiProviderId,
} from "./types.js";
import { getProvider } from "./providers.js";

const SERVICE_NAME = "repo-round";

export interface CredentialStore {
  readonly kind: "os" | "memory" | "environment";
  get(profile: AiProfileName): string | null;
  set(profile: AiProfileName, secret: string): void;
  remove(profile: AiProfileName): void;
}

export class OsCredentialStore implements CredentialStore {
  readonly kind = "os" as const;

  private entry(profile: AiProfileName): Entry {
    return new Entry(SERVICE_NAME, `profile:${profile}`);
  }

  get(profile: AiProfileName): string | null {
    try {
      return this.entry(profile).getPassword();
    } catch (error) {
      throw unavailable(error);
    }
  }

  set(profile: AiProfileName, secret: string): void {
    try {
      this.entry(profile).setPassword(secret);
    } catch (error) {
      throw unavailable(error);
    }
  }

  remove(profile: AiProfileName): void {
    try {
      this.entry(profile).deletePassword();
    } catch (error) {
      throw unavailable(error);
    }
  }
}

export class MemoryCredentialStore implements CredentialStore {
  readonly kind = "memory" as const;

  constructor(private readonly values: Partial<Record<AiProfileName, string>> = {}) {}

  get(profile: AiProfileName): string | null {
    return this.values[profile] ?? null;
  }

  set(profile: AiProfileName, secret: string): void {
    this.values[profile] = secret;
  }

  remove(profile: AiProfileName): void {
    delete this.values[profile];
  }
}

function unavailable(error: unknown): AiError {
  const message = error instanceof Error ? error.message : String(error);
  return new AiError(
    "credential-store-error",
    "The operating-system credential store is unavailable. " +
      "Use the REPO_ROUND_ASSESSMENT_API_KEY or REPO_ROUND_ASSISTANT_API_KEY environment variable instead. " +
      `Details: ${message}`,
  );
}

export function profileEnvironmentKeys(profile: AiProfileName): string[] {
  return [
    `REPO_ROUND_${profile.toUpperCase()}_API_KEY`,
  ];
}

export interface ResolvedApiKey {
  value: string | null;
  source: "environment" | "store" | "none";
  variable: string | null;
}

export function resolveApiKey(
  profile: AiProfileName,
  provider: AiProviderId,
  store: CredentialStore,
  environment: NodeJS.ProcessEnv = process.env,
): ResolvedApiKey {
  for (const variable of profileEnvironmentKeys(profile)) {
    const value = environment[variable];
    if (value) {
      return { value, source: "environment", variable };
    }
  }
  const definition = getProvider(provider);
  for (const variable of definition.environmentKeys) {
    const value = environment[variable];
    if (value) {
      return { value, source: "environment", variable };
    }
  }
  const stored = store.get(profile);
  return stored
    ? { value: stored, source: "store", variable: null }
    : { value: null, source: "none", variable: null };
}

export function credentialStatus(
  profile: AiProfileName,
  provider: AiProviderId,
  store: CredentialStore,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  try {
    const resolved = resolveApiKey(profile, provider, store, environment);
    if (resolved.source === "environment") {
      return `configured via ${resolved.variable}`;
    }
    if (resolved.source === "store") {
      return "configured in the operating-system credential store";
    }
    return "not configured";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
