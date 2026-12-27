import { sanitize, sanitizeLine } from "./sanitize";

export const MAX_COMMENTS = 30;

/** New-file line numbers GitHub accepts inline comments on, per path. */
export function commentableLines(diff: string): Map<string, Set<number>> {
  const lines = new Map<string, Set<number>>();
  let current: Set<number> | undefined;
  let next = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = undefined;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const path = line.slice(4).trim();
      current = path === "/dev/null" ? undefined : new Set();
      if (current) lines.set(path.replace(/^b\//, ""), current);
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }
    if (!current || line.startsWith("--- ") || line.startsWith("\\")) continue;
    if (line.startsWith("+") || line.startsWith(" ")) current.add(next++);
  }
  return lines;
}

export interface ReviewComment {
  path: string;
  line: number;
  /** First line of a multi-line comment; the suggestion replaces start_line..line. */
  start_line?: number;
  body: string;
  /** Replacement code for the commented lines, posted as a one-click suggestion. */
  suggestion?: string;
}

export const MAX_SUGGESTION_LINES = 20;

/**
 * Appends a GitHub suggestion block, which the author can commit with one click. The fence is longer
 * than any backtick run in the code, so the code cannot close it early.
 */
export function withSuggestion(body: string, suggestion: string): string {
  const fence = "`".repeat(Math.max(3, ...[...suggestion.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${body}\n\n${fence}suggestion\n${suggestion.replace(/\r\n?/g, "\n").replace(/\n$/, "")}\n${fence}`;
}

export const VERDICTS = { ready: "✅ Ready to merge", changes: "⚠️ Needs changes", comments: "💬 Comments" } as const;

export interface Review {
  verdict: keyof typeof VERDICTS;
  summary: string;
  findings: string[];
  /** Earlier findings the new commits resolved; only in follow-up reviews. */
  fixed: string[];
  checks: string;
  checked: string[];
  comments: ReviewComment[];
}

const item = (text: string) => sanitizeLine(text, 1500);
const items = (value: unknown, max = 20) =>
  (Array.isArray(value) ? value : []).filter((v): v is string => typeof v === "string" && v.trim() !== "").slice(0, max).map(item);

/** Keeps only comments that point at lines in this diff; the rest become findings. */
export function validateReview(raw: unknown, diff: string): Review {
  const value = raw as Partial<Record<keyof Review, unknown>>;
  if (!value || typeof value.summary !== "string") throw new Error("Review result needs a summary");
  const valid = commentableLines(diff);
  const comments: ReviewComment[] = [];
  const findings = items(value.findings);
  for (const entry of Array.isArray(value.comments) ? value.comments.slice(0, MAX_COMMENTS) : []) {
    const comment = entry as Partial<Omit<ReviewComment, "suggestion">> & { suggestion?: unknown };
    if (typeof comment.path !== "string" || !Number.isInteger(comment.line) || typeof comment.body !== "string") continue;
    const body = sanitize(comment.body, 4000);
    if (!body) continue;
    const lines = valid.get(comment.path);
    if (!lines?.has(comment.line!)) {
      findings.push(item(`\`${comment.path.replace(/`/g, "")}:${comment.line}\`: ${body}`));
      continue;
    }
    const start = Number.isInteger(comment.start_line) && comment.start_line! < comment.line! ? comment.start_line! : undefined;
    // Every line of the range must be in the same part of the diff, or GitHub rejects the comment.
    const first = start ?? comment.line!;
    const length = comment.line! - first + 1;
    const inDiff = length <= MAX_SUGGESTION_LINES && Array.from({ length }, (_, i) => first + i).every((n) => lines.has(n));
    const suggestion = typeof comment.suggestion === "string" && comment.suggestion.length <= 4000 && inDiff ? comment.suggestion : undefined;
    comments.push({
      path: comment.path,
      line: comment.line!,
      ...(start !== undefined && inDiff ? { start_line: start } : {}),
      body,
      ...(suggestion === undefined ? {} : { suggestion }),
    });
  }
  return {
    verdict: value.verdict === "ready" || value.verdict === "changes" ? value.verdict : "comments",
    summary: sanitize(value.summary, 2000),
    findings,
    fixed: items(value.fixed),
    checks: typeof value.checks === "string" ? sanitize(value.checks, 3000) : "",
    checked: items(value.checked),
    comments,
  };
}

/** `renderReview` within GitHub's size limit. Whole parts go, because a cut could open code and bring it to life. */
export function fitReview(review: Review, options: { followUp: boolean; extras: string }, max: number): string {
  const shorter: Review[] = [
    { ...review, checked: [] },
    { ...review, checked: [], fixed: [] },
    { ...review, checked: [], fixed: [], findings: review.findings.slice(0, 10) },
  ];
  const full = renderReview(review, options);
  if (full.length <= max) return full;
  const note = "\n\n_This review was shortened to fit GitHub's limit._";
  for (const part of shorter) {
    const text = renderReview(part, options) + note;
    if (text.length <= max) return text;
  }
  return renderReview({ ...shorter[2]!, findings: [] }, { ...options, extras: "" }) + note;
}

/** The same layout for every review, so the verdict and findings are easy to scan. */
export function renderReview(review: Review, options: { followUp: boolean; extras: string }): string {
  const list = (title: string, entries: string[]) => (entries.length ? `**${title}**\n${entries.map((e) => `- ${e}`).join("\n")}` : "");
  const parts = [
    `**${VERDICTS[review.verdict]}**`,
    review.summary,
    list("Fixed since the last review", review.fixed),
    list(options.followUp ? "Still open or new" : "Findings", review.findings),
    review.checks ? `**Checks**\n${review.checks}` : "",
    options.extras,
    review.checked.length
      ? `<details><summary>What I checked</summary>\n\n${review.checked.map((e) => `- ${e}`).join("\n")}\n\n</details>`
      : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}
