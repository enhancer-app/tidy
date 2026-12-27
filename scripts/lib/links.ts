import { lstatSync, readdirSync, readlinkSync, renameSync, rmSync, unlinkSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

const MAX_LINKS = 40;

const lstat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

/**
 * Whether opening `link` ever leaves `root`. It walks the path like the kernel, link by link: resolving the
 * text alone misses `a/up/../..`, and realpath would answer for the runner, not for /work in the container.
 */
function escapes(root: string, link: string): boolean {
  const at = relative(root, dirname(link)).split(sep).filter(Boolean);
  const start = readlinkSync(link);
  if (start.startsWith("/")) return true;
  const parts = start.split("/");
  let links = 1;
  while (parts.length) {
    const part = parts.shift()!;
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!at.length) return true;
      at.pop();
      continue;
    }
    const path = join(root, ...at, part);
    if (!lstat(path)?.isSymbolicLink()) {
      at.push(part);
      continue;
    }
    const target = readlinkSync(path);
    if (target.startsWith("/") || ++links > MAX_LINKS) return true;
    parts.unshift(...target.split("/"));
  }
  return false;
}

function* walk(dir: string): Generator<{ path: string; name: string; link: boolean; file: boolean; dir: boolean }> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    yield { path, name: entry.name, link: entry.isSymbolicLink(), file: entry.isFile(), dir: entry.isDirectory() };
    if (entry.isDirectory()) yield* walk(path);
  }
}

/**
 * Removes symlinks that lead outside `root`. A pull request can add one to /proc/self/environ, and OpenCode
 * checks the link's path, not its target, so the model key could be read through it.
 */
export function dropEscapingLinks(root: string): string[] {
  // Judged before any is removed, because one link can pass through another.
  const found = [...walk(root)].filter((entry) => entry.link && escapes(root, entry.path)).map((entry) => entry.path);
  for (const path of found) unlinkSync(path);
  return found.map((path) => relative(root, path));
}

/** Leaves only regular files and folders: upload-artifact follows links, and a pipe would hang it. */
export function dropSpecialFiles(root: string): string[] {
  const found = [...walk(root)].filter((entry) => !entry.file && !entry.dir).map((entry) => entry.path);
  for (const path of found) rmSync(path, { force: true });
  return found.map((path) => relative(root, path));
}

/** Renames every AGENTS.md, which OpenCode would load as instructions, so the model only sees it as a file. */
export function hideInstructions(root: string): void {
  for (const { path } of [...walk(root)].filter((entry) => entry.name === "AGENTS.md" && !entry.dir)) {
    let name = `${path}.txt`;
    while (lstat(name)) name += "_";
    renameSync(path, name);
  }
}
