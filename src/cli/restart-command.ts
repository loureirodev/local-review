// The command that brings a stopped server back for a tab that is still open

import { realpath } from "node:fs/promises";
import type { LaunchSource } from "../shared/types";
import { which } from "./which";

const PACKAGE = "@loureirodev/local-review";

/** What the running session was launched with, already resolved. */
export interface RestartLaunch {
  /** The CLI as the user ran it: `local-review`, or a package runner. */
  program: string[];
  /** The bound port, never 0. */
  port: number;
  /** Only when given: the default is loopback. */
  host?: string;
  /** Absolute. */
  reviewPath: string;
  source: LaunchSource;
  loadExisting: boolean;
  themeOverride?: "light" | "dark";
  extraArgs: string[];
}

/** How to run the CLI again: a package runner leaves nothing on `PATH`. The
 *  runners are told apart by the variables they set (npm 11, pnpm 12, Bun 1.3). */
export async function restartProgram(
  version: string | undefined,
  script: string,
  env: NodeJS.ProcessEnv = process.env,
  onBun = process.versions.bun !== undefined,
): Promise<string[]> {
  const pkg = version ? `${PACKAGE}@${version}` : PACKAGE;
  if (env.npm_command === "dlx") return ["pnpm", "dlx", pkg];
  if (env.npm_command === "exec") {
    if (env.npm_lifecycle_event === "bunx") return ["bunx", ...(onBun ? ["--bun"] : []), pkg];
    return ["npx", "-y", pkg];
  }
  const running = await realpath(script);
  const installed = await which("local-review", env);
  // Package scripts put `node_modules/.bin` on `PATH`, but the user's shell does
  // not have it. Another copy on `PATH` may be a different version.
  if (
    installed &&
    !/[\\/]node_modules[\\/]\.bin[\\/]/.test(installed) &&
    (await realpath(installed)) === running
  ) {
    return ["local-review"];
  }
  const runtime = onBun ? "bun" : "node";
  return [(await which(runtime, env)) ? runtime : process.execPath, running];
}

export function restartCommand(
  launch: RestartLaunch,
  platform: NodeJS.Platform = process.platform,
): string {
  const { source } = launch;
  const args = [...launch.program, "--port", String(launch.port), "--no-open"];
  if (launch.host !== undefined) args.push("--host", launch.host);
  args.push("--output-file", launch.reviewPath);
  if (source.type === "branch") args.push("--branch", source.base);
  if (source.type === "folder") args.push("--folder", source.path);
  // The branch check would stop the restart, or ask where nobody can answer.
  if (launch.loadExisting) args.push("--existing", "--no-check");
  if (launch.themeOverride) args.push("--theme", launch.themeOverride);
  if (launch.extraArgs.length > 0) args.push("--", ...launch.extraArgs);
  const quote = platform === "win32" ? quoteWindows : quotePosix;
  return args.map(quote).join(" ");
}

function quotePosix(arg: string): string {
  if (/^[\w@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replaceAll("'", `'\\''`)}'`;
}

/** Double quotes work in both cmd and PowerShell, except that PowerShell expands
 *  `$` and backticks inside them: those get its single quotes, since a wrong path
 *  would send the export to another folder. `@` and `,` are quoted because
 *  PowerShell gives them a meaning. */
function quoteWindows(arg: string): string {
  if (/^[\w+=:.\\/-]+$/.test(arg)) return arg;
  if (/[$`]/.test(arg)) return `'${arg.replaceAll("'", "''")}'`;
  // Backslashes are literal except before a quote, where they are doubled.
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, "$&$&")}"`;
}
