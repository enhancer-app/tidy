import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { matchesIntegrity, opencodePackage } from "../scripts/lib/install";

test("the binary fits the runner's CPU, since the normal build crashes without AVX2", () => {
  expect(opencodePackage("x64", "flags\t\t: fpu sse4_2 avx avx2 bmi2\n")).toBe("@opencode/cli-linux-x64");
  expect(opencodePackage("x64", "flags\t\t: fpu sse4_2 avx\n")).toBe("@opencode/cli-linux-x64-baseline");
  expect(opencodePackage("arm64", "Features\t: fp asimd\n")).toBe("@opencode/cli-linux-arm64");
});

test("a download is used only when it matches npm's sha512", () => {
  const data = new TextEncoder().encode("binary");
  const hash = (algorithm: string) => `${algorithm}-${createHash(algorithm).update(data).digest("base64")}`;
  expect(matchesIntegrity(data, hash("sha512"))).toBe(true);
  expect(matchesIntegrity(new TextEncoder().encode("other"), hash("sha512"))).toBe(false);
  expect(matchesIntegrity(data, hash("sha1"))).toBe(false);
  expect(matchesIntegrity(data, "")).toBe(false);
});
