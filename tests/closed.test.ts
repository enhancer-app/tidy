import { afterEach, beforeEach, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { b64url, utf8 } from "../shared/encoding";
import type { Env, Instance } from "../worker/env";
import { pkcs1ToPkcs8 } from "../worker/github";
import { saveInstance } from "../worker/instance";
import { handleWebhook } from "../worker/webhook";

const realFetch = globalThis.fetch;
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" }).toString();
let env: Env;
let dispatched: Record<string, unknown>[];
let kv: Map<string, string>;

beforeEach(async () => {
  kv = new Map<string, string>();
  const state = {
    get: async (k: string) => kv.get(k) ?? null,
    put: async (k: string, v: string) => void kv.set(k, v),
    delete: async (k: string) => void kv.delete(k),
    admit: async () => ({ ok: true }),
  };
  env = { STATE: { idFromName: () => "id", get: () => state }, TIDY_MASTER_KEY: b64url(crypto.getRandomValues(new Uint8Array(32))) } as unknown as Env;
  const instance = {
    app: { id: 1, slug: "alice-tidy", webhookSecret: "s3cret", privateKey: pkcs1ToPkcs8(pem), ownerLogin: "alice" },
    repo: { fullName: "alice/tidy", id: 2, ownerId: 3, defaultBranch: "main", installationId: 4 },
    keys: {},
  };
  await saveInstance(env, instance as unknown as Instance);
  dispatched = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/dispatches")) {
      dispatched.push(JSON.parse(String(init?.body)).client_payload);
      return new Response(null, { status: 204 });
    }
    if (/\/repos\/alice\/app\/pulls\/\d+$/.test(url)) return Response.json({ head: { sha: "c0ffee" } });
    if (url.includes("/contents/tidy.yml")) return new Response("enabled: true");
    return Response.json({ id: 1, token: "t", expires_at: new Date(Date.now() + 3_600_000).toISOString(), private: false, permission: "write" });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const user = { login: "bob", type: "User" };
const send = (action: string, number: number, extra: object = {}) =>
  deliver("pull_request", { action, pull_request: { number, draft: false, user, head: { sha: "f00d" } }, ...extra });

async function deliver(event: string, payload: object): Promise<string> {
  const body = JSON.stringify({
    installation: { id: 9 },
    repository: { id: 5, full_name: "alice/app", private: false, owner: { login: "alice" } },
    sender: user,
    ...payload,
  });
  const key = await crypto.subtle.importKey("raw", utf8("s3cret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = Buffer.from(await crypto.subtle.sign("HMAC", key, utf8(body))).toString("hex");
  const headers = { "x-github-event": event, "x-hub-signature-256": `sha256=${signature}` };
  return (await handleWebhook(new Request("https://tidy.test/webhook", { method: "POST", headers, body }), env, "https://tidy.test")).text();
}

test("closing a pull request stops its review once, in the concurrency group the review runs in", async () => {
  expect(await send("opened", 7)).toBe("dispatched");
  expect(await send("closed", 7)).toBe("review stopped");
  const [review, stop] = dispatched as [Record<string, unknown>, Record<string, unknown>];
  // tidy.yml builds the group from these, so a difference would leave the review running.
  const group = (p: Record<string, unknown>) => [p.repo, p.number, p.kind, p.thread];
  expect(group(stop)).toEqual(group(review));
  expect(review.closed).toBeUndefined();
  expect(stop.closed).toBe(true);

  expect(await send("closed", 7)).toBe("ignored");
  expect(dispatched).toHaveLength(2);
});

test("a review a maintainer asks for is tied to the commit it was asked for", async () => {
  const stored = () => JSON.parse([...kv].filter(([k]) => k.startsWith("dispatch:")).at(-1)![1]) as { head?: string };
  await send("labeled", 7, { label: { name: "tidy:review" } });
  expect(stored().head).toBe("f00d");
  const comment = { id: 3, body: "@tidy review", user, author_association: "COLLABORATOR" };
  expect(await deliver("issue_comment", { action: "created", issue: { number: 7, state: "open", pull_request: {} }, comment })).toBe("dispatched");
  expect(stored().head).toBe("c0ffee");
  await send("opened", 7);
  expect(stored().head).toBeUndefined();
});

test("closing a pull request tidy did not review starts nothing", async () => {
  await send("opened", 7);
  expect(await send("closed", 8)).toBe("ignored");
  expect(dispatched).toHaveLength(1);
});
