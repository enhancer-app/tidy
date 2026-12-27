import { THREAD_REPLIES, type ThreadReplies, threadReplies } from "../../shared/replies";

export const KINDS = ["bug", "feature", "docs", "question", "spam", "security"] as const;
export const SIZES = ["small", "medium", "large"] as const;
export const ACTIONS = ["fix", "reply", "ignore", "security-notice"] as const;
export type Kind = (typeof KINDS)[number];
export type Size = (typeof SIZES)[number];
export type Action = (typeof ACTIONS)[number];

export interface Route {
  when: { kind?: Kind[]; size?: Size[] };
  action: Action;
  model?: string;
}

/**
 * Something a repository wants in its reviews beyond the text, such as a demo GIF. The reviewer picks
 * the arguments; tidy runs `command` on the pull request and its base without secrets and attaches the files.
 */
export interface Extra {
  name: string;
  when: string[];
  instructions: string;
  image: string;
  setup: string;
  /** Empty for interactive extras, which run their steps instead. */
  command: string[];
  /** "pr-tools" runs Before with the pull request's tools and the base code mounted at /base. */
  before: "base" | "pr-tools";
  interactive?: Interactive;
}

/** Lets the planning model try the repository's own tool in a live container before tidy records anything. */
export interface Interactive {
  /** Started in the background before the first step, such as the app under test. */
  start: string[];
  /** The only commands the model can run: a name, and the command its arguments are appended to. */
  steps: Record<string, string[]>;
  /** Steps run without a network unless the repository turns it on. */
  network: boolean;
}

/** One command, or several that run at the same time. */
export type Check = string | string[];

export interface Config {
  enabled: boolean;
  models: { allowed: string[] };
  triage: { model: string };
  routes: Route[];
  review: { model: string; checks: Check[]; image: string; extras: Extra[]; on_push: boolean; max_auto_reviews: number; thread_replies: ThreadReplies };
  /** `image` is for fixes with a shell; every other step only reads files and uses `light_image`. */
  agent: { opencode: string; image: string; light_image: string; timeout_minutes: number };
  limits: { outsider_attempts_per_day: number };
  protected_paths: string[];
  security_notice: string;
  /** Whether a fix from an outsider's issue always waits for `@tidy publish`, or only when CI would give it secrets. */
  outside_fixes: "approve" | "auto";
  /** Workflows a maintainer marked as not exposing secrets to tidy's branches. */
  safe_workflows: string[];
  require_ruleset: boolean;
}

const MODEL = /^[a-z0-9][a-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:/-]*(#[a-z0-9-]+)?$/;

const glob = (pattern: string) =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);

export function modelAllowed(config: Pick<Config, "models">, model: string): boolean {
  return MODEL.test(model) && config.models.allowed.some((pattern) => glob(pattern).test(model.split("#")[0]!));
}

function list<T extends string>(value: unknown, allowed: readonly T[], field: string): T[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => allowed.includes(item))) throw new Error(`${field} must be a list of ${allowed.join(", ")}`);
  return value as T[];
}

function parseRoutes(value: unknown): Route[] {
  if (!Array.isArray(value)) throw new Error("routes must be a list");
  return value.map((raw, index) => {
    const route = raw as { when?: { kind?: unknown; size?: unknown }; action?: unknown; model?: unknown };
    if (!ACTIONS.includes(route.action as Action)) throw new Error(`routes[${index}].action is invalid`);
    if (route.model !== undefined && typeof route.model !== "string") throw new Error(`routes[${index}].model must be a string`);
    return {
      when: { kind: list(route.when?.kind, KINDS, `routes[${index}].when.kind`), size: list(route.when?.size, SIZES, `routes[${index}].when.size`) },
      action: route.action as Action,
      ...(route.model ? { model: route.model } : {}),
    };
  });
}

const IMAGE = /^[a-z0-9][a-z0-9./:@_-]{0,200}$/;

function parseChecks(value: unknown): Check[] {
  const command = (c: unknown) => typeof c === "string" && c.length < 500;
  const valid = (c: unknown) => command(c) || (Array.isArray(c) && c.length > 0 && c.length <= 8 && c.every(command));
  if (!Array.isArray(value) || !value.every(valid)) throw new Error("review.checks must be a list of commands, or of lists of up to 8 commands to run at once");
  return value as Check[];
}

