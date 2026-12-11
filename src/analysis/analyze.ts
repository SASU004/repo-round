import { resolve } from "path";
import { parsePythonFiles } from "./pythonParser.js";
import { findRepositoryRoot, isTestFile, scanRepository } from "./scan.js";
import {
  ClassInfo,
  FunctionInfo,
  ImportInfo,
  ParsingError,
  RepositoryAnalysis,
} from "./types.js";

export interface AnalyzeOptions {
  root?: string;
  ignorePatterns?: string[];
  pythonPath?: string;
}

export function analyzeRepository(
  inputPath: string,
  options: AnalyzeOptions = {},
): RepositoryAnalysis {
  const root = options.root ? resolve(options.root) : findRepositoryRoot(inputPath);
  const scan = scanRepository(root, options);
  const parsedFiles = parsePythonFiles(
    root,
    scan.pythonFiles.map((file) => file.relativePath),
    options.pythonPath,
  );

  const functions: FunctionInfo[] = [];
  const classes: ClassInfo[] = [];
  const imports: ImportInfo[] = [];
  const parsingErrors: ParsingError[] = [];

  for (const file of parsedFiles) {
    functions.push(...file.functions);
    classes.push(...file.classes);
    imports.push(...file.imports);
    if (file.error) {
      parsingErrors.push({ filePath: file.path, message: file.error });
    }
  }

  functions.sort(
    (left, right) =>
      left.filePath.localeCompare(right.filePath) ||
      left.startLine - right.startLine,
  );
  classes.sort(
    (left, right) =>
      left.filePath.localeCompare(right.filePath) ||
      left.startLine - right.startLine,
  );
  imports.sort(
    (left, right) =>
      left.filePath.localeCompare(right.filePath) ||
      left.startLine - right.startLine,
  );

  const testFiles = scan.pythonFiles
    .map((file) => file.relativePath)
    .filter((filePath) => isTestFile(filePath));

  const methods = functions.filter((fn) => fn.parentClass !== null).length;

  return {
    root,
    summary: {
      pythonFiles: scan.pythonFiles.length,
      classes: classes.length,
      functions: functions.length - methods,
      methods,
      totalFunctions: functions.length,
      imports: imports.length,
      testFiles: testFiles.length,
      parsingErrors: parsingErrors.length,
    },
    testFiles,
    parsingErrors,
    functions,
    classes,
    imports,
    warnings: scan.warnings,
  };
}
