import { mkdirSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { dirname } from "node:path";
import { createRequestListener } from "./app.ts";
import { ManifestStore } from "./store.ts";
import { retryMissingTimestamps, upgradePendingTimestamps } from "./timestamps.ts";

const UPGRADE_INTERVAL_MS = 10 * 60 * 1000;

const port = Number(process.env.PORT ?? "3000");
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid PORT: ${process.env.PORT}`);
const host = process.env.HOST ?? "0.0.0.0";
const databasePath = process.env.OGPROOF_DB ?? "data/ogproof.db";
const staticDir = process.env.OGPROOF_WEB_DIR;
if (staticDir !== undefined && !statSync(staticDir).isDirectory()) {
  throw new Error(`OGPROOF_WEB_DIR is not a directory: ${staticDir}`);
}

mkdirSync(dirname(databasePath), { recursive: true });
const store = new ManifestStore(databasePath);
// fly.io sets FLY_APP_NAME and puts the real client address in Fly-Client-IP; elsewhere that header could be forged.
const behindFly = process.env.FLY_APP_NAME !== undefined;
const clientKey = (request: IncomingMessage): string => {
  const forwarded = behindFly ? request.headers["fly-client-ip"] : undefined;
  return typeof forwarded === "string" && forwarded.length > 0 ? forwarded : (request.socket.remoteAddress ?? "unknown");
};
const server = createServer(createRequestListener({ store, clientKey, ...(staticDir === undefined ? {} : { staticDir }) }));

let running = false;
const runUpgrade = (): void => {
  if (running) return;
  running = true;
  retryMissingTimestamps(store)
    .then((stamped) => {
      if (stamped > 0) console.log(`Records stamped after an earlier failure: ${stamped}`);
      return upgradePendingTimestamps(store);
    })
    .then((changed) => {
      if (changed > 0) console.log(`Timestamps updated: ${changed}`);
    })
    .catch((error: unknown) => console.error("Timestamp run failed:", error))
    .finally(() => {
      running = false;
    });
};
setInterval(runUpgrade, UPGRADE_INTERVAL_MS).unref();

server.listen(port, host, () => {
  const web = staticDir === undefined ? "API only" : `website from ${staticDir}`;
  console.log(`ogproof index listening on http://${host}:${port} (database ${databasePath}, ${web})`);
  runUpgrade();
});
