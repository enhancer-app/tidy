export const UNTRUSTED_LABEL = "tidy: untrusted";

export interface ExtrasRequest {
  author: string;
  bot: string;
  /** The author has write access. */
  maintainer: boolean;
  labels: string[];
  /** A maintainer asked with `@tidy review` or the tidy:review label. */
  asked: boolean;
  /** The head commit when the maintainer asked, and the one checked out now. */
  askedSha?: string;
  headSha: string;
}

/** Why review extras, which run the code as root with a network, must not run; null when they may. */
export function extrasRefusal(request: ExtrasRequest): string | null {
  const { author, bot, maintainer, labels, asked, askedSha, headSha } = request;
  // tidy's own pull request is only as trusted as its issue, and tidy labels it accordingly.
  const trusted = author === bot ? labels.includes("tidy") && !labels.includes(UNTRUSTED_LABEL) : maintainer;
  if (trusted) return null;
  if (!asked) return "review extras are skipped for code from people without write access";
  // The author could push something else after the maintainer looked.
  if (askedSha !== headSha) return "review extras are skipped: the pull request changed after a maintainer asked for this review";
  return null;
}
