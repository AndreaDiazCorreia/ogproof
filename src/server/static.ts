import { readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

/**
 * script-src 'self' keeps injected scripts from reading the signing seed in IndexedDB.
 * The built page has one inline style block, hence 'unsafe-inline' for styles only.
 * mempool.space serves the Bitcoin block headers the page checks timestamps against.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "connect-src 'self' https://mempool.space",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export type StaticOutcome = "served" | "not_found" | "bad_request";

/** Serves a file from the built website, never anything outside root. */
export async function serveStatic(
  root: string,
  pathname: string,
  method: string,
  response: ServerResponse,
): Promise<StaticOutcome> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return "bad_request";
  }
  if (decoded.includes("\0")) return "bad_request";
  const base = resolve(root);
  const target = resolve(base, `.${decoded.endsWith("/") ? `${decoded}index.html` : decoded}`);
  if (target !== base && !target.startsWith(`${base}${sep}`)) return "not_found";

  const contentType = CONTENT_TYPES[extname(target).toLowerCase()];
  if (!contentType) return "not_found";
  try {
    if (!(await stat(target)).isFile()) return "not_found";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") {
      return "not_found";
    }
    throw error;
  }
  const body = await readFile(target);
  const isHtml = contentType.startsWith("text/html");
  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": body.length,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    // Vite puts content hashes in asset names, so only the HTML entry point must be revalidated.
    "Cache-Control": decoded.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    ...(isHtml ? { "Content-Security-Policy": CONTENT_SECURITY_POLICY } : {}),
  });
  response.end(method === "HEAD" ? undefined : body);
  return "served";
}
