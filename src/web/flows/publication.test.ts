import assert from "node:assert/strict";
import { test } from "node:test";
import type { Manifest } from "#contract";
import { fingerprints } from "../../../tests/fixtures/fingerprints.ts";
import { gate, offline, photo, respond } from "../../../tests/fixtures/web-flow.ts";
import { loadDeviceKey } from "../device/key-store.ts";
import { createIndexClient } from "../index/index-client.ts";
import { describePublication, OFFLINE_NOTE } from "../views/index-view.ts";
import { createRegisterFlow, NOT_PUBLISHED } from "./register-flow.ts";
import type { Publication } from "./register-flow.ts";

function receiptFor(body: string, change: object = {}) {
  return {
    status: "registered",
    registrationId: (JSON.parse(body) as Manifest).registrationId,
    disposition: "created",
    receivedAt: "2026-12-13T17:00:00.000Z",
    reportedTimestamp: { status: "pending" },
    ...change,
  };
}

/** Each POST is answered by the next handler; the last one repeats. */
async function publisher(...handlers: ((body: string) => Response | Promise<Response>)[]) {
  const bodies: string[] = [];
  const client = createIndexClient({
    fetch: async (_url, init) => {
      const body = init.body as string;
      bodies.push(body);
      return handlers[Math.min(bodies.length, handlers.length) - 1]!(body);
    },
  });
  const key = await loadDeviceKey(undefined);
  let signatures = 0;
  const signer = {
    ...key.signer,
    sign: (message: Uint8Array) => {
      signatures++;
      return key.signer.sign(message);
    },
  };
  const shown: Publication[] = [];
  const flow = createRegisterFlow({
    fingerprint: async (bytes) => ({ ok: true, value: fingerprints(bytes[0]!) }),
    loadKey: async () => ({ ...key, signer }),
    now: () => new Date(),
    show: () => {},
    submit: client.register,
    showPublication: (publication) => shown.push(publication),
  });
  const last = () => shown.at(-1)!;
  return { flow, bodies, last, signatures: () => signatures };
}

const accepted = (change: object = {}, status = 201) => (body: string) =>
  respond(receiptFor(body, change), status);

test("publishes only on request, uploading nothing but the manifest", async () => {
  const { flow, bodies, last } = await publisher(accepted());
  await flow.publish();
  await flow.select(photo(1));
  assert.equal(bodies.length, 0);
  assert.equal(last(), NOT_PUBLISHED);

  await flow.publish();
  assert.equal(bodies.length, 1);
  assert.deepEqual(JSON.parse(bodies[0]!), flow.current()!.manifest);
  assert.doesNotMatch(bodies[0]!, /private-name/);
  assert.equal(last().receipt?.registrationId, flow.current()!.manifest.registrationId);
});

test("an acknowledgment from a retry updates only the registration it names", async () => {
  const { flow, last } = await publisher(offline);
  await flow.select(photo(1));
  await flow.publish();
  assert.equal(last().receipt, null);
  const id = flow.current()!.manifest.registrationId;
  const receipt = {
    status: "registered",
    registrationId: id,
    disposition: "already_exists",
    receivedAt: "2026-12-13T19:00:00.000Z",
    reportedTimestamp: { status: "pending" },
  } as const;

  flow.acknowledge({ ...receipt, registrationId: "f".repeat(64) });
  assert.equal(last().receipt, null);
  flow.acknowledge(receipt);
  assert.deepEqual(last(), { publishing: false, receipt, error: null });
});

test("a double click sends one request", async () => {
  const held = gate();
  const { flow, bodies, last } = await publisher(async (body) => {
    await held.opened;
    return accepted()(body);
  });
  await flow.select(photo(1));
  const first = flow.publish();
  const second = flow.publish();
  assert.equal(last().publishing, true);
  assert.equal(last().receipt, null);
  held.open();
  await Promise.all([first, second]);
  assert.equal(bodies.length, 1);
  assert.equal(last().publishing, false);
});

