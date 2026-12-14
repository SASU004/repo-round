import { FunctionInfo } from "../analysis/index.js";
import {
  ChallengeDefinition,
  ChallengeDependency,
  DependencyKind,
  PlanError,
} from "./types.js";

/** One challenge's functions, used to infer edges between challenges. */
export interface DependencyNode {
  challengeId: string;
  functions: FunctionInfo[];
}

/** Names that are too generic to imply a real shared contract. */
const GENERIC_SYMBOLS = new Set([
  "self",
  "cls",
  "os",
  "sys",
  "re",
  "json",
  "logging",
  "typing",
  "collections",
  "dataclasses",
  "pathlib",
  "datetime",
  "time",
  "math",
  "random",
  "abc",
  "enum",
  "functools",
  "itertools",
  "unittest",
  "pytest",
]);

function dependencyId(from: string, to: string, kind: DependencyKind): string {
  return `dep-${kind}-${from}-${to}`;
}

function normalizeName(value: string): string {
  const trimmed = value.trim();
  const dot = trimmed.lastIndexOf(".");
  return (dot >= 0 ? trimmed.slice(dot + 1) : trimmed).toLowerCase();
}

interface IndexedFunction {
  challengeId: string;
  fn: FunctionInfo;
}

/**
 * Extra static evidence available while planning: repository imports and test
 * functions. Both are optional so callers that only have selected functions
 * keep the original call/shared-symbol behaviour.
 */
export interface DependencyInferenceContext {
  imports?: Array<{
    filePath: string;
    source: string;
    name: string;
    alias: string | null;
    startLine: number;
  }>;
  testFiles?: string[];
  testFunctions?: FunctionInfo[];
}

function moduleSimpleName(source: string): string {
  const trimmed = source.trim().toLowerCase();
  const clean = trimmed.endsWith(".py") ? trimmed.slice(0, -3) : trimmed;
  return clean;
}

function fileModuleName(filePath: string): string {
  const base = filePath.split("/").pop() ?? filePath;
  return base.toLowerCase().endsWith(".py") ? base.slice(0, -3).toLowerCase() : base.toLowerCase();
}

/**
 * Infers challenge dependency edges from static signals.
 *
 * Strongest signal first: a direct call between selected functions, annotated
 * with parameter-propagation evidence when the caller forwards same-named
 * parameters. Weaker signals — a shared external symbol, an import
 * relationship, or co-occurrence in the same existing test — produce optional
 * unverified edges and are therefore never `required`.
 */
