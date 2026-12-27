// HTTP server: serves the frontend and exposes the API

import { existsSync, statSync } from "node:fs";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DiffResponse,
  DisplaySettings,
  LaunchSource,
  ReviewState,
  SessionResponse,
  SettingsResponse,
} from "../shared/types";
import {
  DISPLAY_SETTINGS_VALIDATORS,
  FOLDER_FILE_MAX_MB,
  isDisplaySettingsKey,
  REVIEW_PATH_HEADER,
} from "../shared/types";
import { patchSettings, readSettings } from "./config";
import { listFolder, readFolderFile, resolveFolderImage } from "./folder";
import { getCheckout, getGitDiff, getRepoName, getRepoRoot } from "./git";
import { declaresBodyOver, toRequest, toWebStream, writeResponse } from "./node-http";
import { restartCommand } from "./restart-command";
import { deserializeReview } from "./xml-deserializer";
import { serializeReview } from "./xml-serializer";

export interface ServerOptions {
  port: number;
  /** Address to listen on; defaults to loopback, as there is no authentication. */
  host?: string;
  cwd: string;
  outputFile: string;
  loadExisting: boolean;
  source: LaunchSource;
  extraArgs: string[];
  devMode: boolean;
  themeOverride?: "light" | "dark";
  /** How to run the CLI in the restart command; defaults to `local-review`. */
  program?: string[];
  /** Built web assets; defaults to the `dist/web` next to the CLI. */
  webDistDir?: string;
  /** Largest request body accepted; defaults to `MAX_BODY_BYTES`. */
  maxBodyBytes?: number;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Stream a file from disk as the response body. Rejects when it can't be
 *  opened, while the status can still be chosen. */
async function fileResponse(path: string, headers: HeadersInit): Promise<Response> {
  const file = await open(path, "r");
  return new Response(toWebStream(file.createReadStream()), { headers });
}

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** Resolve the directory where built web assets live. */
function getWebDistDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // When running from dist/cli/index.js, web assets are at dist/web/
  // Check for index.html to distinguish built output from source directory
  const fromDist = resolve(here, "../web");
  if (existsSync(join(fromDist, "index.html")) && existsSync(join(fromDist, "assets"))) {
    return fromDist;
  }

  // When running from source (src/cli/index.ts), built output is at dist/web/
  const fromRoot = resolve(here, "../../dist/web");
  if (existsSync(join(fromRoot, "index.html"))) return fromRoot;

  return fromDist; // Fallback
}

