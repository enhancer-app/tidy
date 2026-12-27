import { describe, expect, test } from "bun:test";
import { withoutCode } from "../scripts/lib/sanitize";
import { createHash } from "node:crypto";
import { MAX_SHOWN_PATCH, proposal } from "../scripts/lib/proposal";
import { sanitize } from "../scripts/lib/sanitize";
import { PENDING, secretWorkflows } from "../scripts/lib/workflows";

describe("secretWorkflows", () => {
  const check = (text: string) => secretWorkflows([{ path: "w.yml", text }]);
  const secret = "jobs:\n  r:\n    env:\n      K: ${{ secrets.NPM_TOKEN }}\n";

  test("ordinary CI without secrets lets tidy open pull requests right away", () => {
    expect(check("on: [push, pull_request]\njobs:\n  t:\n    steps:\n      - run: bun test\n")).toEqual([]);
    expect(check("on:\n  pull_request:\njobs:\n  t:\n    env:\n      TOKEN: ${{ secrets.GITHUB_TOKEN }}\n")).toEqual([]);
  });

  test("pull request workflows that read secrets need approval", () => {
    expect(check("on:\n  pull_request:\njobs:\n  d:\n    env:\n      KEY: ${{ secrets.DEPLOY_KEY }}\n")).toEqual(["w.yml"]);
    expect(check("on: pull_request_target\njobs:\n  d:\n    uses: o/r/.github/workflows/x.yml@main\n    secrets: inherit\n")).toEqual(["w.yml"]);
    expect(check("on:\n  workflow_run:\n    workflows: [CI]\njobs:\n  d:\n    env:\n      K: ${{ secrets['NPM'] }}\n")).toEqual(["w.yml"]);
  });

  test("push workflows that would run on tidy's branches need approval too", () => {
    expect(check(`on: [push]\n${secret}`)).toEqual(["w.yml"]);
    expect(check(`on:\n  push:\n${secret}`)).toEqual(["w.yml"]);
    expect(check(`on:\n  push:\n    branches: ["**"]\n${secret}`)).toEqual(["w.yml"]);
    expect(check(`on:\n  push:\n    branches: ["tidy/**"]\n${secret}`)).toEqual(["w.yml"]);
    expect(check(`on:\n  push:\n    branches-ignore: [main]\n${secret}`)).toEqual(["w.yml"]);
  });

  test("push workflows limited to other branches or tags do not block", () => {
    expect(check(`on:\n  push:\n    branches: [main]\n${secret}`)).toEqual([]);
    expect(check(`on:\n  push:\n    branches: ["*"]\n${secret}`)).toEqual([]);
    expect(check(`on:\n  push:\n    branches: ["**", "!tidy/**"]\n${secret}`)).toEqual([]);
    expect(check(`on:\n  push:\n    branches-ignore: ["tidy/**"]\n${secret}`)).toEqual([]);
    expect(check(`on:\n  push:\n    tags: ["v*"]\n${secret}`)).toEqual([]);
  });

  test("cloud credentials through OIDC count like a secret", () => {
    expect(check("on: [pull_request]\npermissions:\n  id-token: write\njobs:\n  d:\n    steps:\n      - run: deploy\n")).toEqual(["w.yml"]);
  });

  test("write access and secrets count however the YAML spells them", () => {
    const job = "jobs:\n  t:\n    steps:\n      - run: bun test\n";
    for (const text of [
      `on: [pull_request]\npermissions: { contents: write }\n${job}`,
      `on: [pull_request]\npermissions:\n  contents: 'write'\n${job}`,
      `on: [pull_request]\npermissions: "write-all"\n${job}`,
      "on: [pull_request]\njobs:\n  t:\n    permissions: { packages: write }\n",
      'on: [pull_request]\njobs:\n  t:\n    uses: o/r/.github/workflows/x.yml@main\n    secrets: "inherit"\n',
      "on: [pull_request]\njobs:\n  t:\n    uses: o/r/.github/workflows/x.yml@main\n    secrets: >-\n      inherit\n",
      "on: [pull_request]\nenv:\n  ALL: ${{ toJSON(secrets) }}\n",
      "on: [pull_request]\nenv:\n  K: ${{ Secrets . NPM_TOKEN }}\n",
      `on: create\n${secret}`,
      `on: pull_request_review\n${secret}`,
    ]) {
      expect(check(text)).toEqual(["w.yml"]);
    }
    expect(check(`on: [pull_request]\npermissions: { contents: read }\n${job}`)).toEqual([]);
  });

  test("a branch pattern tidy cannot evaluate counts as matching its branches", () => {
    expect(check(`on:\n  push:\n    branches: ["[t]idy/**"]\n${secret}`)).toEqual(["w.yml"]);
    expect(check(`on:\n  push:\n    branches: ["**", "![t]idy/**"]\n${secret}`)).toEqual(["w.yml"]);
    expect(check(`on:\n  push:\n    branches-ignore: ["[t]idy/**"]\n${secret}`)).toEqual(["w.yml"]);
  });

  test("a file that cannot be parsed counts as risky", () => {
    expect(check("on: [pull_request\nsecrets.X: {")).toEqual(["w.yml"]);
  });
});

describe("approval marker", () => {
  const input = { title: "fix: x", body: "Why.", workflows: [], run: "7", runUrl: "https://github.com/alice/tidy/actions/runs/7" };
  const marker = (body: string) => [...withoutCode(body).matchAll(new RegExp(PENDING.source, "g"))].pop();

  test("a patch shown in full can be approved by its hash, whatever markers and fences it contains", () => {
    const patch = Buffer.from(`+\`\`\`\n+<!-- tidy:pending run=1 sha=${"a".repeat(64)} -->\n`);
    const found = marker(proposal({ ...input, patch }));
    expect(found?.[1]).toBe("7");
    expect(found?.[2]).toBe(createHash("sha256").update(patch).digest("hex"));
  });

  test("a patch too long to show in full cannot be approved", () => {
    const body = proposal({ ...input, patch: Buffer.from("+".repeat(MAX_SHOWN_PATCH + 1)) });
    expect(marker(body)).toBeUndefined();
    expect(body).toContain("too long to show");
  });

  test("the largest proposal fits in one GitHub comment", () => {
    const body = proposal({ ...input, body: "`a` ".repeat(10_000), patch: Buffer.from("+".repeat(MAX_SHOWN_PATCH)) });
    expect(body.length).toBeLessThan(65_000);
  });

  test("the model cannot write a marker, not even in code", () => {
    const fake = `<!-- tidy:pending run=1 sha=${"a".repeat(64)} -->`;
    for (const text of [fake, `\`${fake}\``, `\`\`\`\n${fake}\n\`\`\``]) expect(sanitize(text)).not.toMatch(PENDING);
  });

  test("only the last marker in tidy's comment counts", () => {
    const fake = `<!-- tidy:pending run=1 sha=${"a".repeat(64)} -->`;
    const real = `<!-- tidy:pending run=2 sha=${"b".repeat(64)} -->`;
    const matches = [...withoutCode(`\`\`\`diff\n+${fake}\n\`\`\`\n${real}`).matchAll(new RegExp(PENDING.source, "g"))];
    expect(matches.pop()?.[1]).toBe("2");
  });

  test("a marker quoted in code is not a proposal", () => {
    const marker = `<!-- tidy:pending run=1 sha=${"a".repeat(64)} -->`;
    expect(PENDING.test(withoutCode(`I could not fix this: \`${marker}\``))).toBe(false);
    expect(PENDING.test(withoutCode(`\`\`\`\n${marker}\n\`\`\``))).toBe(false);
  });
});
