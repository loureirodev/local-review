import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { toRequest, writeResponse } from "./node-http";

describe("node:http adapter", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const request = toRequest(req, "http://localhost", 1024);
      const body = await request.text();
      const response = new Response(`${request.method} ${new URL(request.url).pathname} ${body}`, {
        status: 201,
        headers: { "X-Echo": request.headers.get("x-test") ?? "" },
      });
      await writeResponse(response, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  test("round-trips a POST body, a custom status and a header", async () => {
    const res = await fetch(`${base}/api/echo?x=1`, {
      method: "POST",
      headers: { "X-Test": "hello" },
      body: JSON.stringify({ a: 1 }),
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("x-echo")).toBe("hello");
    expect(await res.text()).toBe('POST /api/echo {"a":1}');
  });

  test("passes a GET through without a body", async () => {
    const res = await fetch(`${base}/plain`);
    expect(await res.text()).toBe("GET /plain ");
  });
});
