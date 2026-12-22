// PATH lookup for executables

import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";

/** Absolute path of `cmd` found in `PATH`, or null. On Windows each `PATHEXT`
 *  extension is tried too. A name with a path separator is checked as is. */
export async function which(
  cmd: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  const extensions =
    platform === "win32" ? ["", ...(env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";")] : [""];
  const dirs = /[\\/]/.test(cmd) ? [""] : (env.PATH ?? "").split(delimiter).filter(Boolean);

  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = dir ? join(dir, cmd + ext) : cmd + ext;
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    // A directory passes X_OK too.
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
