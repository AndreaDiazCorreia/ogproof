import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

const STARTUP_MS = 20_000;
const CALL_MS = 60_000;

function deadline<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took more than ${ms / 1000} s.`)), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

/** Chromium on a port it picks itself, read back from its own profile, so no other instance is reached. */
async function launchChromium(
  profile: string,
): Promise<{ process: ChildProcess; port: number; exited: Promise<never>; ended: Promise<void> }> {
  const child = spawn(
    process.env.CHROMIUM ?? "chromium",
    ["--headless=new", "--disable-gpu", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank"],
    { stdio: "ignore" },
  );
  // Recorded from the start, so a crash or signal before cleanup is never missed.
  const ended = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const exited = new Promise<never>((_, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Chromium exited early with code ${code}.`)));
  });
  exited.catch(() => {});
  try {
    const port = await deadline(
      Promise.race([exited, pollPort(join(profile, "DevToolsActivePort"), child)]),
      STARTUP_MS,
      "Starting Chromium",
    );
    return { process: child, port, exited, ended };
  } catch (error) {
    child.kill();
    await ended;
    throw error;
  }
}

async function pollPort(file: string, child: ChildProcess): Promise<number> {
  while (child.pid && child.exitCode === null && child.signalCode === null) {
    const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    const port = Number(text.split("\n")[0]);
    if (Number.isInteger(port) && port > 0) return port;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Chromium did not open a debugging port.");
}

async function connect(port: number, exited: Promise<never>) {
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const url = targets.find((target) => target.type === "page")?.webSocketDebuggerUrl;
  if (!url) throw new Error("Chromium has no page to drive.");
  const socket = new WebSocket(url);
  await deadline(
    Promise.race([
      exited,
      new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve);
        socket.addEventListener("error", () => reject(new Error("Could not connect to Chromium.")));
      }),
    ]),
    STARTUP_MS,
    "Connecting to Chromium",
  );
  let next = 0;
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(String(data)) as { id?: number; result?: unknown; error?: { message: string } };
    const pending = message.id === undefined ? undefined : waiting.get(message.id);
    if (!pending) return;
    if (message.error) pending.reject(new Error(message.error.message));
    else pending.resolve(message.result);
  });
  socket.addEventListener("close", () => {
    for (const pending of waiting.values()) pending.reject(new Error("Chromium closed the connection."));
  });
  const call = (method: string, params: object = {}) => {
    const id = ++next;
    const reply = new Promise<unknown>((resolve, reject) => waiting.set(id, { resolve, reject }));
    socket.send(JSON.stringify({ id, method, params }));
    return deadline(Promise.race([reply, exited]), CALL_MS, method).finally(() => waiting.delete(id));
  };
  const evaluate = async (expression: string): Promise<unknown> => {
    const reply = (await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })) as {
      result?: { value?: unknown };
      exceptionDetails?: { exception?: { description?: string }; text?: string };
    };
    if (reply.exceptionDetails) {
      throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text ?? "Evaluation failed.");
    }
    return reply.result?.value;
  };
  return { evaluate, call, close: () => socket.close() };
}

export type BrowserPage = Awaited<ReturnType<typeof connect>>;

export async function withChromium<T>(run: (page: BrowserPage) => Promise<T>, api?: string): Promise<T> {
  const vite = await createServer({
    configFile: join(import.meta.dirname, "..", "vite.config.ts"),
    server: { host: "127.0.0.1", port: 0, ...(api && { proxy: { "/api": api } }) },
    logLevel: "error",
  });
  const profile = await mkdtemp(join(tmpdir(), "ogproof-chromium-"));
  let chromium: { process: ChildProcess; ended: Promise<void> } | undefined;
  try {
    await vite.listen();
    const address = vite.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("Vite did not report a port.");
    const launched = await launchChromium(profile);
    chromium = launched;
    const page = await connect(launched.port, launched.exited);
    try {
      await page.call("Page.navigate", { url: `http://127.0.0.1:${address.port}/` });
      await deadline(
        (async () => {
          const ready = 'document.readyState === "complete" && !!document.getElementById("register-photo")';
          while (!(await page.evaluate(ready))) {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        })(),
        STARTUP_MS,
        "Loading the website",
      );
      return await run(page);
    } finally {
      page.close();
    }
  } finally {
    if (chromium) {
      chromium.process.kill();
      await chromium.ended;
    }
    await vite.close();
    // Chromium's helper processes can still be writing the profile after the browser exits.
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