/** `opts.port` is the bound port here, never 0. */
async function handleApiRequest(req: Request, url: URL, opts: ServerOptions): Promise<Response> {
  const pathname = url.pathname;
  const reviewPath = resolve(opts.cwd, opts.outputFile);

  // GET /api/session — the launch mode, which decides what the UI fetches next
  if (pathname === "/api/session" && req.method === "GET") {
    const repoCwd = opts.source.type === "folder" ? opts.source.path : opts.cwd;
    const body: SessionResponse = {
      source: opts.source,
      repo: await getRepoName(repoCwd),
      reviewPath,
      restart: {
        command: restartCommand({
          ...opts,
          program: opts.program ?? ["local-review"],
          reviewPath,
        }),
        cwd: opts.cwd,
      },
    };
    return jsonResponse(body);
  }

  // GET /api/diff[?staged=true] — the raw patch + metadata (branch/pending only)
  if (pathname === "/api/diff" && req.method === "GET") {
    const launch = opts.source;
    if (launch.type === "folder") {
      return jsonResponse({ error: "No diff in folder mode" }, 400);
    }
    const source =
      launch.type === "pending"
        ? { type: "pending" as const, staged: url.searchParams.get("staged") === "true" }
        : { type: "branch" as const, base: launch.base };
    try {
      const [patch, checkout, repoRoot] = await Promise.all([
        getGitDiff(source, opts.extraArgs, opts.cwd),
        getCheckout(opts.cwd),
        getRepoRoot(opts.cwd),
      ]);

      const response: DiffResponse = {
        patch,
        source: { ...source, head: checkout.branch, commit: checkout.commit },
        info: {
          branch: checkout.branch ?? checkout.commit?.slice(0, 7) ?? "(no commits)",
          repoRoot,
        },
      };
      return jsonResponse(response);
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : "Unknown error" }, 500);
    }
  }

  // GET /api/folder/tree — every reviewable file under the folder root
  if (pathname === "/api/folder/tree" && req.method === "GET") {
    if (opts.source.type !== "folder") {
      return jsonResponse({ error: "Not in folder mode" }, 400);
    }
    try {
      return jsonResponse(await listFolder(opts.source.path));
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : "Unknown error" }, 500);
    }
  }

  // GET /api/folder/file?path=<relative> — raw content of one file
  if (pathname === "/api/folder/file" && req.method === "GET") {
    if (opts.source.type !== "folder") {
      return jsonResponse({ error: "Not in folder mode" }, 400);
    }
    const result = await readFolderFile(opts.source.path, url.searchParams.get("path") ?? "");
    if ("content" in result) {
      return new Response(result.content, {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    switch (result.error) {
      case "too-large":
        return jsonResponse(
          { error: `File exceeds the ${FOLDER_FILE_MAX_MB} MB preview limit` },
          413,
        );
      case "binary":
        return jsonResponse({ error: "Binary file" }, 415);
      default:
        // Traversal answers like a missing file: nothing outside the root exists.
        return jsonResponse({ error: "File not found" }, 404);
    }
  }

  // GET /api/folder/image?path=<relative> — an image a markdown preview embeds
  if (pathname === "/api/folder/image" && req.method === "GET") {
    if (opts.source.type !== "folder") {
      return jsonResponse({ error: "Not in folder mode" }, 400);
    }
    const result = await resolveFolderImage(opts.source.path, url.searchParams.get("path") ?? "");
    if ("error" in result) {
      return jsonResponse({ error: "Image not found" }, result.error === "too-large" ? 413 : 404);
    }
    try {
      return await fileResponse(result.path, {
        "Content-Type": result.type,
        // An SVG opened directly is a document: keep its scripts from running
        // on the app's origin.
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-cache",
      });
    } catch {
      // An unreadable image answers like a missing one.
      return jsonResponse({ error: "Image not found" }, 404);
    }
  }

  // GET /api/review — load existing review from XML file (null if --existing not set or file absent)
  if (pathname === "/api/review" && req.method === "GET") {
    if (!opts.loadExisting) {
      return jsonResponse(null);
    }
    try {
      const xml = await readFile(reviewPath, "utf8");
      return jsonResponse(deserializeReview(xml));
    } catch {
      return jsonResponse(null);
    }
  }

  // POST /api/review — save review to XML file
  if (pathname === "/api/review" && req.method === "POST") {
    // The tab may outlive its server, and its port may now be another session's.
    const target = req.headers.get(REVIEW_PATH_HEADER);
    if (target !== null && target !== encodeURIComponent(reviewPath)) {
      return jsonResponse(
        {
          error: `This port now serves another review (${reviewPath}). Stop that server and retry to see how to restart this one.`,
        },
        409,
      );
    }
    try {
      const state = (await req.json()) as ReviewState;
      // Record the revision reviewed, so the skill can check the branch before
      // reopening or applying. Imported sources keep the forge's values.
      if (state.source.type !== "folder" && !state.source.head) {
        const { branch, commit } = await getCheckout(opts.cwd);
        Object.assign(state.source, { head: branch, commit });
      }
      const xml = serializeReview(state);
      await mkdir(dirname(reviewPath), { recursive: true });
      await writeFile(reviewPath, xml);
      return jsonResponse({ ok: true, path: reviewPath });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Failed to save review" },
        500,
      );
    }
  }

  // GET /api/settings: stored display settings merged over the defaults.
  // `--theme` rides alongside them so the stored preference survives underneath.
  if (pathname === "/api/settings" && req.method === "GET") {
    const body: SettingsResponse = { settings: await readSettings() };
    if (opts.themeOverride) body.sessionTheme = opts.themeOverride;
    return jsonResponse(body);
  }

  // PATCH /api/settings: per-key rather than a whole-object PUT, so two
  // instances editing different settings don't clobber each other.
  if (pathname === "/api/settings" && req.method === "PATCH") {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid request body" }, 400);
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({ error: "Invalid request body" }, 400);
    }

    // Validate the whole payload first, so one bad key is never half-applied.
    const patch: Partial<DisplaySettings> = {};
    for (const [key, value] of Object.entries(body)) {
      if (!isDisplaySettingsKey(key)) {
        return jsonResponse({ error: `Unknown setting: ${key}` }, 400);
      }
      if (!DISPLAY_SETTINGS_VALIDATORS[key](value as never)) {
        return jsonResponse({ error: `Invalid value for ${key}` }, 400);
      }
      (patch as Record<string, unknown>)[key] = value;
    }

    return jsonResponse(await patchSettings(patch));
  }

  return jsonResponse({ error: "Not found" }, 404);
}

