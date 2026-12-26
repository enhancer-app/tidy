import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, type GitContext } from "../scripts/lib/patch";
import { ownChanges } from "../scripts/lib/source";

// Each test runs about 20 git commands, which are slow on Windows.
setDefaultTimeout(30_000);

let root: string;
let ctx: GitContext;
const write = (file: string, text: string) => writeFileSync(join(root, file), text);
const run = (...args: string[]) => git(ctx, ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args]).toString().trim();
const commit = (message: string) => {
  run("add", "-A", "--", ".", ":!.git");
  run("commit", "--quiet", "-m", message);
  return run("rev-parse", "HEAD");
};
const lines = (n: number, change: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";

/** A pull request that changed line 2 of a.txt while main changed line 18 and added a file. */
let oldBase: string, previous: string, newBase: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tidy-source-"));
  ctx = { gitDir: join(root, ".git"), workTree: root };
  run("init", "--quiet", "--initial-branch=main");
  write("a.txt", lines(20));
  oldBase = commit("base");
  run("checkout", "--quiet", "-b", "pr");
  write("a.txt", lines(20, { 2: "from the pull request" }));
  previous = commit("reviewed");
  run("checkout", "--quiet", "main");
  write("a.txt", lines(20, { 18: "from main" }));
  write("other.txt", "someone else's work\n");
  newBase = commit("main moved on");
  run("checkout", "--quiet", "pr");
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

test("a push that only merges the base branch has no changes of its own", () => {
  run("merge", "--quiet", "--no-edit", "main");
  expect(ownChanges(ctx, { previous, head: run("rev-parse", "HEAD"), oldBase, newBase })).toBe("");
});

test("commits next to the merge are kept, without what the merge brought in", () => {
  run("merge", "--quiet", "--no-edit", "main");
  write("a.txt", lines(20, { 2: "from the pull request", 10: "new after the merge", 18: "from main" }));
  const diff = ownChanges(ctx, { previous, head: commit("more"), oldBase, newBase });
  expect(diff).toContain("+new after the merge");
  expect(diff).not.toContain("+from main");
  expect(diff).not.toContain("other.txt");
});

test("a conflict the author resolved is part of their changes", () => {
  run("checkout", "--quiet", "main");
  write("a.txt", lines(20, { 2: "main wants this line too", 18: "from main" }));
  newBase = commit("conflicting change");
  run("checkout", "--quiet", "pr");
  expect(() => run("merge", "--quiet", "--no-edit", "main")).toThrow();
  write("a.txt", lines(20, { 2: "resolved by hand", 18: "from main" }));
  const diff = ownChanges(ctx, { previous, head: commit("merge"), oldBase, newBase });
  expect(diff).toContain("+resolved by hand");
  expect(diff).not.toContain("+from main");
});