function parseExtras(value: unknown): Extra[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 3) throw new Error("review.extras must be a list of at most 3 entries");
  const text = (v: unknown, field: string, max: number) => {
    if (typeof v !== "string" || v.length > max) throw new Error(`review.extras ${field} must be text up to ${max} characters`);
    return v;
  };
  return value.map((raw, index) => {
    const extra = raw as Record<string, unknown>;
    const args = (v: unknown, field: string): string[] => {
      if (!Array.isArray(v) || !v.length || v.length > 50 || !v.every((a) => typeof a === "string" && a.length < 500)) {
        throw new Error(`review.extras[${index}].${field} must be a list of arguments`);
      }
      return v;
    };
    const name = text(extra.name, "name", 40);
    if (!/^[A-Za-z0-9][A-Za-z0-9 _-]*$/.test(name)) throw new Error(`review.extras[${index}].name may use letters, digits, spaces, - and _`);
    const when = extra.when === undefined ? ["**"] : extra.when;
    if (!Array.isArray(when) || !when.every((g) => typeof g === "string" && g.length < 200)) throw new Error(`review.extras[${index}].when must be a list of globs`);
    const image = extra.image === undefined ? "node:22-bookworm" : text(extra.image, "image", 200);
    if (!IMAGE.test(image)) throw new Error(`review.extras[${index}].image is not a valid image reference`);
    const before = extra.before ?? "base";
    if (before !== "base" && before !== "pr-tools") throw new Error(`review.extras[${index}].before must be base or pr-tools`);
    let interactive: Interactive | undefined;
    if (extra.interactive !== undefined) {
      const raw = (extra.interactive ?? {}) as { start?: unknown; steps?: unknown; network?: unknown };
      const steps = Object.entries(raw.steps && typeof raw.steps === "object" ? raw.steps : {});
      if (!steps.length || steps.length > 20 || !steps.every(([verb]) => /^[a-z][a-z0-9-]{0,30}$/.test(verb))) {
        throw new Error(`review.extras[${index}].interactive.steps must map up to 20 lowercase names to commands`);
      }
      interactive = {
        start: raw.start === undefined ? [] : args(raw.start, "interactive.start"),
        steps: Object.fromEntries(steps.map(([verb, command]) => [verb, args(command, `interactive.steps.${verb}`)])),
        network: raw.network === true,
      };
    }
    return {
      name,
      when: when as string[],
      instructions: text(extra.instructions ?? "", "instructions", 4000),
      image,
      setup: text(extra.setup ?? "", "setup", 4000),
      command: interactive && extra.command === undefined ? [] : args(extra.command, "command"),
      before,
      ...(interactive ? { interactive } : {}),
    };
  });
}

