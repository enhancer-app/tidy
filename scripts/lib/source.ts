import { mkdirSync } from "node:fs";
import { git, type GitContext } from "./patch";

// The ref of a new pull request can lag a few seconds behind its webhook, and fetches fail now and then.
const FETCH_ATTEMPTS = 4;

function fetchRefs(repo: string, refs: string[], token: string, ctx: GitContext): void {
  const auth = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  for (let attempt = 1; ; attempt++) {
    try {
      git(ctx, ["-c", `http.extraheader=${auth}`, "fetch", "--quiet", "--depth=1", "--no-tags", `https://github.com/${repo}.git`, ...refs]);
      return;
    } catch (error) {
      if (attempt === FETCH_ATTEMPTS) throw error;
      Bun.sleepSync(attempt * 2000);
    }
  }
}

/** Checks out one commit into `workTree` with its git directory kept elsewhere, out of the agent's reach. */
export function fetchSource(repo: string, ref: string, token: string, ctx: GitContext): string {
  mkdirSync(ctx.workTree, { recursive: true });
  git(ctx, ["init", "--quiet"]);
  fetchRefs(repo, [ref], token, ctx);
  const sha = git(ctx, ["rev-parse", "FETCH_HEAD"]).toString().trim();
  git(ctx, ["-c", "advice.detachedHead=false", "checkout", "--quiet", "--force", sha]);
  return sha;
}

/** The commits around a merge of the base branch into a pull request. */
export interface MergedBase {
  /** The commit tidy reviewed last. */
  previous: string;
  head: string;
  /** Where `previous` branched off the base branch, and where `head` does since the merge. */
  oldBase: string;
  newBase: string;
}

/**
 * The diff from `previous` to `head` without what the base branch brought in: git repeats the merge on its own,
 * and whatever `head` has on top, resolved conflicts included, is the author's.
 */
export function ownChanges(ctx: GitContext, { previous, head, oldBase, newBase }: MergedBase): string {
  // Exit code 1 means conflicts; the tree then holds conflict markers, and the diff shows how they were resolved.
  const merge = git(ctx, ["merge-tree", "--write-tree", `--merge-base=${oldBase}`, previous, newBase], undefined, [0, 1]);
  const tree = merge.toString().split("\n")[0]!.trim();
  return git(ctx, ["diff", "--no-ext-diff", "--no-textconv", tree, head]).toString();
}

/** `ownChanges` for a checkout made by `fetchSource`, which holds only `head`. */
export function fetchOwnChanges(repo: string, token: string, ctx: GitContext, commits: MergedBase): string {
  fetchRefs(repo, [commits.previous, commits.oldBase, commits.newBase], token, ctx);
  return ownChanges(ctx, commits);
}
