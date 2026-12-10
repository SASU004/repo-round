interface IgnoreRule {
  regex: RegExp;
  negated: boolean;
  dirOnly: boolean;
}

function globToRegex(pattern: string): string {
  let result = "";

  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];

    if (character === "*") {
      if (pattern[index + 1] === "*") {
        if (pattern[index + 2] === "/") {
          result += "(?:.*/)?";
          index += 2;
        } else {
          result += ".*";
          index += 1;
        }
      } else {
        result += "[^/]*";
      }
      continue;
    }

    if (character === "?") {
      result += "[^/]";
      continue;
    }

    if ("\\^$+.()|{}[]".includes(character)) {
      result += `\\${character}`;
      continue;
    }

    result += character;
  }

  return result;
}

export class IgnoreMatcher {
  private readonly rules: IgnoreRule[] = [];

  constructor(patterns: string[] = []) {
    for (const pattern of patterns) {
      this.add(pattern);
    }
  }

  add(rawPattern: string): void {
    let pattern = rawPattern.trim();
    if (!pattern || pattern.startsWith("#")) {
      return;
    }

    const negated = pattern.startsWith("!");
    if (negated) {
      pattern = pattern.slice(1);
    }

    const dirOnly = pattern.endsWith("/");
    if (dirOnly) {
      pattern = pattern.slice(0, -1);
    }

    const anchored = pattern.startsWith("/");
    if (anchored) {
      pattern = pattern.slice(1);
    }

    if (!pattern) {
      return;
    }

    const hasSlash = pattern.includes("/");
    const prefix = anchored || hasSlash ? "^" : "(?:^|/)";
    const body = globToRegex(pattern);

    this.rules.push({
      regex: new RegExp(`${prefix}${body}(?:/.*)?$`),
      negated,
      dirOnly,
    });
  }

  ignores(relativePath: string, isDirectory: boolean): boolean {
    const path = relativePath.replace(/\\/g, "/").replace(/^\.\//, "");
    let ignored = false;

    for (const rule of this.rules) {
      if (rule.dirOnly && !isDirectory) {
        continue;
      }

      if (rule.regex.test(path)) {
        ignored = !rule.negated;
      }
    }

    return ignored;
  }
}
