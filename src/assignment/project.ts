import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { ScannedFile } from "../analysis/index.js";

export interface DependencyInfo {
  dependencyFiles: string[];
  dependencies: string[];
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function requirementEntries(text: string): string[] {
  const entries: string[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith("-")) {
      continue;
    }
    entries.push(line);
  }

  return entries;
}

function pyprojectEntries(text: string): string[] {
  const entries: string[] = [];
  const arrayPattern =
    /(?:^|\n)\s*dependencies\s*=\s*\[([\s\S]*?)\](?=\s*(?:#.*)?(?:\r?\n|$))/g;

  for (const match of text.matchAll(arrayPattern)) {
    for (const item of match[1].matchAll(/["']([^"']+)["']/g)) {
      entries.push(item[1]);
    }
  }

  const poetrySections = [
    "[tool.poetry.dependencies]",
    "[tool.poetry.dev-dependencies]",
    "[tool.poetry.group.dev.dependencies]",
  ];

  for (const section of poetrySections) {
    const sectionPattern = new RegExp(
      `(?:^|\\n)${section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\r?\\n([\\s\\S]*?)(?=\\n\\[|$)`,
    );
    const sectionMatch = text.match(sectionPattern);
    if (!sectionMatch) {
      continue;
    }

    for (const line of sectionMatch[1].split(/\r?\n/)) {
      const keyMatch = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=/);
      if (!keyMatch || keyMatch[1].toLowerCase() === "python") {
        continue;
      }
      entries.push(keyMatch[1]);
    }
  }

  return entries;
}

function pipfileEntries(text: string): string[] {
  const entries: string[] = [];
  const sectionPattern =
    /(?:^|\n)\[(packages|dev-packages)\]\r?\n([\s\S]*?)(?=\n\[|$)/g;

  for (const section of text.matchAll(sectionPattern)) {
    for (const line of section[2].split(/\r?\n/)) {
      const keyMatch = line.match(/^\s*([A-Za-z0-9_.-]+)\s*=/);
      if (keyMatch) {
        entries.push(keyMatch[1]);
      }
    }
  }

  return entries;
}

function setupCfgEntries(text: string): string[] {
  const inline = text.match(/(?:^|\n)install_requires\s*=\s*([^\n]+)/);
  if (inline) {
    return inline[1]
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  const block = text.match(
    /(?:^|\n)install_requires\s*=\s*\n([\s\S]*?)(?=\n\S|$)/,
  );
  if (!block) {
    return [];
  }

  return block[1]
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

/**
 * Reads dependency declarations from the copied project. This is deliberately
 * lightweight: it reports declarations for candidate guidance and does not
 * resolve or install packages.
 */
export function collectDependencies(
  workspace: string,
  files: ScannedFile[],
): DependencyInfo {
  const dependencyFiles = new Set<string>();
  const entries: string[] = [];
  const byPath = new Map(files.map((file) => [file.relativePath, file]));

  for (const file of files) {
    if (/(^|\/)requirements[^/]*\.txt$/i.test(file.relativePath)) {
      const text = readText(file.absolutePath);
      if (text === null) {
        continue;
      }
      dependencyFiles.add(file.relativePath);
      entries.push(...requirementEntries(text));
    }
  }

  const pyproject = byPath.get("pyproject.toml");
  if (pyproject) {
    const text = readText(pyproject.absolutePath);
    if (text !== null) {
      dependencyFiles.add(pyproject.relativePath);
      entries.push(...pyprojectEntries(text));
    }
  }

  const pipfile = byPath.get("Pipfile");
  if (pipfile) {
    const text = readText(pipfile.absolutePath);
    if (text !== null) {
      dependencyFiles.add(pipfile.relativePath);
      entries.push(...pipfileEntries(text));
    }
  }

  const setupCfg = byPath.get("setup.cfg");
  if (setupCfg) {
    const text = readText(setupCfg.absolutePath);
    if (text !== null) {
      dependencyFiles.add(setupCfg.relativePath);
      entries.push(...setupCfgEntries(text));
    }
  }

  if (existsSync(join(workspace, "setup.py"))) {
    dependencyFiles.add("setup.py");
  }

  const seen = new Set<string>();
  const dependencies: string[] = [];
  for (const entry of entries) {
    const clean = entry.trim();
    if (!clean) {
      continue;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    dependencies.push(clean);
  }

  return {
    dependencyFiles: uniqueSorted(dependencyFiles),
    dependencies,
  };
}

export function extractProjectTitle(
  readme: string | null,
  fallback: string,
): string {
  if (readme) {
    for (const line of readme.split(/\r?\n/)) {
      const match = line.match(/^#\s+(.+?)\s*#*\s*$/);
      if (match && match[1].trim()) {
        return match[1].replace(/[\u0000-\u001f]/g, "").trim().slice(0, 120);
      }
    }
  }

  return fallback.trim() || "Python Project";
}

export function discoverDocumentationFiles(
  files: ScannedFile[],
  preservedReadme: string | null,
): string[] {
  const documentation = files
    .map((file) => file.relativePath)
    .filter((filePath) => /\.(md|markdown)$/i.test(filePath))
    .filter((filePath) => filePath.toLowerCase() !== "readme.md");

  if (preservedReadme) {
    documentation.push(preservedReadme);
  }

  return uniqueSorted(documentation);
}

export function readFileText(path: string): string | null {
  return readText(path);
}