test("retries send the same bytes and never sign again", async () => {
  const { flow, bodies, last, signatures } = await publisher(
    offline,
    () => new Response("", { status: 500 }),
    accepted(),
  );
  await flow.select(photo(1));
  const bundleText = flow.current()!.bundleText;

  await flow.publish();
  assert.equal(last().receipt, null);
  assert.equal(last().error?.code, "network_error");
  assert.equal(flow.current()!.bundleText, bundleText);
  await flow.publish();
  assert.equal(last().error?.code, "invalid_response");
  await flow.publish();
  assert.ok(last().receipt);
  assert.equal(last().error, null);

  assert.equal(new Set(bodies).size, 1);
  assert.equal(bodies.length, 3);
  assert.equal(signatures(), 1);
});

test("a receipt with a timestamp error is kept and can be updated", async () => {
  const failed = { status: "error", message: "calendars down" };
  const { flow, last } = await publisher(
    accepted({ reportedTimestamp: failed }),
    offline,
    accepted({ disposition: "already_exists" }, 200),
  );
  await flow.select(photo(1));
  await flow.publish();
  assert.deepEqual(last().receipt?.reportedTimestamp, failed);
  assert.equal(last().error, null);

  await flow.publish();
  assert.deepEqual(last().receipt?.reportedTimestamp, failed);
  assert.equal(last().error?.code, "network_error");

  await flow.publish();
  assert.deepEqual(last().receipt?.reportedTimestamp, { status: "pending" });
  assert.equal(last().receipt?.disposition, "already_exists");
});

test("a late acknowledgment for an earlier photo does not mark the new one", async () => {
  const held = gate();
  const { flow, bodies, last } = await publisher(async (body) => {
    await held.opened;
    return accepted()(body);
  }, accepted());
  await flow.select(photo(1));
  const older = flow.publish();
  await flow.select(photo(2));
  held.open();
  await older;
  assert.deepEqual(last(), NOT_PUBLISHED);

  // The earlier request does not block publishing the new registration.
  await flow.publish();
  assert.equal(bodies.length, 2);
  assert.equal(last().receipt?.registrationId, flow.current()!.manifest.registrationId);
});

test("an earlier request still in flight does not block the new photo", async () => {
  const held = gate();
  const { flow, last } = await publisher(async (body) => {
    await held.opened;
    return accepted()(body);
  }, accepted());
  await flow.select(photo(1));
  const older = flow.publish();
  await flow.select(photo(2));
  await flow.publish();
  const newId = flow.current()!.manifest.registrationId;
  held.open();
  await older;
  assert.equal(last().receipt?.registrationId, newId);
});

test("publication and timestamp states are worded separately", () => {
  const receipt = {
    status: "registered",
    registrationId: "a".repeat(64),
    disposition: "created",
    receivedAt: "2026-12-13T17:00:00.000Z",
    reportedTimestamp: { status: "error", message: "calendars down" },
  } as const;
  const error = { code: "network_error", message: "The index server could not be reached." } as const;

  const local = describePublication(NOT_PUBLISHED, true);
  assert.equal(local.title, "Created locally, not published");
  assert.equal(local.disabled, false);

  const failed = describePublication({ publishing: false, receipt: null, error }, true);
  assert.equal(failed.title, "Created locally, not published");
  assert.match(failed.message, /Publication not confirmed.*may or may not have stored/);

  const stamped = describePublication({ publishing: false, receipt, error: null }, true);
  assert.equal(stamped.title, "Registered in the index");
  assert.equal(stamped.tone, "done");
  assert.match(stamped.receipt![2]![1], /Server reports an error: calendars down\. The registration stands/);

  const later = describePublication({ publishing: false, receipt, error }, true);
  assert.equal(later.title, "Registered in the index");
  assert.match(later.message, /earlier acknowledgment still stands/);

  const confirmed = describePublication(
    { publishing: false, receipt: { ...receipt, reportedTimestamp: { status: "confirmed" } }, error: null },
    true,
  );
  assert.match(confirmed.receipt![2]![1], /Server reports: confirmed.*not a verified date/);

  const standalone = describePublication(NOT_PUBLISHED, false);
  assert.equal(standalone.disabled, true);
  assert.equal(standalone.message, OFFLINE_NOTE);
});
