import { replaceCode } from "./markdown";

const MAX = 60_000;
const REMOVED = "(link removed)";
const CUT = "…(truncated)";
const LINK = /\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)/g;
// Entities that stay as written: what this file itself writes, and a few harmless ones.
const ENTITY = /&(?!(?:amp|lt|gt|quot|nbsp|#(?:36|40|58|91|92|96|126));)(?=#\w+;|[a-z][a-z0-9]*;)/gi;

const normalize = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
const entity = (char: string) => `&#${char.charCodeAt(0)};`;

/** The text GitHub renders as Markdown, with code blocks and spans removed. */
export const withoutCode = (text: string) => replaceCode(normalize(text), () => "");

const quietMentions = (text: string) =>
  text
    .replace(/(^|[^A-Za-z0-9`])@(?=[A-Za-z0-9])/g, "$1@\u200b")
    .replace(
      /(?<![A-Za-z0-9])(close[sd]?|fix(?:e[sd])?|resolve[sd]?)(\s*:?\s+)((?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/)|(?:[\w.-]+\/[\w.-]+)?#|GH-)(\d+)/gi,
      "$1$2$3\u200b$4",
    );

function cleanUrl(url: string): string {
  const rest = url.match(/[)\].,;:!?"'*_]*$/)![0];
  return isGitHub(url.slice(0, url.length - rest.length)) ? url : `${REMOVED}${rest}`;
}

/** Cleans text outside code. Placeholders (\0n\0) stand for the code between it. */
function cleanText(text: string): string {
  let out = text.replace(ENTITY, "&amp;");
  // Backticks and tildes left over could pair up differently on GitHub and swallow or expose code.
  out = out.replace(/\\*`/g, "&#96;").replace(/~{3,}/g, (run) => "&#126;".repeat(run.length));
  // Nested constructs like [![x](a)](b) only surface after one pass, so repeat until stable.
  for (let previous = ""; previous !== out; ) {
    previous = out;
    out = out.replace(/!\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, "(image removed: $1)");
  }
  out = out.replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, "");
  // Every tag is escaped: even a harmless one alone on a line starts an HTML block, where code spans
  // stop being code. GFM allows newlines inside a tag, so match across lines.
  out = out.replace(/<[^>]*>?/g, (tag) => tag.replace(/</g, "&lt;").replace(/>/g, "&gt;"));

  const links: string[] = [];
  out = out.replace(LINK, (_, label: string, url: string) => {
    if (!isGitHub(url)) return `${label} ${REMOVED}`;
    const text = quietMentions(label).replace(/\[/g, "&#91;").replace(/\\+$/, "");
    return `\u0001${links.push(`[${text}](${url})`) - 1}\u0001`;
  });
  // What is left cannot be a link GitHub should make: no targets, no definitions, no footnotes.
  out = out.replace(/\]\(/g, "]&#40;").replace(/\]:/g, "]&#58;");
  // Labels and math can span lines and take a backtick with them, so none may start before code.
  if (text.includes("\u0000")) out = out.replace(/[[$]/g, entity);

  // An `@` in a kept URL is set aside, because a zero-width space would break the link.
  out = out.replace(/(?:\bhttps?:)?\/\/[^\s<\u0000\u0001]+/gi, (run) => {
    const url = cleanUrl(run);
    return url === run && /^https:.*@/i.test(url) ? `\u0001${links.push(url) - 1}\u0001` : url;
  });
  out = out.replace(/(?<![A-Za-z0-9])www\.[^\s<\u0000\u0001]*/gi, REMOVED);
  out = quietMentions(out).replace(/\u0001(\d+)\u0001/g, (_, index: string) => links[Number(index)]!);
  return (
    out
      // GitHub reads a bare URL up to the next space, backticks included.
      .replace(/(\/\/[^\s\u0000<]*)(?=\u0000)/g, "$1 ")
      // `$` right next to a code span makes it a formula, even written as an entity.
      .replace(/&#36;(?=\u0000)/g, "&#36; ")
      .replace(/(\u0000\d+\u0000)(?=&#36;)/g, "$1 ")
      .replace(/\\(?=\u0000)/g, "&#92;")
      .replace(/(\u0000\d+\u0000)(?=\u0000)/g, "$1 ")
  );
}

function pass(text: string, inline: boolean): string {
  // GitHub renders nothing inside code, so code is set aside untouched; otherwise `a <= b` would show `&lt;`.
  // Control characters were stripped before, so the placeholders cannot be forged.
  const code: string[] = [];
  const outside = replaceCode(text.trim(), (match) => `\u0000${code.push(match) - 1}\u0000`, inline);
  return cleanText(outside)
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => code[Number(index)]!)
    // tidy finds its own comments by these markers, so model text never holds one, even as code.
    .replace(/<!--(?=\s*tidy:)/g, "<!--\u200b")
    .trim();
}

/**
 * Makes model-written Markdown safe to post as the bot: no pings, no images or embeds that could
 * leak data through URLs, no links outside GitHub, and no keywords that close other issues.
 */
export function sanitize(text: string, max = MAX, inline = false): string {
  const input = normalize(text);
  const full = input.length <= max ? pass(input, inline) : null;
  if (full !== null && full.length <= max) return full;
  // Cutting the result could cut code open and bring its content to life, so the input is cut instead.
  const ending = inline ? ` ${CUT}` : `\n\n${CUT}`;
  for (let size = Math.min(input.length, max - ending.length); size > 0; size = Math.floor(size * 0.8)) {
    const out = pass(input.slice(0, size), inline);
    if (out.length + ending.length <= max) return `${out}${ending}`;
  }
  return CUT;
}

/** The same for text that stays on one line, such as a list item, where nothing can be a code block. */
export const sanitizeLine = (text: string, max = MAX) => sanitize(text.replace(/\s+/g, " "), max, true);

/** For titles and commit subjects, which GitHub shows as plain text, so entities would be visible there. */
export function plainLine(text: string, max: number): string {
  return quietMentions(normalize(text).replace(/\s+/g, " ").trim()).slice(0, max).trim();
}

function isGitHub(url: string): boolean {
  if (url === "" || url.startsWith("#")) return true;
  // Markdown decodes these inside a URL, so what is checked here would not be what GitHub links to.
  if (/[\\\u0000]|&(?:#|[a-z][a-z0-9]*;)/i.test(url)) return false;
  if (url.startsWith("/")) return !url.startsWith("//") || isGitHub(`https:${url}`);
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && (parsed.hostname === "github.com" || parsed.hostname === "docs.github.com");
  } catch {
    return false;
  }
}
