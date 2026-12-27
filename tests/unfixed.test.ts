import { expect, test } from "bun:test";
import { sanitize } from "../scripts/lib/sanitize";
import { unfixedComment } from "../scripts/lib/unfixed";

const outside = { implementation: "outside", reason: "The account lives in the auth backend." };

test("an issue this repository cannot solve gets no comment, unless a maintainer asked for a fix", () => {
  expect(unfixedComment(outside, false)).toBeNull();
  expect(unfixedComment(outside, true)).toContain(outside.reason);
});

test("any other issue without a fix gets the reason, also when the model gave none", () => {
  expect(unfixedComment({ implementation: "none", reason: "Already fixed in 5.6.0." }, false)).toContain("Already fixed in 5.6.0.");
  expect(unfixedComment({}, false)).toContain("could not prepare a fix");
});

test("the comment survives both sanitize passes, in the agent and in publish", () => {
  const body = unfixedComment({ implementation: "none", reason: "Not reproducible." }, false)!;
  expect(sanitize(sanitize(body))).toBe(body);
});
