import { strict as assert } from "assert";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { after, describe, it } from "node:test";
import type { LanguageModel } from "ai";
import { z } from "zod";
import {
  AiError,
  MemoryCredentialStore,
  credentialStatus,
  createAiRuntime,
  createLanguageModel,
  defaultConfigDirectory,
  emptyConfig,
  formatConfigShow,
  getProvider,
  listProviders,
  readAiConfig,
  resolveApiKey,
  runConfigShow,
  runConfigTest,
  runInteractiveConfig,
  setProfile,
  writeAiConfig,
  type AiSdkFacade,
  type ConnectionTestResult,
} from "../src/ai/index.js";
import { runCli } from "../src/cli/commands.js";

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "repo-round-ai-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function configuredConfig(baseUrl?: string) {
  return setProfile(emptyConfig(), "assessment", {
    provider: "openai",
    model: "gpt-5",
    baseUrl,
  });
}

function fakeSdk(overrides: Partial<AiSdkFacade>): AiSdkFacade {
  return {
    generateText: (async () => ({ text: "response" })) as unknown as AiSdkFacade["generateText"],
    streamText: (() => ({
      textStream: (async function* () {
        yield "res";
        yield "ponse";
      })(),
    })) as unknown as AiSdkFacade["streamText"],
    generateObject: (async () => ({
      object: { value: "structured" },
    })) as unknown as AiSdkFacade["generateObject"],
    ...overrides,
  };
}

function fakeModelFactory() {
  return (() => ({}) as unknown as LanguageModel) as never;
}

function invoke(
  argv: string[],
  runtime: Parameters<typeof runCli>[2] = {},
): { code: number; output: string } {
  let output = "";
  const code = runCli(argv, (text) => {
    output += text;
  }, runtime);
  return { code, output };
}

describe("AI configuration", () => {
  it("resolves the configuration directory from the environment override", () => {
    const directory = temporaryDirectory();
    assert.equal(
      defaultConfigDirectory({ REPO_ROUND_CONFIG_DIR: directory }),
      directory,
    );
  });

  it("returns an empty configuration when no file exists", () => {
    const directory = temporaryDirectory();

    assert.deepEqual(readAiConfig(directory), emptyConfig());
  });

  it("writes and reads profiles atomically", () => {
    const directory = temporaryDirectory();
    const config = configuredConfig("https://example.test/v1");

    const path = writeAiConfig(config, directory);
    assert.equal(path, join(directory, "config.json"));
    assert.deepEqual(readAiConfig(directory), config);
    assert.deepEqual(
      JSON.parse(readFileSync(path, "utf8")),
      config,
    );
    assert.equal(existsSync(`${path}.${process.pid}.tmp`), false);
  });

  it("rejects malformed and invalid configuration files", () => {
    const directory = temporaryDirectory();
    writeFileSync(join(directory, "config.json"), "{not json", "utf8");

    assert.throws(
      () => readAiConfig(directory),
      (error: unknown) =>
        error instanceof AiError && error.code === "invalid-config",
    );

    writeFileSync(
      join(directory, "config.json"),
      JSON.stringify({
        version: 1,
        profiles: {
          assessment: { provider: "unknown", model: "x" },
          assistant: null,
        },
      }),
      "utf8",
    );

    assert.throws(
      () => readAiConfig(directory),
      (error: unknown) =>
        error instanceof AiError && error.code === "invalid-config",
    );
  });

  it("refuses to write a configuration with an unsupported provider", () => {
    const directory = temporaryDirectory();

    assert.throws(
      () =>
        writeAiConfig(
          {
            version: 1,
            profiles: {
              assessment: {
                provider: "bogus" as never,
                model: "x",
              },
              assistant: null,
            },
          },
          directory,
        ),
      (error: unknown) =>
        error instanceof AiError && error.code === "invalid-config",
    );
  });
});

