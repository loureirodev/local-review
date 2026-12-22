// Cross-platform browser opener (WSL1/2, macOS, Linux, Windows native)

import { spawn } from "node:child_process";
import { which } from "./which";

/** Linux opener fallback chain. */
const LINUX_OPENERS = ["xdg-open", "sensible-browser", "x-www-browser"];

/**
 * Find the command to open a URL in the default browser.
 * Returns the command array or null if no opener is available.
 */
async function findOpener(url: string): Promise<string[] | null> {
  const platform = process.platform;

  // WSL (1 & 2): explorer.exe is available via Windows interop
  if (platform === "linux" && (await which("explorer.exe"))) {
    return ["explorer.exe", url];
  }

  if (platform === "darwin") {
    return ["open", url];
  }

  if (platform === "win32") {
    // MSYS, Cygwin, Git Bash, native Windows
    return ["cmd.exe", "/c", "start", "", url.replace(/&/g, "^&")];
  }

  if (platform === "linux") {
    // $BROWSER takes priority (standard convention)
    const browserEnv = process.env.BROWSER;
    if (browserEnv && (await which(browserEnv))) {
      return [browserEnv, url];
    }

    // Fallback chain
    for (const opener of LINUX_OPENERS) {
      if (await which(opener)) {
        return [opener, url];
      }
    }
  }

  return null;
}

/** Open a URL in the default browser. */
export async function openBrowser(url: string): Promise<void> {
  const cmd = await findOpener(url);

  if (!cmd) {
    console.error(`Could not detect a browser opener. Visit ${url} manually.`);
    return;
  }

  const fail = () => console.error(`Could not open browser. Visit ${url} manually.`);
  try {
    const proc = spawn(cmd[0], cmd.slice(1), {
      // On Windows a detached child gets its own console window.
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: "ignore",
    });
    proc.on("error", fail);
    proc.unref();
  } catch {
    fail();
  }
}
