import type { KeyEntry } from "./keys";
import type { TidyState } from "./state";

export interface Env {
  STATE: DurableObjectNamespace<TidyState>;
  TIDY_MASTER_KEY: string;
}

export interface AppRecord {
  id: number;
  slug: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string;
  /** PKCS#8 PEM body, base64 without armor. */
  privateKey: string;
  ownerId: number;
  ownerLogin: string;
}

export interface RepoRecord {
  fullName: string;
  id?: number;
  ownerId?: number;
  defaultBranch?: string;
  installationId?: number;
}

export interface Instance {
  app: AppRecord;
  repo: RepoRecord;
  /** Model credentials, each marked with what it is for. Replaces `keys` and `planKeys` on the next save. */
  modelKeys?: KeyEntry[];
  /** The older format: model credentials keyed by the environment variable OpenCode reads. */
  keys: Record<string, { value: string; updated: string; by: string }>;
  /** The older format's keys for interactive extra planning only. */
  planKeys?: Record<string, { value: string; updated: string; by: string }>;
}

export interface Dispatch {
  kind: "issue" | "review" | "command" | "thread";
  repo: string;
  repoId: number;
  installationId: number;
  number: number;
  /** An issue comment for commands, or an inline review reply for threads. */
  commentId?: number;
  /** First comment of the review thread a reply belongs to. */
  thread?: number;
  /** Set for new commits on an open pull request. */
  followUp?: boolean;
  /** A maintainer asked for this review with the tidy:review label. */
  requested?: boolean;
  /** The pull request's head commit when a maintainer asked for this review; extras run only on it. */
  head?: string;
  /** ID of the 👀 reaction added on arrival, so the run can swap it when done. */
  reaction?: number;
}

export const stateOf = (env: Env) => env.STATE.get(env.STATE.idFromName("tidy"));
