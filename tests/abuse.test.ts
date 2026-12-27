import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dropEscapingLinks, dropSpecialFiles, hideInstructions } from "../scripts/lib/links";
import { extrasRefusal } from "../scripts/lib/trust";
import { secretWorkflows } from "../scripts/lib/workflows";
import { keyName } from "../worker/admin";

let root: string;
afterEach(() => root && rmSync(root, { recursive: true, force: true }));

describe("symlinks in pull request code", () => {
  test.skipIf(process.platform === "win32")("links out of the repository are removed, links inside it stay", () => {
    root = mkdtempSync(join(tmpdir(), "tidy-links-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.ts"), "x");
    symlinkSync("/proc/self/environ", join(root, "env"));
    symlinkSync("../../etc/passwd", join(root, "src", "up"));
    symlinkSync("a.ts", join(root, "src", "alias"));
    expect(dropEscapingLinks(root).sort()).toEqual(["env", join("src", "up")].sort());
    expect(existsSync(join(root, "src", "alias"))).toBe(true);
  });

  test.skipIf(process.platform === "win32")("a link that leaves the repository through another link is removed too", () => {
    root = mkdtempSync(join(tmpdir(), "tidy-links-"));
    mkdirSync(join(root, "a", "b"), { recursive: true });
    symlinkSync("../..", join(root, "a", "b", "up"));
    // Reads as a/b/proc/self/environ, but opens /proc/self/environ when the repository is at /work.
    symlinkSync("a/b/up/../proc/self/environ", join(root, "AGENTS.md"));
    symlinkSync("a/b/up/a", join(root, "inside"));
    symlinkSync("loop", join(root, "loop"));
    expect(dropEscapingLinks(root).sort()).toEqual(["AGENTS.md", "loop"]);
    expect(existsSync(join(root, "inside", "b"))).toBe(true);
  });

  test.skipIf(process.platform === "win32")("an extra's output keeps only real files, since the upload follows links", () => {
    root = mkdtempSync(join(tmpdir(), "tidy-out-"));
    mkdirSync(join(root, "frames"));
    writeFileSync(join(root, "frames", "1.png"), "x");
    symlinkSync("/proc/self/environ", join(root, "demo.gif"));
    symlinkSync("/etc", join(root, "frames", "etc"));
    expect(dropSpecialFiles(root).sort()).toEqual(["demo.gif", join("frames", "etc")]);
    expect(existsSync(join(root, "frames", "1.png"))).toBe(true);
  });
});

test("no AGENTS.md of a pull request keeps the name OpenCode loads as instructions", () => {
  root = mkdtempSync(join(tmpdir(), "tidy-agents-"));
  mkdirSync(join(root, "src"));
  for (const path of ["AGENTS.md", "AGENTS.md.txt", join("src", "AGENTS.md")]) writeFileSync(join(root, path), path);
  hideInstructions(root);
  expect(readdirSync(root).sort()).toEqual(["AGENTS.md.txt", "AGENTS.md.txt_", "src"]);
  expect(readdirSync(join(root, "src"))).toEqual(["AGENTS.md.txt"]);
});

describe("who gets review extras, which run the code as root with a network", () => {
  const pr = { author: "bob", bot: "tidy[bot]", maintainer: false, labels: [], asked: false, headSha: "b" };

  test("outsiders only when a maintainer asked, and only for the commit the maintainer saw", () => {
    expect(extrasRefusal(pr)).toContain("without write access");
    expect(extrasRefusal({ ...pr, asked: true, askedSha: "b" })).toBeNull();
    expect(extrasRefusal({ ...pr, asked: true, askedSha: "a" })).toContain("changed after");
    expect(extrasRefusal({ ...pr, asked: true })).toContain("changed after");
    expect(extrasRefusal({ ...pr, maintainer: true })).toBeNull();
  });

  test("tidy's own pull request is as trusted as the issue it came from", () => {
    const own = { ...pr, author: pr.bot, maintainer: true };
    expect(extrasRefusal({ ...own, labels: ["tidy"] })).toBeNull();
    expect(extrasRefusal({ ...own, labels: ["tidy", "tidy: untrusted"] })).not.toBeNull();
    // Labelling can fail, so a missing label is no proof of trust.
    expect(extrasRefusal(own)).not.toBeNull();
  });
});

test("jobs that get credentials never take Bun from the cache other jobs can write", () => {
  for (const name of ["gate", "agent", "plan", "checks", "publish"]) {
    const doc = Bun.YAML.parse(readFileSync(join(import.meta.dir, "..", ".github", "workflows", `${name}.yml`), "utf8")) as { jobs: Record<string, { steps: { uses?: string; with?: Record<string, unknown> }[] }> };
    const setup = Object.values(doc.jobs).flatMap((job) => job.steps).filter((step) => step.uses?.startsWith("oven-sh/setup-bun@"));
    expect(setup.length).toBeGreaterThan(0);
    expect(setup.every((step) => step.with?.["no-cache"] === true)).toBe(true);
  }
});

describe("workflows that give GITHUB_TOKEN write access", () => {
  test("count like a secret, so outside fixes wait for approval", () => {
    const text = "on: [pull_request]\npermissions:\n  contents: write\njobs:\n  t:\n    steps:\n      - run: bun test\n";
    expect(secretWorkflows([{ path: "w.yml", text }])).toEqual(["w.yml"]);
    expect(secretWorkflows([{ path: "w.yml", text: text.replace("write", "read") }])).toEqual([]);
  });
});

describe("model key names in /admin", () => {
  test("names that would change how the agent runs are refused", () => {
    for (const name of ["PATH", "NODE_OPTIONS", "LD_PRELOAD", "OPENCODE_CONFIG_CONTENT", "NPM_CONFIG_REGISTRY", "BUN_INSTALL"]) {
      expect(keyName("other", name)).toBeNull();
    }
    expect(keyName("other", "OPENCODE_API_KEY")).toBe("OPENCODE_API_KEY");
    expect(keyName("other", "DEEPSEEK_API_KEY")).toBe("DEEPSEEK_API_KEY");
  });
});