describe("AI credentials", () => {
  it("prefers profile-specific environment variables, then provider variables, then the store", () => {
    const store = new MemoryCredentialStore({ assessment: "stored" });

    assert.deepEqual(
      resolveApiKey("assessment", "openai", store, {
        REPO_ROUND_ASSESSMENT_API_KEY: "profile",
        OPENAI_API_KEY: "provider",
      }),
      { value: "profile", source: "environment", variable: "REPO_ROUND_ASSESSMENT_API_KEY" },
    );

    assert.deepEqual(
      resolveApiKey("assessment", "openai", store, {
        OPENAI_API_KEY: "provider",
      }),
      { value: "provider", source: "environment", variable: "OPENAI_API_KEY" },
    );

    assert.deepEqual(
      resolveApiKey("assessment", "openai", store, {}),
      { value: "stored", source: "store", variable: null },
    );

    assert.deepEqual(
      resolveApiKey("assistant", "openai", store, {}),
      { value: null, source: "none", variable: null },
    );
  });

  it("reports credential status without revealing the key", () => {
    const store = new MemoryCredentialStore({ assessment: "super-secret" });

    const status = credentialStatus("assessment", "openai", store, {});
    assert.match(status, /operating-system credential store/);
    assert.doesNotMatch(status, /super-secret/);

    assert.equal(
      credentialStatus("assistant", "openai", store, {}),
      "not configured",
    );
  });
});

describe("AI provider registry", () => {
  it("exposes the supported providers", () => {
    assert.deepEqual(
      listProviders().map((provider) => provider.id),
      [
        "openai",
        "anthropic",
        "google",
        "deepseek",
        "openrouter",
        "ollama",
        "openai-compatible",
      ],
    );
  });

  it("rejects unsupported providers", () => {
    assert.throws(
      () => getProvider("bogus"),
      (error: unknown) =>
        error instanceof AiError && error.code === "unsupported-provider",
    );
  });

  it("requires credentials for hosted providers", () => {
    assert.throws(
      () =>
        createLanguageModel({
          profile: "assessment",
          provider: "openai",
          model: "gpt-5",
          apiKey: null,
        }),
      (error: unknown) =>
        error instanceof AiError && error.code === "missing-credential",
    );
  });

  it("requires a base URL for OpenAI-compatible providers", () => {
    assert.throws(
      () =>
        createLanguageModel({
          profile: "assessment",
          provider: "openai-compatible",
          model: "local-model",
          apiKey: null,
        }),
      (error: unknown) =>
        error instanceof AiError && error.code === "invalid-config",
    );
  });

  it("creates local Ollama models without an API key", () => {
    const model = createLanguageModel({
      profile: "assistant",
      provider: "ollama",
      model: "llama3.2",
      apiKey: null,
    });
    assert.ok(model);
  });
});

