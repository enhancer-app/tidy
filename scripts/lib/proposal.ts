import { createHash } from "node:crypto";
import { sanitize, sanitizeLine } from "./sanitize";

// With the text around it this stays below GitHub's 65,536 characters for a comment.
export const MAX_SHOWN_PATCH = 50_000;

export interface Proposal {
  title: string;
  body: string;
  patch: Buffer;
  /** Workflows that would run the change with secrets. */
  workflows: string[];
  run: string;
  runUrl: string;
}

/**
 * The comment that shows a patch for approval. Its marker lets `@tidy publish` push exactly this patch, so
 * it is left out when the comment cannot show all of it: nobody could approve what they did not see.
 */
export function proposal({ title, body, patch, workflows, run, runUrl }: Proposal): string {
  const text = patch.toString("utf8");
  const complete = text.length <= MAX_SHOWN_PATCH;
  const secrets = workflows.length ? `, and ${workflows.map((path) => `\`${path}\``).join(", ")} would run this change with repository secrets` : "";
  const reason = `This thread includes text from people without write access${secrets}, so tidy has not pushed it.`;
  const head = [`tidy prepared a fix: **${sanitizeLine(title, 200)}**`, sanitize(body, 8_000)];
  if (!complete) {
    return [
      ...head,
      `${reason} The patch is too long to show here (${patch.length} bytes), so \`@tidy publish\` cannot open it. For 7 days a maintainer can download it as \`result-issue\` from [the run](${runUrl}), read it and apply it by hand.`,
    ].join("\n\n");
  }
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return [
    ...head,
    `${reason} A maintainer can read the patch below and comment \`@tidy publish\` within 7 days to open the pull request.`,
    `<details><summary>Patch</summary>\n\n${fence}diff\n${text}\n${fence}\n\n</details>`,
    `<!-- tidy:pending run=${run} sha=${createHash("sha256").update(patch).digest("hex")} -->`,
  ].join("\n\n");
}
