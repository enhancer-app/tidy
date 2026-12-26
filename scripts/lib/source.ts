import { mkdirSync } from "node:fs";
import { git, type GitContext } from "./patch";

// The ref of a new pull request can lag a few seconds behind its webhook, and fetches fail now and then.
const FETCH_ATTEMPTS = 4;

/** Checks out one commit into `workTree` with its git directory kept elsewhere, out of the agent's reach. */
export function fetchSource(repo: string, ref: string, token: string, ctx: GitContext): string {
  mkdirSync(ctx.workTree, { recursive: true });
  git(ctx, ["init", "--quiet"]);
  const auth = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  for (let attempt = 1; ; attempt++) {
    try {
      git(ctx, ["-c", `http.extraheader=${auth}`, "fetch", "--quiet", "--depth=1", "--no-tags", `https://github.com/${repo}.git`, ref]);
      break;
    } catch (error) {
      if (attempt === FETCH_ATTEMPTS) throw error;
      Bun.sleepSync(attempt * 2000);
    }
  }
  const sha = git(ctx, ["rev-parse", "FETCH_HEAD"]).toString().trim();
  git(ctx, ["-c", "advice.detachedHead=false", "checkout", "--quiet", "--force", sha]);
  return sha;
}
