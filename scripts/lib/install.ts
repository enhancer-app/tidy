// Fetches the OpenCode binary the agent container mounts. `npm install @opencode/cli` downloads the glibc,
// musl and baseline builds, about 480 MB, to use one of them.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

/** The npm package with OpenCode for this Linux machine; "baseline" is for CPUs without AVX2. */
export function opencodePackage(arch: string, cpuinfo: string): string {
  if (arch === "arm64") return "@opencode/cli-linux-arm64";
  return /(^|\s)avx2(\s|$)/i.test(cpuinfo) ? "@opencode/cli-linux-x64" : "@opencode/cli-linux-x64-baseline";
}

/** Whether the bytes match npm's `dist.integrity`, such as `sha512-…`. */
export function matchesIntegrity(data: Uint8Array, integrity: string): boolean {
  const expected = integrity.match(/^sha512-([A-Za-z0-9+/]+={0,2})$/)?.[1];
  return expected !== undefined && createHash("sha512").update(data).digest("base64") === expected;
}

async function fetchRetry(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url).catch((error: Error) => error);
    if (response instanceof Response && response.ok) return response;
    if (attempt === 3) throw new Error(`Could not download ${url}: ${response instanceof Response ? response.status : response.message}`);
    await Bun.sleep(attempt * 2000);
  }
}

/** Puts `opencode` of an exact version into `dir`. */
export async function installOpencode(version: string, dir: string): Promise<void> {
  const name = opencodePackage(process.arch, readFileSync("/proc/cpuinfo", "utf8"));
  const { dist } = (await (await fetchRetry(`https://registry.npmjs.org/${name}/${version}`)).json()) as { dist: { tarball: string; integrity: string } };
  const data = new Uint8Array(await (await fetchRetry(dist.tarball)).arrayBuffer());
  if (!matchesIntegrity(data, dist.integrity)) throw new Error(`${name}@${version} does not match npm's integrity hash`);
  const unpacked = `${dir}-unpacked`;
  mkdirSync(unpacked, { recursive: true });
  const tar = spawnSync("tar", ["-xz", "-C", unpacked, "--strip-components=1", "package/bin"], { input: data, maxBuffer: 1024 * 1024 });
  if (tar.status !== 0) throw new Error(`Could not unpack ${name}@${version}: ${tar.stderr?.toString().trim()}`);
  renameSync(join(unpacked, "bin"), dir);
  rmSync(unpacked, { recursive: true, force: true });
}
