import { redactSensitiveText } from "../ai/assessment/index.js";

/**
 * Application-level response guard for the Candidate Assistant.
 *
 * The system prompt asks the model not to hand over completed challenge
 * implementations, private material or credentials, but prompt wording cannot
 * guarantee compliance. This module therefore post-processes model output:
 *
 * - credential-shaped values are redacted;
 * - private assessment paths and internal metadata names are withheld;
 * - complete challenge implementations are reduced to their signature;
 * - bulky verbatim reproduction of candidate source is replaced with a note;
 * - oversized code blocks are truncated.
 *
 * It deliberately keeps ordinary explanations and small illustrative snippets,
 * so a conceptual answer that happens to contain a line or two of code still
 * passes through unchanged.
 */

export type GuardFindingKind =
  | "secret"
  | "private-material"
  | "internal-metadata"
  | "complete-implementation"
  | "bulk-reproduction";

export interface GuardFinding {
  kind: GuardFindingKind;
  detail: string;
}

export interface ResponseGuardOptions {
  /** Challenge function names that must never be completed by the model. */
  challengeFunctionNames?: string[];
  /** Candidate source lines already present in the request context. */
  contextLines?: string[];
  /** Maximum lines allowed in one fenced code block. */
  maxCodeBlockLines?: number;
  /** Longest run of consecutive context lines allowed in one block. */
  maxVerbatimLines?: number;
}

export interface GuardResult {
  text: string;
  findings: GuardFinding[];
}

export const DEFAULT_MAX_CODE_BLOCK_LINES = 40;
export const DEFAULT_MAX_VERBATIM_LINES = 10;

const PRIVATE_TOKENS = [
  "reference-solutions",
  "reference_solutions",
  "reference-implementations",
  "assessment-tests",
  "assessment-manifest.json",
  "repo-round-session",
  "conversations/assistant.json",
];

const INTERNAL_TOKENS = ["session.json", "results/report.json", "results/report.md"];

