/** Pure layout maths and text fitting, kept out of components for testing. */

export const MIN_COLUMNS = 40;
export const MIN_ROWS = 12;

/** Sidebar takes roughly a third of the width, bounded for readability. */
export function sidebarWidth(columns: number): number {
  const third = Math.floor(columns * 0.32);
  return Math.max(18, Math.min(34, third));
}

/** Columns available to the main panel. */
export function contentWidth(columns: number): number {
  return Math.max(columns - sidebarWidth(columns) - 1, 10);
}

/**
 * Clips text to a column budget, appending an ellipsis when it does not fit.
 * Iterates by code point so surrogate pairs are never split.
 */
export function truncateText(text: string, width: number): string {
  if (width <= 0) {
    return "";
  }
  const characters = Array.from(text);
  if (characters.length <= width) {
    return text;
  }
  if (width === 1) {
    return characters[0];
  }
  return `${characters.slice(0, width - 1).join("")}…`;
}

/**
 * Sliding window of rows to render so the cursor stays visible in a short
 * terminal without scrolling the whole frame.
 */
export function visibleRange(
  selectionIndex: number,
  count: number,
  capacity: number,
): { start: number; end: number } {
  if (count <= 0 || capacity <= 0) {
    return { start: 0, end: 0 };
  }
  const size = Math.min(count, capacity);
  const maxStart = count - size;
  const start = Math.max(Math.min(selectionIndex - Math.floor(size / 2), maxStart), 0);
  return { start, end: start + size };
}

/** True when the terminal is too small to render the shell legibly. */
export function isTooSmall(columns: number, rows: number): boolean {
  return columns < MIN_COLUMNS || rows < MIN_ROWS;
}

/**
 * Word-wraps text to a column budget, keeping explicit line breaks (so pasted
 * code stays readable) and hard-splitting words that are longer than a line.
 */
export function wrapText(text: string, width: number): string[] {
  const budget = Math.max(width, 8);
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    if (paragraph.trim() === "") {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;
      if (Array.from(candidate).length <= budget) {
        current = candidate;
        continue;
      }
      if (current) {
        lines.push(current);
        current = "";
      }
      const characters = Array.from(word);
      for (let index = 0; index < characters.length; index += budget) {
        const part = characters.slice(index, index + budget).join("");
        if (index + budget < characters.length) {
          lines.push(part);
        } else {
          current = part;
        }
      }
    }
    if (current) {
      lines.push(current);
    }
  }
  return lines;
}