export function inferDependencies(
  nodes: DependencyNode[],
  context: DependencyInferenceContext = {},
): ChallengeDependency[] {
  const byName = new Map<string, IndexedFunction[]>();
  for (const node of nodes) {
    for (const fn of node.functions) {
      for (const key of new Set([
        normalizeName(fn.name),
        normalizeName(fn.qualifiedName),
      ])) {
        if (!key) {
          continue;
        }
        const list = byName.get(key) ?? [];
        list.push({ challengeId: node.challengeId, fn });
        byName.set(key, list);
      }
    }
  }

  const edges = new Map<string, ChallengeDependency>();

  const addEdge = (edge: ChallengeDependency): void => {
    if (edge.fromChallengeId === edge.toChallengeId) {
      return;
    }
    const key = `${edge.fromChallengeId}\u0000${edge.toChallengeId}`;
    const existing = edges.get(key);
    if (!existing) {
      edges.set(key, edge);
      return;
    }
    // A verified, required edge always wins over an inferred, optional one.
    if (existing.required && !edge.required) {
      return;
    }
    if (!existing.required && edge.required) {
      edges.set(key, edge);
      return;
    }
    if (edge.evidence.length > existing.evidence.length) {
      edges.set(key, edge);
    }
  };

  // Signal 1: call edges between selected functions.
  for (const node of nodes) {
    for (const fn of node.functions) {
      for (const call of fn.calls) {
        const key = normalizeName(call);
        if (!key) {
          continue;
        }
        for (const target of byName.get(key) ?? []) {
          if (target.challengeId === node.challengeId) {
            continue;
          }
          const crossFile = target.fn.filePath !== fn.filePath;
          const targetParameters = new Set(
            target.fn.parameters.map((parameter) => parameter.name.toLowerCase()),
          );
          const propagated = fn.parameters
            .map((parameter) => parameter.name)
            .filter(
              (name) =>
                name !== "self" &&
                name !== "cls" &&
                targetParameters.has(name.toLowerCase()),
            );
          const evidence = [
            `call:${fn.filePath}#${fn.qualifiedName}->${target.fn.filePath}#${target.fn.qualifiedName}`,
            ...propagated.map(
              (name) =>
                `parameter:${name}(${fn.qualifiedName}->${target.fn.qualifiedName})`,
            ),
          ];
          const rationale =
            propagated.length > 0
              ? `${fn.qualifiedName} calls ${target.fn.qualifiedName} and forwards ${propagated.join(", ")}, so the callee must work before the caller can be tested.`
              : `${fn.qualifiedName} calls ${target.fn.qualifiedName}, so the callee must work before the caller can be tested.`;
          addEdge({
            dependencyId: dependencyId(
              node.challengeId,
              target.challengeId,
              crossFile ? "cross-module" : "sequential-prerequisite",
            ),
            fromChallengeId: node.challengeId,
            toChallengeId: target.challengeId,
            kind: crossFile ? "cross-module" : "sequential-prerequisite",
            required: true,
            rationale,
            evidence,
            verification: "static",
          });
        }
      }
    }
  }

  // Signal 2: a shared external symbol between challenges in different files.
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const left = nodes[i];
      const right = nodes[j];
      const shared = new Set<string>();
      for (const a of left.functions) {
        for (const b of right.functions) {
          for (const symbol of a.dependencies) {
            const key = normalizeName(symbol);
            if (!key || key.length < 3 || GENERIC_SYMBOLS.has(key)) {
              continue;
            }
            const other = b.dependencies.map(normalizeName);
            if (other.includes(key)) {
              shared.add(key);
            }
          }
        }
      }
      if (shared.size === 0) {
        continue;
      }
      const symbols = [...shared].sort();
      addEdge({
        dependencyId: dependencyId(
          left.challengeId,
          right.challengeId,
          "shared-contract",
        ),
        fromChallengeId: left.challengeId,
        toChallengeId: right.challengeId,
        kind: "shared-contract",
        required: false,
        rationale: `Both challenges reference ${symbols.join(", ")}, so their agreed behaviour must stay compatible.`,
        evidence: symbols.map((symbol) => `symbol:${symbol}`),
        verification: "unverified",
      });
    }
  }

  // Signal 3: an import relationship between files that own selected functions.
  // Only an actual import of the other challenge's module is considered; the
  // edge is optional because an import alone does not prove data flow.
  const challengeIdsByModule = new Map<string, string[]>();
  const challengeIdsByFile = new Map<string, string[]>();
  for (const node of nodes) {
    for (const fn of node.functions) {
      const moduleName = fileModuleName(fn.filePath);
      const modules = challengeIdsByModule.get(moduleName) ?? [];
      if (!modules.includes(node.challengeId)) {
        modules.push(node.challengeId);
      }
      challengeIdsByModule.set(moduleName, modules);
      const files = challengeIdsByFile.get(fn.filePath) ?? [];
      if (!files.includes(node.challengeId)) {
        files.push(node.challengeId);
      }
      challengeIdsByFile.set(fn.filePath, files);
    }
  }
  for (const imported of context.imports ?? []) {
    const importers = challengeIdsByFile.get(imported.filePath) ?? [];
    const importedModule = moduleSimpleName(imported.source);
    const targets = challengeIdsByModule.get(importedModule) ?? [];
    for (const importer of importers) {
      for (const target of targets) {
        if (importer === target) {
          continue;
        }
        addEdge({
          dependencyId: dependencyId(importer, target, "import-relationship"),
          fromChallengeId: importer,
          toChallengeId: target,
          kind: "import-relationship",
          required: false,
          rationale: `${imported.filePath} imports ${imported.source}, linking it to the challenge that owns ${importedModule}.`,
          evidence: [`import:${imported.filePath}->${imported.source}`],
          verification: "unverified",
        });
      }
    }
  }

  // Signal 4: co-occurrence in an existing test. When one test function
  // references functions from two challenges, those challenges are likely to
  // be assessed together; the edge stays optional because static references do
  // not prove runtime interaction.
  const testFileSet = new Set(context.testFiles ?? []);
  for (const testFunction of context.testFunctions ?? []) {
    if (testFileSet.size > 0 && !testFileSet.has(testFunction.filePath)) {
      continue;
    }
    if (testFileSet.size === 0 && !testFunction.filePath.includes("test")) {
      continue;
    }
    const referenced = new Set(
      [...testFunction.calls, ...testFunction.dependencies].map(normalizeName),
    );
    const exercised: string[] = [];
    for (const node of nodes) {
      const touches = node.functions.some((fn) => {
        const names = new Set([
          normalizeName(fn.name),
          normalizeName(fn.qualifiedName),
        ]);
        for (const name of names) {
          if (referenced.has(name)) {
            return true;
          }
        }
        return false;
      });
      if (touches && !exercised.includes(node.challengeId)) {
        exercised.push(node.challengeId);
      }
    }
    if (exercised.length < 2) {
      continue;
    }
    const anchor = exercised[0];
    for (const other of exercised.slice(1)) {
      addEdge({
        dependencyId: dependencyId(anchor, other, "test-co-occurrence"),
        fromChallengeId: anchor,
        toChallengeId: other,
        kind: "test-co-occurrence",
        required: false,
        rationale: `Existing test ${testFunction.qualifiedName} exercises functions from both challenges, so their changes should be checked together.`,
        evidence: [`test:${testFunction.filePath}#${testFunction.qualifiedName}`],
        verification: "unverified",
      });
    }
  }

  return [...edges.values()].sort((a, b) =>
    a.dependencyId.localeCompare(b.dependencyId),
  );
}

