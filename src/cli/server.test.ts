import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REVIEW_PATH_HEADER } from "../shared/types";
import { localUrl, startServer } from "./server";

describe("localUrl", () => {
  test.each([
    ["127.0.0.1", "http://localhost:80"],
    ["0.0.0.0", "http://localhost:80"],
    ["192.168.1.5", "http://192.168.1.5:80"],
    ["::1", "http://[::1]:80"],
  ])("%s → %s", (host, url) => {
    expect(localUrl(host, 80)).toBe(url);
  });
});

describe("startServer", () => {
  let dir: string;
  let base: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "local-review-server-"));
    const web = join(dir, "web");
    await mkdir(join(web, "assets"), { recursive: true });
    await writeFile(join(web, "index.html"), "<!doctype html><title>app</title>");
    await writeFile(join(web, "assets", "app.js"), "console.log(1);");
    base = await startServer({
      port: 0,
      cwd: dir,
      outputFile: "reviews/nested/review.xml",
      loadExisting: false,
      source: { type: "folder", path: dir },
      extraArgs: [],
      devMode: false,
      webDistDir: web,
      maxBodyBytes: 1024,
    });
  });

  afterAll(() => rm(dir, { recursive: true, force: true }));

  test("binds a random port when asked for port 0", () => {
    expect(base).not.toEndWith(":0");
  });

  test("serves index.html at /", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html");
    expect(await res.text()).toContain("<title>app</title>");
  });

  test("serves a static asset with its MIME type", async () => {
    const res = await fetch(`${base}/assets/app.js`);
    expect(res.headers.get("content-type")).toBe("application/javascript");
    expect(await res.text()).toBe("console.log(1);");
  });

  test("answers a missing asset with 404", async () => {
    const res = await fetch(`${base}/assets/missing-abc123.js`);
    expect(res.status).toBe(404);
  });

  test("falls back to index.html for an SPA route", async () => {
    const res = await fetch(`${base}/some/route`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>app</title>");
  });

  test("routes /api/ to the handlers", async () => {
    const res = await fetch(`${base}/api/session`);
    expect(res.status).toBe(200);
    expect((await res.json()).source).toEqual({ type: "folder", path: dir });
  });

  test("tells how to restart on the bound port, with an absolute review path", async () => {
    const { restart } = await (await fetch(`${base}/api/session`)).json();
    const port = new URL(base).port;
    expect(restart.cwd).toBe(dir);
    expect(restart.command).toBe(
      `local-review --port ${port} --no-open --output-file ${join(dir, "reviews/nested/review.xml")} --folder ${dir}`,
    );
  });

  test("creates the output file's missing folders when saving", async () => {
    const res = await fetch(`${base}/api/review`, {
      method: "POST",
      body: JSON.stringify({
        timestamp: "2026-01-01T00:00:00Z",
        source: { type: "folder", path: dir },
        files: [],
      }),
    });
    expect(res.status).toBe(200);
    expect(await readFile(join(dir, "reviews/nested/review.xml"), "utf8")).toContain("<review");
  });

  test("refuses an export meant for another review", async () => {
    const save = (path: string) =>
      fetch(`${base}/api/review`, {
        method: "POST",
        headers: { [REVIEW_PATH_HEADER]: encodeURIComponent(path) },
        body: JSON.stringify({
          timestamp: "mine",
          source: { type: "folder", path: dir },
          files: [],
        }),
      });
    const own = (await (await fetch(`${base}/api/session`)).json()).reviewPath;
    expect((await save(own)).status).toBe(200);
    const before = await readFile(own, "utf8");
    const res = await save("/otro/reseña.xml");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain(own);
    expect(await readFile(own, "utf8")).toBe(before);
  });

  test("serves a folder image", async () => {
    await writeFile(join(dir, "ok.png"), "png");
    const res = await fetch(`${base}/api/folder/image?path=ok.png`);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(await res.text()).toBe("png");
  });

  // Root and Windows ignore the missing read permission.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "answers an unreadable image with 404",
    async () => {
      await writeFile(join(dir, "no.png"), "png");
      await chmod(join(dir, "no.png"), 0o000);
      const res = await fetch(`${base}/api/folder/image?path=no.png`);
      expect(res.status).toBe(404);
    },
  );

  test("refuses a body declared over the limit with 413", async () => {
    const res = await fetch(`${base}/api/settings`, { method: "PATCH", body: "x".repeat(2000) });
    expect(res.status).toBe(413);
  });

  test("refuses an undeclared body over the limit with 413", async () => {
    const body = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 4; i++) controller.enqueue(new Uint8Array(512).fill(32));
        controller.enqueue(new TextEncoder().encode("{}"));
        controller.close();
      },
    });
    const res = await fetch(`${base}/api/settings`, { method: "PATCH", body });
    expect(res.status).toBe(413);
    expect((await fetch(`${base}/api/session`)).status).toBe(200);
  });
});