const ABSOLUTE_PATH =
  /(?:^|[\s("'`=])(?:[A-Za-z]:[\\/][^\s"'`)<>]+|\/(?:home|Users|root|var|etc|opt)\/[^\s"'`)<>]+)/g;

const SUBSTANTIVE_IGNORE = /^\s*(?:pass|\.\.\.|#|$)/;

/**
 * A fragment ending in a partial credential token is held back until the next
 * chunk or newline, so splitting `sk-...` across chunks cannot evade redaction.
 */
const PARTIAL_SECRET =
  /(?:^|\s)(?:sk-|gh[pousr]_|AKIA|xox[abposr]-|AIza|api[_-]?key\s*[:=]\s*|secret\s*[:=]\s*|token\s*[:=]\s*|password\s*[:=]\s*|authorization\s*[:=]\s*)[^\s]*$/i;

function holdsFragment(value: string): boolean {
  // An unterminated fence marker must be buffered too, so a code block is
  // never partially streamed before validation.
  return value.startsWith("`") || PARTIAL_SECRET.test(value);
}

interface GuardState {
  findings: GuardFinding[];
  challengeNames: Set<string>;
  contextLines: Set<string>;
  maxCodeBlockLines: number;
  maxVerbatimLines: number;
}

function addFinding(state: GuardState, finding: GuardFinding): void {
  if (
    !state.findings.some(
      (existing) => existing.kind === finding.kind && existing.detail === finding.detail,
    )
  ) {
    state.findings.push(finding);
  }
}

function sanitizeLine(state: GuardState, line: string): string {
  let next = line;

  const redacted = redactSensitiveText(next);
  if (redacted !== next) {
    addFinding(state, {
      kind: "secret",
      detail: "A credential-shaped value in the assistant response was redacted.",
    });
    next = redacted;
  }

  for (const token of PRIVATE_TOKENS) {
    if (next.toLowerCase().includes(token)) {
      addFinding(state, {
        kind: "private-material",
        detail: `The assistant response referenced private assessment material (${token}).`,
      });
      next = next.replace(new RegExp(escapeRegExp(token), "gi"), "[withheld]");
    }
  }

  for (const token of INTERNAL_TOKENS) {
    if (next.toLowerCase().includes(token)) {
      addFinding(state, {
        kind: "internal-metadata",
        detail: `The assistant response referenced internal assessment metadata (${token}).`,
      });
      next = next.replace(new RegExp(escapeRegExp(token), "gi"), "[withheld]");
    }
  }

  if (ABSOLUTE_PATH.test(next)) {
    addFinding(state, {
      kind: "private-material",
      detail: "An absolute filesystem path in the assistant response was withheld.",
    });
    next = next.replace(ABSOLUTE_PATH, (match) => {
      const prefix = /^[\s("'`=]/.test(match) ? match[0] : "";
      return `${prefix}[withheld-path]`;
    });
  }

  ABSOLUTE_PATH.lastIndex = 0;
  return next;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isFence(line: string): boolean {
  return /^\s*```/.test(line);
}

/** Longest run of consecutive trimmed lines that also appear in the context. */
function longestVerbatimRun(
  lines: string[],
  contextLines: Set<string>,
): number {
  let longest = 0;
  let current = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length >= 8 && contextLines.has(trimmed)) {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return longest;
}

function isCompleteImplementation(
  lines: string[],
  challengeNames: Set<string>,
): string | null {
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(
      lines[index],
    );
    if (!match || !challengeNames.has(match[1])) {
      continue;
    }
    const body = lines
      .slice(index + 1)
      .filter((line) => !SUBSTANTIVE_IGNORE.test(line))
      .filter((line) => !/^\s*(?:raise\s+NotImplementedError\b|return\s+NotImplemented\b)/.test(line));
    if (body.length >= 2) {
      return match[1];
    }
  }
  return null;
}

/** Guards one fenced code block, preserving the fence line itself. */
function guardCodeBlock(state: GuardState, lines: string[]): string[] {
  let body = lines.map((line) => sanitizeLine(state, line));

  const completed = isCompleteImplementation(body, state.challengeNames);
  if (completed) {
    addFinding(state, {
      kind: "complete-implementation",
      detail: `The assistant response contained a completed implementation of a challenge function (${completed}); the body was withheld.`,
    });
    const kept: string[] = [];
    let withholding = false;
    for (const line of body) {
      if (withholding) {
        continue;
      }
      kept.push(line);
      if (
        /^\s*(?:async\s+)?def\s+[A-Za-z_][A-Za-z0-9_]*\s*\(/.test(line) &&
        state.challengeNames.has(
          /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(line)?.[1] ?? "",
        )
      ) {
        withholding = true;
        const indent = /^(\s*)/.exec(line)?.[1] ?? "";
        kept.push(
          `${indent}    # Implementation withheld: Repo Round does not provide completed challenge code.`,
        );
      }
    }
    body = kept;
  }

  if (longestVerbatimRun(body, state.contextLines) >= state.maxVerbatimLines) {
    addFinding(state, {
      kind: "bulk-reproduction",
      detail:
        "The assistant response reproduced a large block of candidate source; the block was replaced with a note.",
    });
    return [
      "# Large verbatim reproduction of candidate code omitted.",
      "# Ask about a specific line range instead.",
    ];
  }

  if (body.length > state.maxCodeBlockLines) {
    addFinding(state, {
      kind: "bulk-reproduction",
      detail: `A code block longer than ${state.maxCodeBlockLines} lines was truncated.`,
    });
    return [
      ...body.slice(0, state.maxCodeBlockLines),
      "# ... truncated ...",
    ];
  }

  return body;
}

function createState(options: ResponseGuardOptions): GuardState {
  return {
    findings: [],
    challengeNames: new Set(
      (options.challengeFunctionNames ?? []).filter(Boolean).map((name) => name),
    ),
    contextLines: new Set(
      (options.contextLines ?? [])
        .map((line) => line.trim())
        .filter((line) => line.length >= 8 && !line.startsWith("---")),
    ),
    maxCodeBlockLines: options.maxCodeBlockLines ?? DEFAULT_MAX_CODE_BLOCK_LINES,
    maxVerbatimLines: options.maxVerbatimLines ?? DEFAULT_MAX_VERBATIM_LINES,
  };
}

/** Guards a complete assistant answer in one pass. */
export function guardAssistantResponse(
  answer: string,
  options: ResponseGuardOptions = {},
): GuardResult {
  const state = createState(options);
  const lines = answer.split(/\r?\n/);
  const output: string[] = [];
  let codeLines: string[] | null = null;

  for (const line of lines) {
    if (codeLines === null) {
      if (isFence(line)) {
        codeLines = [];
        output.push(line);
        continue;
      }
      output.push(sanitizeLine(state, line));
      continue;
    }
    if (isFence(line)) {
      output.push(...guardCodeBlock(state, codeLines));
      output.push(line);
      codeLines = null;
      continue;
    }
    codeLines.push(line);
  }

  if (codeLines !== null) {
    output.push(...guardCodeBlock(state, codeLines));
  }

  return { text: output.join("\n"), findings: [...state.findings] };
}

export interface ResponseGuardStream {
  /** Accepts a model chunk and returns the text that is safe to display now. */
  push(chunk: string): string;
  /** Emits any buffered remainder, guarded. */
  flush(): string;
  /** Structural findings collected so far. */
  findings(): GuardFinding[];
}

/**
 * Streaming variant. Prose streams immediately; a fenced code block is buffered
 * until it closes so it can be validated before the candidate ever sees it.
 */
export function createResponseGuardStream(
  options: ResponseGuardOptions = {},
): ResponseGuardStream {
  const state = createState(options);
  let pending = "";
  let codeLines: string[] | null = null;

  const consume = (line: string, complete: boolean): string => {
    if (codeLines === null) {
      if (isFence(line)) {
        codeLines = [];
        return `${line}\n`;
      }
      return `${sanitizeLine(state, line)}${complete ? "\n" : ""}`;
    }

    if (isFence(line)) {
      const block = guardCodeBlock(state, codeLines);
      codeLines = null;
      return `${block.join("\n")}\n${line}\n`;
    }

    codeLines.push(line);
    return "";
  };

  return {
    push(chunk: string): string {
      pending += chunk;
      let output = "";
      let newline = pending.indexOf("\n");
      while (newline !== -1) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        output += consume(line, true);
        newline = pending.indexOf("\n");
      }
      if (codeLines === null && pending && !holdsFragment(pending)) {
        output += sanitizeLine(state, pending);
        pending = "";
      }
      return output;
    },

    flush(): string {
      let output = "";
      if (pending) {
        output += consume(pending, false);
        pending = "";
      }
      if (codeLines !== null) {
        output += `${guardCodeBlock(state, codeLines).join("\n")}\n`;
        codeLines = null;
      }
      return output;
    },

    findings(): GuardFinding[] {
      return [...state.findings];
    },
  };
}
