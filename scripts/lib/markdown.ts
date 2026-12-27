// Finds the code in Markdown the way GitHub does, and only where that is certain. Whatever is left out here
// is cleaned as text by sanitize.ts, so a wrong "not code" costs formatting, never safety.

// A backslash before the opening backtick makes it literal on GitHub, so that is not code.
const SPAN = /(?<![`\\])(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g;
// The line under a table's header. Table cells split at `|` even inside backticks.
const TABLE = /^(?=[^\n]*-)(?=[^\n]*[|:])[ \t>*+\-\d.)|:]+$/m;

/** The index of the line that closes the fence opened on `start`, or -1 when the block is not certainly code. */
function fenceEnd(lines: string[], start: number, table: boolean): number {
  const [, indent = "", fence = "", info = ""] = lines[start]!.match(/^( *)(`{3,}|~{3,})(.*)$/) ?? [];
  if (!fence || (fence[0] === "`" && info.includes("`"))) return -1;
  if (!indent) {
    const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`);
    const end = lines.findIndex((line, i) => i > start && close.test(line));
    // GitHub runs an unclosed fence to the end of the text.
    return end < 0 ? lines.length : end;
  }
  // An indented fence may belong to a list or continue a paragraph; these rules make it code either way.
  if (fence[0] === "~" || table) return -1;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.replace(/[ \t]+$/, "") === indent + fence) return i;
    if ((/[^ \t]/.test(line) && !line.startsWith(indent)) || line.includes(fence)) return -1;
  }
  return -1;
}

/** Replaces code blocks and spans with what `keep` returns; `inline` text is one line, so it has no blocks. */
export function replaceCode(text: string, keep: (code: string) => string, inline = false): string {
  const lines = text.split("\n");
  const table = !inline && TABLE.test(text);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const end = inline ? -1 : fenceEnd(lines, i, table);
    if (end < 0) {
      out.push(lines[i]!.replace(SPAN, (span) => (table && span.includes("|") ? span : keep(span))));
      continue;
    }
    const block = lines.slice(i, end + 1);
    if (end === lines.length) block.push(lines[i]!.match(/^(`+|~+)/)![0]);
    out.push(keep(block.join("\n")));
    i = end;
  }
  return out.join("\n");
}
