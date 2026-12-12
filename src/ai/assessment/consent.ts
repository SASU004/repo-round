import { AiProfileConfig } from "../types.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface AiConsentDecision {
  allowed: boolean;
  localOnly: boolean;
  reason: string | null;
}

function hostnameOf(baseUrl: string | undefined): string | null {
  if (!baseUrl) {
    return null;
  }
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Ollama runs against a local endpoint, and an OpenAI-compatible provider is
 * local only when it points at the loopback interface. Everything else sends
 * repository-derived source to a third party.
 */
export function isLocalOnlyProvider(config: AiProfileConfig): boolean {
  if (config.provider === "ollama") {
    return true;
  }
  if (config.provider === "openai-compatible") {
    const host = hostnameOf(config.baseUrl);
    return host !== null && LOCAL_HOSTS.has(host);
  }
  return false;
}

export function requiresCloudTransmission(config: AiProfileConfig): boolean {
  return !isLocalOnlyProvider(config);
}

/**
 * Explicit user consent is required before repository-derived source can be
 * sent to a cloud provider. Local inference never needs cloud consent.
 */
export function decideAiConsent(
  config: AiProfileConfig,
  consentGranted: boolean,
): AiConsentDecision {
  const localOnly = isLocalOnlyProvider(config);
  if (localOnly || consentGranted) {
    return { allowed: true, localOnly, reason: null };
  }
  return {
    allowed: false,
    localOnly,
    reason:
      "Cloud provider source transmission requires explicit consent. Re-run with --ai to allow it, or configure a local provider.",
  };
}
