/** What tidy says when it prepared no fix; null when nobody asked and nothing in this repository could help. */
export function unfixedComment(value: Record<string, unknown>, asked: boolean): string | null {
  if (value.implementation === "outside" && !asked) return null;
  const reason = typeof value.reason === "string" && value.reason.trim() ? value.reason.trim() : "tidy could not prepare a fix for this issue.";
  // Markdown only: sanitize escapes every HTML tag.
  return `${reason}\n\n_tidy did not change any files._`;
}