describe("AI runtime", () => {
  it("generates text through the configured profile", async () => {
    const directory = temporaryDirectory();
    writeAiConfig(configuredConfig(), directory);
    const calls: unknown[] = [];
    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore({ assessment: "secret" }),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({
        generateText: (async (options: unknown) => {
          calls.push(options);
          return { text: "answer" };
        }) as unknown as AiSdkFacade["generateText"],
      }),
    });

    const text = await runtime.generateText({
      profile: "assessment",
      prompt: "Explain this file",
      system: "You are helpful",
      temperature: 0.2,
      maxOutputTokens: 100,
    });

    assert.equal(text, "answer");
    assert.equal(calls.length, 1);
    assert.equal((calls[0] as { prompt: string }).prompt, "Explain this file");
  });

  it("streams text chunks", async () => {
    const directory = temporaryDirectory();
    writeAiConfig(configuredConfig(), directory);
    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore({ assessment: "secret" }),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({}),
    });

    const chunks: string[] = [];
    for await (const chunk of runtime.streamText({
      profile: "assessment",
      prompt: "Stream",
    })) {
      chunks.push(chunk);
    }

    assert.deepEqual(chunks, ["res", "ponse"]);
  });

  it("validates structured output against the requested schema", async () => {
    const directory = temporaryDirectory();
    writeAiConfig(configuredConfig(), directory);
    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore({ assessment: "secret" }),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({
        generateObject: (async () => ({
          object: { value: "ok" },
        })) as unknown as AiSdkFacade["generateObject"],
      }),
    });

    const result = await runtime.generateStructured({
      profile: "assessment",
      prompt: "Return a value",
      schema: z.object({ value: z.string().transform((value) => value.toUpperCase()) }),
    });

    assert.deepEqual(result, { value: "OK" });
  });

  it("reports schema validation failures", async () => {
    const directory = temporaryDirectory();
    writeAiConfig(configuredConfig(), directory);
    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore({ assessment: "secret" }),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({
        generateObject: (async () => ({
          object: { value: 42 },
        })) as unknown as AiSdkFacade["generateObject"],
      }),
    });

    await assert.rejects(
      () =>
        runtime.generateStructured({
          profile: "assessment",
          prompt: "Return a value",
          schema: z.object({ value: z.string() }),
        }),
      (error: unknown) =>
        error instanceof AiError && error.code === "validation-failed",
    );
  });

  it("fails clearly when a profile is not configured", async () => {
    const directory = temporaryDirectory();
    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore(),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({}),
    });

    await assert.rejects(
      () =>
        runtime.generateText({
          profile: "assessment",
          prompt: "Hello",
        }),
      (error: unknown) =>
        error instanceof AiError && error.code === "missing-config",
    );
  });

  it("redacts credentials from provider errors", async () => {
    const directory = temporaryDirectory();
    writeAiConfig(configuredConfig(), directory);
    const secret = "sk-very-secret-value";
    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore({ assessment: secret }),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({
        generateText: (async () => {
          throw new Error(`Authentication failed for ${secret}`);
        }) as unknown as AiSdkFacade["generateText"],
      }),
    });

    await assert.rejects(
      () =>
        runtime.generateText({
          profile: "assessment",
          prompt: "Hello",
        }),
      (error: unknown) => {
        assert.ok(error instanceof AiError);
        assert.equal(error.code, "provider-error");
        assert.match(error.message, /\[redacted\]/);
        assert.doesNotMatch(error.message, /sk-very-secret-value/);
        return true;
      },
    );
  });

  it("tests connectivity and reports profile details", async () => {
    const directory = temporaryDirectory();
    writeAiConfig(configuredConfig(), directory);
    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore({ assessment: "secret" }),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({}),
    });

    const result = await runtime.testConnection("assessment");
    assert.equal(result.ok, true);
    assert.equal(result.provider, "openai");
    assert.equal(result.model, "gpt-5");
    assert.match(result.message, /Connected/);
  });

  it("tests both profiles when an Ollama model captured escape sequences", async () => {
    const directory = temporaryDirectory();
    const path = join(directory, "config.json");
    // Simulate a config written before sanitisation existed: the interactive
    // prompt captured arrow-key bytes in front of the model identifier.
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        profiles: {
          assessment: { provider: "ollama", model: "qwen3:4b" },
          assistant: {
            provider: "ollama",
            model: "\u001b[A\u001b[A\u001b[Bqwen3:4b",
          },
        },
      }),
      "utf8",
    );

    const config = readAiConfig(directory);
    assert.equal(config.profiles.assessment?.model, "qwen3:4b");
    assert.equal(config.profiles.assistant?.model, "qwen3:4b");

    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore(),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({}),
    });

    for (const profile of ["assessment", "assistant"] as const) {
      assert.equal(runtime.resolveProfile(profile).model, "qwen3:4b");
      const result = await runtime.testConnection(profile);
      assert.equal(result.ok, true, result.message);
      assert.equal(result.provider, "ollama");
      assert.equal(result.model, "qwen3:4b");
    }

    writeAiConfig(config, directory);
    const persisted = readFileSync(path, "utf8");
    assert.equal(JSON.parse(persisted).profiles.assistant.model, "qwen3:4b");
    assert.doesNotMatch(persisted, /\u001b/);
  });

  it("returns a failure result for unconfigured profiles", async () => {
    const directory = temporaryDirectory();
    const runtime = createAiRuntime({
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore(),
      environment: {},
      modelFactory: fakeModelFactory(),
      sdk: fakeSdk({}),
    });

    const result = await runtime.testConnection("assessment");
    assert.equal(result.ok, false);
    assert.equal(result.provider, null);
  });
});