function getMimeType(path: string): string {
  if (path.endsWith(".html")) return "text/html";
  if (path.endsWith(".js")) return "application/javascript";
  if (path.endsWith(".css")) return "text/css";
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".ico")) return "image/x-icon";
  if (path.endsWith(".woff2")) return "font/woff2";
  if (path.endsWith(".woff")) return "font/woff";
  return "application/octet-stream";
}

/** The handlers hold the whole body in memory, and node:http sets no limit. */
const MAX_BODY_BYTES = 128 * 1024 * 1024;

const DEFAULT_HOST = "127.0.0.1";
const LOOPBACK_HOSTS = new Set([DEFAULT_HOST, "localhost", "::1"]);

/** Whether `http://localhost` reaches a server listening on `host`. */
export function isOnLocalhost(host: string): boolean {
  return [DEFAULT_HOST, "localhost", "0.0.0.0", "::"].includes(host);
}

/** URL that reaches a server listening on `host` from this machine. */
export function localUrl(host: string, port: number): string {
  if (isOnLocalhost(host)) return `http://localhost:${port}`;
  return `http://${host.includes(":") ? `[${host}]` : host}:${port}`;
}

/** Start the server; resolves with its URL once it is listening. */
export async function startServer(opts: ServerOptions): Promise<string> {
  const host = opts.host ?? DEFAULT_HOST;
  const maxBodyBytes = opts.maxBodyBytes ?? MAX_BODY_BYTES;
  const webDistDir = opts.webDistDir ?? getWebDistDir();
  /** The options with the bound port, set once listening. */
  const running = { ...opts };

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const pathname = url.pathname;

    // API routes
    if (pathname.startsWith("/api/")) {
      return handleApiRequest(req, url, running);
    }

    // In dev mode, proxy to Vite dev server
    if (opts.devMode) {
      try {
        const viteUrl = `http://localhost:5173${pathname}${url.search}`;
        const viteResp = await fetch(viteUrl, {
          method: req.method,
          headers: req.headers,
          body: req.method !== "GET" ? req.body : undefined,
          duplex: "half",
        } as RequestInit);
        return new Response(viteResp.body, {
          status: viteResp.status,
          headers: viteResp.headers,
        });
      } catch {
        // Vite not running, fall through to static files
      }
    }

    // Serve static files from the web dist
    const filePath = join(webDistDir, pathname === "/" ? "index.html" : pathname);
    if (isFile(filePath)) {
      return fileResponse(filePath, { "Content-Type": getMimeType(filePath) });
    }

    // Missing asset requests must 404 - serving index.html here yields a blank
    // page (the browser parses HTML as JS/CSS) when a cached index references
    // stale asset hashes.
    if (extname(pathname) !== "") {
      return new Response("Not Found", { status: 404 });
    }

    // SPA fallback: serve index.html for any non-file path
    const indexPath = join(webDistDir, "index.html");
    if (isFile(indexPath)) {
      return fileResponse(indexPath, { "Content-Type": "text/html" });
    }

    return new Response("Not Found", { status: 404 });
  }

  const server = createServer(async (req, res) => {
    try {
      let tooLarge = declaresBodyOver(req, maxBodyBytes);
      let response: Response | undefined;
      // Only the path and query are read, so the origin is fixed rather than
      // taken from the Host header.
      if (!tooLarge) {
        const request = toRequest(req, "http://localhost", maxBodyBytes, () => {
          tooLarge = true;
        });
        response = await handle(request);
      }
      if (tooLarge || !response) {
        response = jsonResponse({ error: "Request body too large" }, 413);
      }
      await writeResponse(response, res);
    } catch {
      if (res.headersSent) {
        res.destroy();
      } else {
        res.statusCode = 500;
        res.end("Internal Server Error");
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", (err: NodeJS.ErrnoException) => {
      reject(
        err.code === "EADDRINUSE"
          ? new Error(`Failed to start server. Is port ${opts.port} in use?`)
          : err,
      );
    });
    server.listen(opts.port, host, () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  running.port = port;
  const url = localUrl(host, port);
  console.error(`local-review server running at ${url}`);
  if (!LOOPBACK_HOSTS.has(host)) {
    console.error(
      `Warning: listening on ${host} without authentication. Anyone who can reach it can read the code and overwrite the review.`,
    );
  }
  return url;
}