/** Matches repository paths against `**`, `*` and `?` globs. */
export function matchesGlob(path: string, pattern: string): boolean {
  const source = pattern
    .split(/(\*\*\/?|\*|\?)/)
    .map((part) => (part.startsWith("**") ? ".*" : part === "*" ? "[^/]*" : part === "?" ? "[^/]" : part.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${source}$`).test(path);
}

export function parseInstance(raw: unknown): Config {
  const c = raw as Config;
  const config: Config = {
    enabled: c.enabled !== false,
    models: { allowed: c.models?.allowed ?? [] },
    triage: { model: c.triage?.model },
    routes: parseRoutes(c.routes ?? []),
    review: { model: c.review?.model, checks: parseChecks(c.review?.checks ?? []), image: c.review?.image ?? "node:22-bookworm", extras: [],
      on_push: c.review?.on_push !== false, max_auto_reviews: c.review?.max_auto_reviews ?? 5,
      thread_replies: threadReplies(c.review?.thread_replies) ?? "maintainers" },
    agent: { opencode: c.agent?.opencode, image: c.agent?.image ?? "node:22-bookworm", light_image: c.agent?.light_image ?? "node:22-bookworm-slim", timeout_minutes: c.agent?.timeout_minutes ?? 30 },
    limits: { outsider_attempts_per_day: c.limits?.outsider_attempts_per_day ?? 2 },
    protected_paths: c.protected_paths ?? [],
    security_notice: c.security_notice ?? "",
    outside_fixes: c.outside_fixes === "auto" ? "auto" : "approve",
    safe_workflows: [],
    require_ruleset: c.require_ruleset === true,
  };
  for (const model of [config.triage.model, config.review.model, ...config.routes.map((r) => r.model)]) {
    if (model !== undefined && !modelAllowed(config, model)) throw new Error(`Model ${model} is not in models.allowed`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(config.agent.opencode ?? "")) throw new Error("agent.opencode must be an exact version");
  return config;
}

/**
 * Applies a repository's `.github/tidy.yml` from its default branch. Repositories may pick models and
 * routes inside the instance allowlist, add protected paths and lower limits, but cannot raise limits or change agent setup.
 */
export function mergeRepo(instance: Config, raw: unknown, warn: (message: string) => void = () => {}): Config {
  if (raw === null || raw === undefined) return instance;
  if (typeof raw !== "object") throw new Error(".github/tidy.yml must be a mapping");
  const repo = raw as Partial<{ enabled: unknown; triage: { model?: unknown }; routes: unknown; review: Record<string, unknown>; protected_paths: unknown; security_notice: unknown; safe_workflows: unknown; outside_fixes: unknown; limits: { outsider_attempts_per_day?: unknown } }>;
  const model = (value: unknown, fallback: string, field: string) => {
    if (value === undefined) return fallback;
    if (typeof value === "string" && modelAllowed(instance, value)) return value;
    warn(`${field} ${String(value)} is not allowed by this tidy instance; using ${fallback}`);
    return fallback;
  };
  const replies = (value: unknown) => {
    if (value === undefined) return instance.review.thread_replies;
    const mode = threadReplies(value);
    if (!mode) warn(`review.thread_replies must be one of ${THREAD_REPLIES.join(", ")}; using ${instance.review.thread_replies}`);
    return mode ?? instance.review.thread_replies;
  };
  if (repo.outside_fixes !== undefined && repo.outside_fixes !== "approve" && repo.outside_fixes !== "auto") {
    warn("outside_fixes must be approve or auto; using approve");
  }
  const routes = repo.routes === undefined ? instance.routes : parseRoutes(repo.routes);
  const checks = repo.review?.checks === undefined ? instance.review.checks : parseChecks(repo.review.checks);
  const image = repo.review?.image;
  if (image !== undefined && !(typeof image === "string" && /^[a-z0-9][a-z0-9./:@_-]{0,200}$/.test(image))) {
    throw new Error("review.image is not a valid image reference");
  }
  return {
    ...instance,
    enabled: repo.enabled === undefined ? instance.enabled : repo.enabled !== false,
    triage: { model: model(repo.triage?.model, instance.triage.model, "triage.model") },
    routes: routes.map((route) => (route.model ? { ...route, model: model(route.model, instance.triage.model, "routes.model") } : route)),
    review: {
      model: model(repo.review?.model, instance.review.model, "review.model"),
      checks,
      image: (image as string | undefined) ?? instance.review.image,
      extras: parseExtras(repo.review?.extras),
      on_push: repo.review?.on_push === undefined ? instance.review.on_push : repo.review.on_push !== false,
      // Like the outsider limit, a repository can only lower this.
      max_auto_reviews:
        typeof repo.review?.max_auto_reviews === "number" && repo.review.max_auto_reviews >= 0
          ? Math.min(repo.review.max_auto_reviews, instance.review.max_auto_reviews)
          : instance.review.max_auto_reviews,
      thread_replies: replies(repo.review?.thread_replies),
    },
    protected_paths: [
      ...instance.protected_paths,
      ...(Array.isArray(repo.protected_paths) ? repo.protected_paths.filter((p): p is string => typeof p === "string") : []),
    ],
    security_notice: typeof repo.security_notice === "string" ? repo.security_notice : instance.security_notice,
    outside_fixes: repo.outside_fixes === undefined ? instance.outside_fixes : repo.outside_fixes === "auto" ? "auto" : "approve",
    safe_workflows: Array.isArray(repo.safe_workflows) ? repo.safe_workflows.filter((p): p is string => typeof p === "string") : [],
    limits: {
      outsider_attempts_per_day:
        typeof repo.limits?.outsider_attempts_per_day === "number" && repo.limits.outsider_attempts_per_day >= 0
          ? Math.min(repo.limits.outsider_attempts_per_day, instance.limits.outsider_attempts_per_day)
          : instance.limits.outsider_attempts_per_day,
    },
  };
}

export interface Triage {
  kind: Kind;
  size: Size;
}

export function parseTriage(raw: unknown): Triage {
  const value = raw as Partial<Triage>;
  if (!value || !KINDS.includes(value.kind as Kind) || !SIZES.includes(value.size as Size)) throw new Error("Invalid triage result");
  return { kind: value.kind as Kind, size: value.size as Size };
}

/** First matching route wins; no match means tidy does nothing. */
export function route(config: Config, triage: Triage, forceFix: boolean): { action: Action; model: string } {
  const match = config.routes.find(
    (r) => (!r.when.kind || r.when.kind.includes(triage.kind)) && (!r.when.size || r.when.size.includes(triage.size)),
  );
  if (!match) return { action: "ignore", model: "" };
  // `@tidy fix` from a maintainer turns a reply into a fix, but never touches spam or security reports.
  if (forceFix && match.action === "reply") {
    const fix = config.routes.find((r) => r.action === "fix" && (!r.when.size || r.when.size.includes(triage.size)));
    return { action: "fix", model: fix?.model ?? config.triage.model };
  }
  return { action: match.action, model: match.model ?? config.triage.model };
}
