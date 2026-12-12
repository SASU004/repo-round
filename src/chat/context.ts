import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { analyzeRepository, isTestFile } from "../analysis/index.js";
import type { FunctionInfo } from "../analysis/index.js";
import { redactSensitiveText } from "../ai/assessment/index.js";
import type { AssessmentManifest } from "../generation/index.js";
import { readCandidateText } from "./isolation.js";
import {
  ChatContext,
  ChatContextSection,
  ChatHintLevel,
  ChatLimits,
  ChatRetrievalInput,
  ChatRetrievalResult,
  DEFAULT_CHAT_LIMITS,
} from "./types.js";

interface ManifestChallengeLike {
  challengeId: string;
  filePath: string;
  qualifiedName: string;
  functionName: string;
  signatureText: string;
  description: Record<string, unknown>;
}

const MAX_README_CHARACTERS = 5_000;
const MAX_FAILURE_CHARACTERS = 2_000;
const MAX_CHALLENGE_CHARACTERS = 3_000;

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item) => stringValue(item)).filter(Boolean);
}

function readManifestChallenges(
  sessionDirectory: string,
): ManifestChallengeLike[] {
  const path = join(sessionDirectory, "assessment-manifest.json");
  if (!existsSync(path)) {
    return [];
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      challenges?: Array<Record<string, unknown>>;
    };
    if (!Array.isArray(parsed.challenges)) {
      return [];
    }
    return parsed.challenges.flatMap((entry) => {
      const challengeId = stringValue(entry.challengeId);
      const filePath = stringValue(entry.filePath);
      const qualifiedName = stringValue(entry.qualifiedName);
      if (!challengeId || !filePath || !qualifiedName) {
        return [];
      }
      const signature = (entry.signature ?? {}) as Record<string, unknown>;
      const description = (entry.description ?? {}) as Record<string, unknown>;
      return [
        {
          challengeId,
          filePath,
          qualifiedName,
          functionName: stringValue(entry.functionName) || qualifiedName,
          signatureText: stringValue(signature.text),
          description,
        },
      ];
    });
  } catch {
    return [];
  }
}

export function readManifest(
  sessionDirectory: string,
): AssessmentManifest | null {
  const path = join(sessionDirectory, "assessment-manifest.json");
  if (!existsSync(path)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8")) as AssessmentManifest;
  } catch {
    return null;
  }
}

function tokens(value: string): string[] {
  const raw = value
    .toLowerCase()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length > 2);
  return Array.from(new Set(raw));
}

function scoreFunction(functionInfo: FunctionInfo, questionTokens: string[]): number {
  const haystacks = [
    { text: functionInfo.name, weight: 5 },
    { text: functionInfo.qualifiedName, weight: 4 },
    { text: functionInfo.filePath, weight: 3 },
    { text: functionInfo.docstring ?? "", weight: 2 },
    { text: [...functionInfo.calls, ...functionInfo.dependencies].join(" "), weight: 1 },
  ];
  let score = 0;
  for (const token of questionTokens) {
    for (const haystack of haystacks) {
      if (haystack.text.toLowerCase().includes(token)) {
        score += haystack.weight;
      }
    }
  }
  return score;
}

function scoreChallenge(
  challenge: ManifestChallengeLike,
  questionTokens: string[],
): number {
  const haystack = [
    challenge.qualifiedName,
    challenge.functionName,
    challenge.filePath,
    stringValue(challenge.description.title),
    stringValue(challenge.description.overview),
    stringValue(challenge.description.problemDescription),
    stringList(challenge.description.requirements).join(" "),
  ]
    .join(" ")
    .toLowerCase();
  let score = 0;
  for (const token of questionTokens) {
    if (haystack.includes(token)) {
      score += 3;
    }
  }
  return score;
}

function formatChallenge(challenge: ManifestChallengeLike): string {
  const lines = [
    `Challenge ID: ${challenge.challengeId}`,
    `Function: ${challenge.qualifiedName} (${challenge.filePath})`,
  ];
  if (challenge.signatureText) {
    lines.push(`Signature: ${challenge.signatureText}`);
  }
  const description = challenge.description;
  const fields: Array<[string, unknown]> = [
    ["Title", description.title],
    ["Overview", description.overview],
    ["Problem", description.problemDescription],
    ["Requirements", description.requirements],
    ["Expected behaviour", description.expectedBehaviour],
    ["Constraints", description.constraints],
    ["Inputs", description.inputs],
    ["Outputs", description.outputs],
  ];
  for (const [label, value] of fields) {
    const text = Array.isArray(value)
      ? stringList(value).map((item) => `- ${item}`).join("\n")
      : stringValue(value);
    if (text) {
      lines.push(`${label}:`, text);
    }
  }
  return lines.join("\n");
}

