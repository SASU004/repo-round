export interface PythonParameter {
  name: string;
  annotation: string | null;
  default: string | null;
  kind: "positional" | "vararg" | "keyword_only" | "kwarg";
}

export interface FunctionInfo {
  filePath: string;
  name: string;
  qualifiedName: string;
  parentClass: string | null;
  parameters: PythonParameter[];
  returnAnnotation: string | null;
  /** Canonical signature text without decorators, e.g. `def f(x: int) -> int`. */
  signature: string;
  docstring: string | null;
  startLine: number;
  endLine: number;
  bodySize: number;
  decorators: string[];
  isAsync: boolean;
  isStub: boolean;
  /** Approximate cyclomatic complexity: 1 + decision points in the body. */
  complexity: number;
  /** Executable statements, excluding docstrings, `pass` and `...`. */
  bodyStatementCount: number;
  /** External names referenced by the body (locals, `self`, builtins excluded). */
  dependencies: string[];
  /** Called callables excluding locals, `self`/`cls` and builtins. */
  calls: string[];
}

export interface ClassInfo {
  filePath: string;
  name: string;
  qualifiedName: string;
  docstring: string | null;
  startLine: number;
  endLine: number;
  methodCount: number;
}

export interface ImportInfo {
  filePath: string;
  source: string;
  name: string;
  alias: string | null;
  startLine: number;
}

export interface ParsingError {
  filePath: string;
  message: string;
}

export interface RepositorySummary {
  pythonFiles: number;
  classes: number;
  functions: number;
  methods: number;
  totalFunctions: number;
  imports: number;
  testFiles: number;
  parsingErrors: number;
}

export interface RepositoryAnalysis {
  root: string;
  summary: RepositorySummary;
  testFiles: string[];
  parsingErrors: ParsingError[];
  functions: FunctionInfo[];
  classes: ClassInfo[];
  imports: ImportInfo[];
  warnings: string[];
}
