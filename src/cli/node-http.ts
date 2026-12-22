// Bridges node:http to the Fetch API, so the handlers stay `Request` → `Response`

import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

/** Connection-level headers: they describe the hop to this server, not the
 *  request, and `fetch` refuses some of them when a handler forwards it. */
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
]);

/** A Node stream as a web `ReadableStream`. The casts bridge the Node and DOM
 *  typings of the same runtime object. */
export function toWebStream(stream: Readable): ReadableStream<Uint8Array> {
  return Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
}

/** Whether the request declares a body larger than `maxBytes`. */
export function declaresBodyOver(req: IncomingMessage, maxBytes: number): boolean {
  return Number(req.headers["content-length"] ?? 0) > maxBytes;
}

/** Fails the stream once it ends if it went past `maxBytes`, for bodies sent
 *  without a declared length. The excess is read and dropped: left unread, it
 *  would reach the next request of the connection. */
function limitBytes(
  maxBytes: number,
  onExceeded: () => void,
): TransformStream<Uint8Array, Uint8Array> {
  let received = 0;
  return new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received <= maxBytes) controller.enqueue(chunk);
    },
    flush(controller) {
      if (received <= maxBytes) return;
      onExceeded();
      controller.error(new Error("Request body too large"));
    },
  });
}

/** `IncomingMessage` → `Request`, with the body streamed. Reading more than
 *  `maxBodyBytes` calls `onExceeded` and fails. */
export function toRequest(
  req: IncomingMessage,
  origin: string,
  maxBodyBytes: number,
  onExceeded: () => void = () => {},
): Request {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i];
    if (!HOP_BY_HOP.has(name.toLowerCase())) headers.append(name, req.rawHeaders[i + 1]);
  }
  const method = req.method ?? "GET";
  const hasBody = method !== "GET" && method !== "HEAD";
  return new Request(new URL(req.url ?? "/", origin), {
    method,
    headers,
    body: hasBody ? toWebStream(req).pipeThrough(limitBytes(maxBodyBytes, onExceeded)) : undefined,
    // Required by Node's fetch for a streamed body; not yet in the DOM typings.
    duplex: "half",
  } as RequestInit);
}

/** Write a `Response` to a `ServerResponse`: status, headers, streamed body. */
export async function writeResponse(response: Response, out: ServerResponse): Promise<void> {
  out.statusCode = response.status;
  for (const [name, value] of response.headers) {
    if (name === "set-cookie") continue;
    out.setHeader(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) out.setHeader("set-cookie", cookies);

  if (!response.body) {
    out.end();
    return;
  }
  await pipeline(Readable.fromWeb(response.body as unknown as NodeReadableStream), out);
}