/**
 * Ensures every edge references a real challenge and that the required edges
 * form a directed acyclic graph. Cycles are a planning error, not a puzzle.
 */
export function assertAcyclic(
  challengeIds: string[],
  dependencies: ChallengeDependency[],
): void {
  const known = new Set(challengeIds);
  for (const edge of dependencies) {
    if (!known.has(edge.fromChallengeId) || !known.has(edge.toChallengeId)) {
      throw new PlanError(
        "invalid-plan",
        `Dependency ${edge.dependencyId} references an unknown challenge.`,
        edge,
      );
    }
    if (edge.fromChallengeId === edge.toChallengeId) {
      throw new PlanError(
        "dependency-cycle",
        `Challenge ${edge.fromChallengeId} depends on itself.`,
        edge,
      );
    }
  }

  const required = dependencies.filter((edge) => edge.required);
  const state = new Map<string, "visiting" | "done">();
  const outgoing = new Map<string, string[]>();
  for (const edge of required) {
    const list = outgoing.get(edge.fromChallengeId) ?? [];
    list.push(edge.toChallengeId);
    outgoing.set(edge.fromChallengeId, list);
  }

  const visit = (node: string, path: string[]): void => {
    const current = state.get(node);
    if (current === "done") {
      return;
    }
    if (current === "visiting") {
      throw new PlanError(
        "dependency-cycle",
        `Dependency cycle detected: ${[...path, node].join(" -> ")}.`,
        { cycle: [...path, node] },
      );
    }
    state.set(node, "visiting");
    for (const next of outgoing.get(node) ?? []) {
      visit(next, [...path, node]);
    }
    state.set(node, "done");
  };

  for (const id of challengeIds) {
    visit(id, []);
  }
}

/** Returns challenge ids in dependency order (prerequisites first). */
export function dependencyOrder(
  challengeIds: string[],
  dependencies: ChallengeDependency[],
): string[] {
  const prerequisites = new Map<string, string[]>();
  for (const edge of dependencies) {
    if (!edge.required) {
      continue;
    }
    const list = prerequisites.get(edge.fromChallengeId) ?? [];
    list.push(edge.toChallengeId);
    prerequisites.set(edge.fromChallengeId, list);
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  const visit = (node: string): void => {
    if (seen.has(node)) {
      return;
    }
    seen.add(node);
    for (const prerequisite of prerequisites.get(node) ?? []) {
      visit(prerequisite);
    }
    ordered.push(node);
  };
  for (const id of challengeIds) {
    visit(id);
  }
  return ordered;
}

/**
 * Counts challenges that need at least one other challenge to be testable.
 * Each of them is expected to receive a combination test.
 */
export function dependentChallengeCount(
  challenges: ChallengeDefinition[],
  dependencies: ChallengeDependency[],
): number {
  const dependents = new Set(
    dependencies
      .filter((edge) => edge.required)
      .map((edge) => edge.fromChallengeId),
  );
  return challenges.filter((challenge) =>
    dependents.has(challenge.challengeId),
  ).length;
}