describe("AI configuration commands", () => {
  it("shows profiles without revealing stored API keys", () => {
    const directory = temporaryDirectory();
    writeAiConfig(
      setProfile(configuredConfig(), "assistant", {
        provider: "ollama",
        model: "llama3.2",
      }),
      directory,
    );
    const store = new MemoryCredentialStore({ assessment: "sk-hidden" });

    const output = formatConfigShow(readAiConfig(directory), {
      directory,
      credentialStore: store,
      environment: {},
    });

    assert.match(output, /assessment: openai \/ gpt-5/);
    assert.match(output, /assistant: ollama \/ llama3\.2/);
    assert.match(output, /operating-system credential store/);
    assert.doesNotMatch(output, /sk-hidden/);
  });

  it("wires config show through the CLI", () => {
    const directory = temporaryDirectory();
    writeAiConfig(configuredConfig(), directory);
    const store = new MemoryCredentialStore({ assessment: "sk-hidden" });

    const { code, output } = invoke(["config", "show"], {
      configDirectory: directory,
      credentialStore: store,
      environment: {},
    });

    assert.equal(code, 0);
    assert.match(output, /Repo Round — AI configuration/);
    assert.match(output, /assessment: openai \/ gpt-5/);
    assert.doesNotMatch(output, /sk-hidden/);
  });

  it("tests every configured profile and reports failures", () => {
    const directory = temporaryDirectory();
    writeAiConfig(
      setProfile(configuredConfig(), "assistant", {
        provider: "ollama",
        model: "llama3.2",
      }),
      directory,
    );
    const tested: string[] = [];
    const configTest = (profile: "assessment" | "assistant"): ConnectionTestResult => {
      tested.push(profile);
      return {
        ok: profile === "assessment",
        profile,
        provider: profile === "assessment" ? "openai" : "ollama",
        model: profile === "assessment" ? "gpt-5" : "llama3.2",
        message: profile === "assessment" ? "Connected." : "Connection refused.",
      };
    };

    const { code, output } = invoke(["config", "test"], {
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore(),
      environment: {},
      configTest,
    });

    assert.deepEqual(tested, ["assessment", "assistant"]);
    assert.equal(code, 1);
    assert.match(output, /assessment \(openai \/ gpt-5\): OK/);
    assert.match(output, /assistant \(ollama \/ llama3\.2\): FAILED/);
  });

  it("runs the interactive configuration without echoing the API key", () => {
    const directory = temporaryDirectory();
    const store = new MemoryCredentialStore();
    const answers = ["y", "openai", "gpt-5", "", "sk-interactive-secret", "n"];
    const questions: string[] = [];
    const prompt = (question: string): string => {
      questions.push(question);
      return answers.shift() ?? "";
    };

    const output = runInteractiveConfig({
      configDirectory: directory,
      credentialStore: store,
      environment: {},
      prompt,
      write: (text) => {
        questions.push(text);
      },
    });

    assert.equal(output, 0);
    assert.deepEqual(readAiConfig(directory).profiles.assessment, {
      provider: "openai",
      model: "gpt-5",
    });
    assert.equal(readAiConfig(directory).profiles.assistant, null);
    assert.equal(store.get("assessment"), "sk-interactive-secret");
    assert.equal(questions.some((entry) => entry.includes("sk-interactive-secret")), false);
  });

  it("reports an unconfigured profile set for config test", () => {
    const directory = temporaryDirectory();
    const { code, output } = invoke(["config", "test"], {
      configDirectory: directory,
      credentialStore: new MemoryCredentialStore(),
      environment: {},
    });

    assert.equal(code, 0);
    assert.match(output, /No AI profiles are configured/);
  });

  it("rejects an unknown config subcommand", () => {
    const { code, output } = invoke(["config", "bogus"], {
      configDirectory: temporaryDirectory(),
      credentialStore: new MemoryCredentialStore(),
      environment: {},
    });

    assert.equal(code, 1);
    assert.match(output, /Unknown config subcommand: bogus/);
  });

  it("keeps configuration outside the candidate workspace", () => {
    const directory = temporaryDirectory();
    const workspace = temporaryDirectory();
    const store = new MemoryCredentialStore();
    const answers = ["y", "ollama", "llama3.2", "", "", "n"];

    runConfigShow({
      configDirectory: directory,
      credentialStore: store,
      environment: {},
      write: () => {},
    });
    runConfigTest({
      configDirectory: directory,
      credentialStore: store,
      environment: {},
      write: () => {},
      configTest: () => ({
        ok: true,
        profile: "assessment",
        provider: null,
        model: null,
        message: "skipped",
      }),
    });
    runInteractiveConfig({
      configDirectory: directory,
      credentialStore: store,
      environment: {},
      prompt: () => answers.shift() ?? "",
      write: () => {},
    });

    assert.equal(existsSync(join(workspace, "config.json")), false);
    assert.equal(existsSync(join(directory, "config.json")), true);
  });
});
