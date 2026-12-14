import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { ErrorCode } from "#contract";
import { HttpError, send, sendError } from "./http.ts";
import { type RateLimit, RateLimiter } from "./rate-limit.ts";
import { register } from "./routes/register.ts";
import type { RegisterOptions } from "./routes/register.ts";
import { search } from "./routes/search.ts";
import { serveStatic } from "./static.ts";

export interface ServerOptions extends RegisterOptions {
  readonly rateLimits?: { readonly register?: RateLimit; readonly search?: RateLimit };
  /** Built website served for every GET outside the API; the API alone when absent. */
  readonly staticDir?: string;
  /** Identifies the client for rate limiting; defaults to the socket's remote address. */
  readonly clientKey?: (request: IncomingMessage) => string;
}

export const DEFAULT_RATE_LIMITS = {
  register: { limit: 30, windowMs: 60_000 },
  search: { limit: 120, windowMs: 60_000 },
} as const satisfies Record<string, RateLimit>;

/** Routes are served both at the root and under /api, which the Vite dev proxy forwards unchanged. */
export function createRequestListener(options: ServerOptions): RequestListener {
  const registerLimiter = new RateLimiter(options.rateLimits?.register ?? DEFAULT_RATE_LIMITS.register);
  const searchLimiter = new RateLimiter(options.rateLimits?.search ?? DEFAULT_RATE_LIMITS.search);
  const clientKey = options.clientKey ?? ((request: IncomingMessage) => request.socket.remoteAddress ?? "unknown");
  const enforce = (limiter: RateLimiter, request: IncomingMessage, response: ServerResponse, code: ErrorCode): void => {
    const retryAfter = limiter.take(clientKey(request), (options.now?.() ?? new Date()).getTime());
    if (retryAfter > 0) {
      response.setHeader("Retry-After", String(retryAfter));
      throw new HttpError(429, code, `Too many requests; retry in ${retryAfter} s`);
    }
  };
  return (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    const handle = async (): Promise<void> => {
      let url: URL;
      try {
        url = new URL(request.url ?? "/", "http://localhost");
      } catch {
        throw new HttpError(400, "invalid_response", "Malformed request URL");
      }
      const path = url.pathname.replace(/^\/api(?=\/)/, "");
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "600",
        });
        response.end();
      } else if (path === "/manifests" && request.method === "POST") {
        enforce(registerLimiter, request, response, "registration_rejected");
        await register(request, response, options);
      } else if (path === "/search" && request.method === "GET") {
        enforce(searchLimiter, request, response, "invalid_response");
        search(url, response, options.store);
      } else if (path === "/health" && request.method === "GET") {
        send(response, 200, { ok: true });
      } else if (
        options.staticDir !== undefined &&
        (request.method === "GET" || request.method === "HEAD") &&
        !url.pathname.startsWith("/api/")
      ) {
        const outcome = await serveStatic(options.staticDir, url.pathname, request.method, response);
        if (outcome === "bad_request") throw new HttpError(400, "invalid_response", "Malformed path");
        if (outcome === "not_found") {
          sendError(response, 404, { code: "invalid_response", message: `No file at ${url.pathname}` });
        }
      } else {
        sendError(response, 404, { code: "invalid_response", message: `No route for ${request.method} ${path}` });
      }
    };
    handle().catch((error: unknown) => {
      if (error instanceof HttpError) {
        sendError(response, error.status, { code: error.code, message: error.message });
        return;
      }
      console.error("Unhandled server error:", error);
      if (!response.headersSent) sendError(response, 500, { code: "invalid_response", message: "Internal server error" });
      else response.end();
    });
  };
}
