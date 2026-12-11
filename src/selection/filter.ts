import { FunctionInfo } from "../analysis/index.js";
import { dependencyComplexity, meaningfulParameters } from "./metrics.js";
import { ExclusionCode, ResolvedSelectionConfig } from "./types.js";

export interface FilterContext {
  config: ResolvedSelectionConfig;
  testFiles: Set<string>;
}

export interface FilterRule {
  code: ExclusionCode;
  applies(fn: FunctionInfo, context: FilterContext): boolean;
  reason(fn: FunctionInfo, context: FilterContext): string;
}

const ABSTRACT_DECORATORS = new Set([
  "abstractmethod",
  "abstractclassmethod",
  "abstractstaticmethod",
  "abstractproperty",
]);

const FRAMEWORK_DECORATORS = [
  /^pytest\.fixture$/,
  /\.fixture$/,
  /\.route$/,
  /\.command$/,
  /\.task$/,
  /\.on_event$/,
  /\.before_request$/,
  /\.after_request$/,
];

const INITIALIZATION_NAMES = new Set([
  "setup",
  "teardown",
  "configure",
  "initialize",
  "init",
  "bootstrap",
  "startup",
  "shutdown",
]);

const ENTRY_POINT_NAMES = new Set(["main", "__main__"]);

function lastSegment(value: string): string {
  const segments = value.split(".");
  return segments[segments.length - 1];
}

/**
 * Ordered filtering rules. The first matching rule determines a candidate's
 * exclusion code and reason. Rules are intentionally small so more can be added.
 */
export const FILTER_RULES: FilterRule[] = [
  {
    code: "test-function",
    applies: (fn, context) => context.testFiles.has(fn.filePath),
    reason: () => "Function is defined in a test file.",
  },
  {
    code: "dunder-method",
    applies: (fn) => /^__.*__$/.test(fn.name),
    reason: (fn) => `"${fn.name}" is a Python special method.`,
  },
  {
    code: "module-entry-point",
    applies: (fn) => ENTRY_POINT_NAMES.has(fn.name),
    reason: (fn) => `"${fn.name}" looks like a module entry point.`,
  },
  {
    code: "abstract-method",
    applies: (fn) =>
      fn.decorators.some((decorator) => ABSTRACT_DECORATORS.has(lastSegment(decorator))),
    reason: (fn) => `"${fn.qualifiedName}" is an abstract method.`,
  },
  {
    code: "framework-managed",
    applies: (fn) =>
      fn.decorators.some((decorator) =>
        FRAMEWORK_DECORATORS.some((pattern) => pattern.test(decorator)),
      ),
    reason: (fn) =>
      `"${fn.qualifiedName}" is managed by a framework decorator (${fn.decorators.join(", ")}).`,
  },
  {
    code: "initialization",
    applies: (fn) => INITIALIZATION_NAMES.has(fn.name.toLowerCase()),
    reason: (fn) => `"${fn.name}" appears to be initialization or lifecycle code.`,
  },
  {
    code: "stub",
    applies: (fn) => fn.isStub,
    reason: () => "Function is empty, a stub, or only returns None.",
  },
  {
    code: "too-small",
    applies: (fn, context) =>
      fn.bodyStatementCount < context.config.minBodyStatements,
    reason: (fn, context) =>
      `Only ${fn.bodyStatementCount} executable statement(s); minimum is ${context.config.minBodyStatements}.`,
  },
  {
    code: "too-large",
    applies: (fn, context) =>
      fn.bodySize > context.config.maxBodySize ||
      fn.complexity > context.config.maxComplexity,
    reason: (fn, context) =>
      `Implementation is too large (${fn.bodySize} lines, complexity ${fn.complexity}; maximum ${context.config.maxBodySize} lines / ${context.config.maxComplexity}).`,
  },
  {
    code: "too-many-parameters",
    applies: (fn, context) =>
      meaningfulParameters(fn).length > context.config.maxParameters,
    reason: (fn, context) =>
      `${meaningfulParameters(fn).length} parameters exceed the maximum of ${context.config.maxParameters}.`,
  },
  {
    code: "high-dependency",
    applies: (fn, context) =>
      dependencyComplexity(fn) > context.config.maxDependencyComplexity,
    reason: (fn, context) =>
      `Dependency complexity ${dependencyComplexity(fn)} exceeds the maximum of ${context.config.maxDependencyComplexity}.`,
  },
];
