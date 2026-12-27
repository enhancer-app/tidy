import { matchesGlob } from "./config";

/** Marks a patch tidy showed on an issue and a maintainer can publish with `@tidy publish`. */
export const PENDING = /<!-- tidy:pending run=(\d+) sha=([0-9a-f]{64}) -->/;

// Events that tidy's own pull request, review or new branch causes, and that can run the branch's code.
const TIDY_EVENTS = new Set(["pull_request", "pull_request_target", "pull_request_review", "pull_request_review_comment", "workflow_run", "create"]);
// The shape of the branches tidy pushes; a push filter that matches it would run on them.
const TIDY_BRANCH = "tidy/issue-1-1-1";

type Mapping = Record<string, unknown>;
const mapping = (value: unknown): Mapping => (value && typeof value === "object" && !Array.isArray(value) ? (value as Mapping) : {});

function triggers(on: unknown): string[] {
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) return on.filter((e): e is string => typeof e === "string");
  return Object.keys(mapping(on));
}

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : typeof value === "string" ? [value] : []);

/** Whether a branch filter covers tidy's branches; `unsure` is the answer for GitHub's `?`, `+` and `[]`. */
const covers = (pattern: string, unsure: boolean) => (/[?+[\]\\]/.test(pattern) ? unsure : matchesGlob(TIDY_BRANCH, pattern));

/** Whether `on.push` would run for a branch tidy pushes; GitHub applies the patterns in order, `!` excluding. */
export function pushReachesTidy(push: unknown): boolean {
  if (!push || typeof push !== "object") return true;
  const filter = push as Mapping;
  if ("branches-ignore" in filter) return !strings(filter["branches-ignore"]).some((p) => covers(p, false));
  if (!("branches" in filter)) return !("tags" in filter || "tags-ignore" in filter);
  let included = false;
  for (const pattern of strings(filter.branches)) {
    if (pattern.startsWith("!")) {
      if (covers(pattern.slice(1), false)) included = false;
    } else if (covers(pattern, true)) included = true;
  }
  return included;
}

/** A GITHUB_TOKEN with write scopes can push, publish or label, so it counts like a secret. */
function grantsWrite(permissions: unknown): boolean {
  if (typeof permissions === "string") return permissions.trim().toLowerCase() !== "read-all";
  return Object.values(mapping(permissions)).some((scope) => String(scope).trim().toLowerCase() === "write");
}

/** Reads the parsed file, so quotes, flow mappings and folded text make no difference. */
function usesSecrets(doc: Mapping): boolean {
  const jobs = Object.values(mapping(doc.jobs)).map(mapping);
  if ([doc, ...jobs].some((part) => grantsWrite(part.permissions))) return true;
  // `secrets: inherit` passes all of them; a mapping names them in expressions, checked below.
  if (jobs.some((job) => typeof job.secrets === "string")) return true;
  const text = JSON.stringify(doc).replace(/\bsecrets\s*\.\s*GITHUB_TOKEN\b/gi, "");
  return /\bsecrets\s*(?:[.[)]|\}\})/i.test(text);
}

/**
 * Workflows that could hand repository secrets to code on a tidy branch: they run for pull requests, or
 * for pushes to tidy's branches, and use a secret other than GITHUB_TOKEN, a write token or cloud OIDC.
 * Files that cannot be parsed count as risky.
 */
export function secretWorkflows(files: { path: string; text: string }[]): string[] {
  return files
    .filter(({ text }) => {
      try {
        const doc = Bun.YAML.parse(text) as Mapping | null;
        if (!doc || typeof doc !== "object" || Array.isArray(doc)) return true;
        // YAML 1.1 parsers read the `on` key as `true`.
        const on = doc.on ?? doc[String(true)];
        const events = triggers(on).map((event) => event.toLowerCase());
        const runs = events.some((event) => TIDY_EVENTS.has(event)) || (events.includes("push") && pushReachesTidy(mapping(on).push));
        return runs && usesSecrets(doc);
      } catch {
        return true;
      }
    })
    .map(({ path }) => path);
}