function excerptForFunction(
  workspace: string,
  functionInfo: FunctionInfo,
  maxCharacters: number,
): ChatContextSection | null {
  try {
    const file = readCandidateText(
      workspace,
      functionInfo.filePath,
      Number.MAX_SAFE_INTEGER,
    );
    const lines = file.text.split(/\r?\n/);
    const startLine = Math.max(1, functionInfo.startLine - 2);
    const endLine = Math.min(lines.length, functionInfo.endLine + 2);
    const excerpt = lines.slice(startLine - 1, endLine).join("\n");
    const trimmed = excerpt.slice(0, maxCharacters);
    return {
      kind: "file",
      label: `${functionInfo.qualifiedName} in ${file.path}`,
      path: file.path,
      startLine,
      endLine,
      text: redactSensitiveText(trimmed),
    };
  } catch {
    return null;
  }
}

function buildSections(
  input: ChatRetrievalInput,
  limits: ChatLimits,
): { sections: ChatContextSection[]; truncated: boolean } {
  const questionTokens = tokens(input.question);
  const manifestChallenges = readManifestChallenges(input.sessionDirectory);
  const sections: ChatContextSection[] = [];
  let truncated = false;

  const rankedChallenges = manifestChallenges
    .map((challenge) => ({
      challenge,
      score: scoreChallenge(challenge, questionTokens),
    }))
    .sort((left, right) => right.score - left.score);
  const challenge = rankedChallenges[0]?.challenge ?? null;
  if (challenge) {
    const text = redactSensitiveText(
      formatChallenge(challenge).slice(0, MAX_CHALLENGE_CHARACTERS),
    );
    sections.push({
      kind: "challenge",
      label: `Challenge ${challenge.challengeId}`,
      text,
    });
  }

  let analysisFunctions: FunctionInfo[] = [];
  try {
    const analysis = analyzeRepository(input.candidateWorkspace);
    analysisFunctions = analysis.functions.filter(
      (functionInfo) => !isTestFile(functionInfo.filePath),
    );
  } catch {
    analysisFunctions = [];
  }

  const rankedFunctions = analysisFunctions
    .map((functionInfo) => ({
      functionInfo,
      score: scoreFunction(functionInfo, questionTokens),
    }))
    .sort((left, right) => right.score - left.score);

  const selected: FunctionInfo[] = [];
  for (const entry of rankedFunctions) {
    if (selected.length >= limits.maxFiles) {
      break;
    }
    if (entry.score <= 0) {
      continue;
    }
    selected.push(entry.functionInfo);
  }

  if (selected.length === 0) {
    const challengeFunction = challenge
      ? analysisFunctions.find(
          (functionInfo) =>
            functionInfo.qualifiedName === challenge.qualifiedName ||
            functionInfo.name === challenge.functionName,
        )
      : undefined;
    if (challengeFunction) {
      selected.push(challengeFunction);
    }
  }
  if (selected.length === 0) {
    const fallback = [...analysisFunctions]
      .sort((left, right) => right.complexity - left.complexity)
      .slice(0, Math.min(2, limits.maxFiles));
    selected.push(...fallback);
  }

  for (const functionInfo of selected) {
    const section = excerptForFunction(
      input.candidateWorkspace,
      functionInfo,
      limits.maxFileCharacters,
    );
    if (section) {
      sections.push(section);
    }
  }

  if (input.failureOutput && input.failureOutput.trim()) {
    sections.push({
      kind: "failure",
      label: "Candidate-supplied test output",
      text: redactSensitiveText(
        input.failureOutput.trim().slice(0, MAX_FAILURE_CHARACTERS),
      ),
    });
  }

  try {
    const readme = readCandidateText(
      input.candidateWorkspace,
      "README.md",
      MAX_README_CHARACTERS,
    );
    sections.push({
      kind: "readme",
      label: "Assessment README",
      path: readme.path,
      text: redactSensitiveText(readme.text),
    });
  } catch {
    // A missing or unreadable README simply reduces context.
  }

  return { sections, truncated };
}

/**
 * Retrieves a deterministic, bounded view of candidate-facing material. Only
 * files inside the candidate workspace can be read, and private assessment
 * directories are never enumerated or transmitted.
 */
export function buildChatContext(input: ChatRetrievalInput): ChatRetrievalResult {
  const limits: ChatLimits = { ...DEFAULT_CHAT_LIMITS, ...input.limits };
  const built = buildSections(input, limits);
  const sections: ChatContextSection[] = [];
  let remaining = limits.maxContextCharacters;
  let truncated = built.truncated;

  for (const section of built.sections) {
    const header = `--- ${section.kind.toUpperCase()}: ${section.label} ---\n`;
    if (remaining <= header.length + 40) {
      truncated = true;
      continue;
    }
    const allowance = remaining - header.length;
    const text =
      section.text.length > allowance
        ? section.text.slice(0, allowance)
        : section.text;
    if (text.length < section.text.length) {
      truncated = true;
    }
    sections.push({ ...section, text });
    remaining -= header.length + text.length;
  }

  const characters = sections.reduce(
    (total, section) => total + section.text.length,
    0,
  );

  return {
    context: {
      question: input.question,
      hintLevel: 1 as ChatHintLevel,
      sections,
      characters,
      truncated,
    },
    truncated,
  };
}

// Re-exported for callers that build context payloads.
export type { ChatContextSection, ChatHintLevel };
