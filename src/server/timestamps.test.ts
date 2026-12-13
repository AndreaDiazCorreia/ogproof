import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { stampDigest, upgradeOtsProof } from "#registry";
import { STAMP_IN_PROGRESS, STAMP_RETRY_DELAY_MS, retryMissingTimestamps, upgradePendingTimestamps } from "./timestamps.ts";
import { CALENDAR, fakeCalendar, get, manifestWith, pendingAttestation, pendingStamp, post, searchPath, startServer, stop } from "../../tests/fixtures/server.ts";
import type { StampFunction } from "./timestamps.ts";

describe("upgradePendingTimestamps", () => {
  it("stores the upgraded proof once a Bitcoin attestation arrives", async () => {
    const harness = await startServer();
    try {
      const manifest = await manifestWith("00000000000000aa");
      await post(harness.base, JSON.stringify(manifest));
      const height = Uint8Array.of(0xa0, 0x9f, 0x37);
      const bitcoinPath = concatBytes(
        Uint8Array.of(0x08, 0x00),
        hexToBytes("0588960d73d71901"),
        Uint8Array.of(height.length),
        height,
      );
      const calendarWithBlock = (async () => new Response(new Uint8Array(bitcoinPath))) as unknown as typeof fetch;
      const changed = await upgradePendingTimestamps(harness.store, async (proof) => {
        return (await upgradeOtsProof(proof, { calendars: [CALENDAR], fetch: calendarWithBlock })).proof;
      });
      assert.equal(changed, 1);
      assert.deepEqual(harness.store.get(manifest.registrationId)?.timestamp, { status: "confirmed" });
      assert.equal(harness.store.pendingProofs().length, 0);
      const retry = await post(harness.base, JSON.stringify(manifest));
      assert.deepEqual(retry.json.value.reportedTimestamp, { status: "confirmed" });
    } finally {
      await stop(harness);
    }
  });

  it("preserves the original proof after a failed or mismatched upgrade and continues the batch", async (t) => {
    const harness = await startServer();
    t.after(() => stop(harness));
    const log = t.mock.method(console, "error", () => {});
    const ids: string[] = [];
    for (const suffix of ["01", "02", "03"]) {
      const manifest = await manifestWith("00000000000000" + suffix);
      assert.equal((await post(harness.base, JSON.stringify(manifest))).status, 201);
      ids.push(manifest.registrationId);
    }
    const [failed, mismatched, valid] = ids.map((id) => harness.store.get(id)!);
    const block = concatBytes(Uint8Array.of(0x08), attestation("0588960d73d71901", Uint8Array.of(1)));
    const count = await upgradePendingTimestamps(harness.store, async (proof) => {
      if (Buffer.from(proof).equals(failed!.proof!)) throw new Error("calendar offline");
      if (Buffer.from(proof).equals(mismatched!.proof!)) return failed!.proof!;
      return (await upgradeOtsProof(proof, { calendars: [CALENDAR], fetch: calendarReplying(block) })).proof;
    });
    assert.equal(count, 1);
    assert.equal(log.mock.callCount(), 2);
    for (const before of [failed!, mismatched!]) {
      assert.deepEqual(harness.store.get(before.manifest.registrationId), before);
    }
    assert.deepEqual(harness.store.get(valid!.manifest.registrationId)?.timestamp, { status: "confirmed" });
  });

  it("leaves pending proofs alone while calendars have nothing", async () => {
    const harness = await startServer();
    try {
      await post(harness.base, JSON.stringify(await manifestWith("00000000000000ab")));
      assert.equal(await upgradePendingTimestamps(harness.store, async (proof) => proof), 0);
      assert.equal(harness.store.pendingProofs().length, 1);
    } finally {
      await stop(harness);
    }
  });
});


describe("stamping after a failure", () => {
  function flakyStamp(failures: number): { stamp: StampFunction; calls: () => number } {
    let calls = 0;
    return {
      calls: () => calls,
      stamp: async (digest) => {
        calls += 1;
        if (calls <= failures) throw new Error("calendars down");
        return (await stampDigest(digest, { calendars: [CALENDAR], fetch: fakeCalendar })).proof;
      },
    };
  }

  it("stamps again on a resubmission once the retry delay has passed, keeping id and receivedAt", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const flaky = flakyStamp(1);
    const harness = await startServer(flaky.stamp, undefined, () => new Date(clock));
    try {
      const manifest = await manifestWith("00000000000000cc");
      const body = JSON.stringify(manifest);
      const first = await post(harness.base, body);
      assert.equal(first.status, 201);
      assert.equal(first.json.value.reportedTimestamp.status, "error");

      const early = await post(harness.base, body);
      assert.equal(early.json.value.reportedTimestamp.status, "error");
      assert.equal(flaky.calls(), 1);

      clock += STAMP_RETRY_DELAY_MS;
      const retried = await post(harness.base, body);
      assert.equal(retried.status, 200);
      assert.equal(flaky.calls(), 2);
      assert.deepEqual(retried.json.value, {
        status: "registered",
        registrationId: manifest.registrationId,
        disposition: "already_exists",
        receivedAt: first.json.value.receivedAt,
        reportedTimestamp: { status: "pending" },
      });
      const found = await get(harness.base, searchPath({ globalHash: "00000000000000cc", maxDistance: "0" }));
      assert.equal(found.json.value.candidates[0].timestampEvidence.format, "opentimestamps");
    } finally {
      await stop(harness);
    }
  });

  it("stamps records without proof in the periodic run, after the retry delay", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const now = () => new Date(clock);
    const flaky = flakyStamp(1);
    const harness = await startServer(flaky.stamp, undefined, now);
    try {
      const manifest = await manifestWith("00000000000000cd");
      await post(harness.base, JSON.stringify(manifest));
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 0);
      assert.equal(flaky.calls(), 1);

      clock += STAMP_RETRY_DELAY_MS;
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 1);
      const stored = harness.store.get(manifest.registrationId);
      assert.deepEqual(stored?.timestamp, { status: "pending" });
      assert.ok(stored?.proof);
      assert.equal(stored?.receivedAt, "2026-12-13T17:00:00.000Z");
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 0);
      assert.equal(flaky.calls(), 2);
    } finally {
      await stop(harness);
    }
  });

  it("keeps the error and waits again when the retry also fails", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const now = () => new Date(clock);
    const flaky = flakyStamp(2);
    const harness = await startServer(flaky.stamp, undefined, now);
    try {
      const manifest = await manifestWith("00000000000000ce");
      await post(harness.base, JSON.stringify(manifest));
      clock += STAMP_RETRY_DELAY_MS;
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 0);
      assert.equal(harness.store.get(manifest.registrationId)?.timestamp.status, "error");
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 0);
      assert.equal(flaky.calls(), 2);
    } finally {
      await stop(harness);
    }
  });

  it("drops a proof without supported attestations so the record is stamped again", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    let calls = 0;
    const unusableThenGood: StampFunction = async (digest) => {
      calls += 1;
      const reply = calls === 1 ? attestation("0102030405060708", new Uint8Array()) : pendingAttestation();
      return (await stampDigest(digest, { calendars: [CALENDAR], fetch: calendarReplying(reply) })).proof;
    };
    const harness = await startServer(unusableThenGood, undefined, () => new Date(clock));
    try {
      const manifest = await manifestWith("00000000000000d3");
      const first = await post(harness.base, JSON.stringify(manifest));
      assert.equal(first.json.value.reportedTimestamp.status, "error");
      assert.equal(harness.store.get(manifest.registrationId)?.proof, null);
      clock += STAMP_RETRY_DELAY_MS;
      const retry = await post(harness.base, JSON.stringify(manifest));
      assert.equal(calls, 2);
      assert.deepEqual(retry.json.value.reportedTimestamp, { status: "pending" });
    } finally {
      await stop(harness);
    }
  });

  it("reports the outcome of the latest retry when it fails again", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    let calls = 0;
    const failing: StampFunction = async () => Promise.reject(new Error(`calendars down (attempt ${++calls})`));
    const harness = await startServer(failing, undefined, () => new Date(clock));
    try {
      const body = JSON.stringify(await manifestWith("00000000000000d7"));
      await post(harness.base, body);
      clock += STAMP_RETRY_DELAY_MS;
      const retry = await post(harness.base, body);
      assert.deepEqual(retry.json.value.reportedTimestamp, { status: "error", message: "calendars down (attempt 2)" });
    } finally {
      await stop(harness);
    }
  });
});

function calendarReplying(bytes: Uint8Array, delayMs = 0): typeof fetch {
  return (async () => {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return new Response(new Uint8Array(bytes));
  }) as unknown as typeof fetch;
}

function attestation(tagHex: string, payload: Uint8Array): Uint8Array {
  return concatBytes(Uint8Array.of(0x00), hexToBytes(tagHex), Uint8Array.of(payload.length), payload);
}

function pendingFor(uri: string): Uint8Array {
  const bytes = new TextEncoder().encode(uri);
  return attestation("83dfe30d2ef90c8e", concatBytes(Uint8Array.of(bytes.length), bytes));
}

describe("concurrent stamping", () => {
  it("stamps only once when two resubmissions retry at the same time", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    let calls = 0;
    const slowStamp: StampFunction = async (digest) => {
      calls += 1;
      if (calls === 1) throw new Error("calendars down");
      return (await stampDigest(digest, { calendars: [CALENDAR], fetch: calendarReplying(pendingAttestation(), 50) })).proof;
    };
    const harness = await startServer(slowStamp, undefined, () => new Date(clock));
    try {
      const body = JSON.stringify(await manifestWith("00000000000000d1"));
      await post(harness.base, body);
      clock += STAMP_RETRY_DELAY_MS;
      const [a, b] = await Promise.all([post(harness.base, body), post(harness.base, body)]);
      assert.equal(calls, 2);
      assert.deepEqual([a.status, b.status], [200, 200]);
    } finally {
      await stop(harness);
    }
  });

  it("stamps once when the first registration arrives twice at the same time", async () => {
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const gatedStamp: StampFunction = async (digest) => {
      calls += 1;
      await gate;
      return pendingStamp(digest);
    };
    const harness = await startServer(gatedStamp);
    try {
      const manifest = await manifestWith("00000000000000d4");
      const body = JSON.stringify(manifest);
      const first = post(harness.base, body);
      while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      const second = await post(harness.base, body);
      assert.equal(second.status, 200);
      assert.deepEqual(second.json.value.reportedTimestamp, STAMP_IN_PROGRESS);
      release();
      const created = await first;
      assert.equal(created.status, 201);
      assert.deepEqual(created.json.value.reportedTimestamp, { status: "pending" });
      assert.equal(calls, 1);
      assert.ok(harness.store.get(manifest.registrationId)?.proof);
    } finally {
      await stop(harness);
    }
  });

  it("reserves each periodic retry just before stamping it, not the whole batch", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const now = () => new Date(clock);
    const failing: StampFunction = async () => Promise.reject(new Error("calendars down"));
    const harness = await startServer(failing, undefined, now);
    try {
      const first = await manifestWith("00000000000000d5");
      const second = await manifestWith("00000000000000d6");
      await post(harness.base, JSON.stringify(first));
      await post(harness.base, JSON.stringify(second));
      clock += STAMP_RETRY_DELAY_MS;

      const stamped = new Map<string, number>();
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      let slowStarted = false;
      const slow: StampFunction = async (digest) => {
        const id = bytesToHex(digest);
        stamped.set(id, (stamped.get(id) ?? 0) + 1);
        slowStarted = true;
        await gate;
        return pendingStamp(digest);
      };
      const fast: StampFunction = async (digest) => {
        const id = bytesToHex(digest);
        stamped.set(id, (stamped.get(id) ?? 0) + 1);
        return pendingStamp(digest);
      };
      const slowRun = retryMissingTimestamps(harness.store, slow, now);
      while (!slowStarted) await new Promise((resolve) => setTimeout(resolve, 5));
      clock += 2 * STAMP_RETRY_DELAY_MS;
      await retryMissingTimestamps(harness.store, fast, now);
      release();
      await slowRun;

      const secondInLine = [first.registrationId, second.registrationId].sort()[1] as string;
      assert.equal(stamped.get(secondInLine), 1);
    } finally {
      await stop(harness);
    }
  });
});

describe("upgrade races", () => {
  it("never lets a slower upgrade overwrite a confirmed proof", async () => {
    const harness = await startServer();
    try {
      const manifest = await manifestWith("00000000000000d2");
      await post(harness.base, JSON.stringify(manifest));
      const height = Uint8Array.of(0xa0, 0x9f, 0x37);
      const block = concatBytes(Uint8Array.of(0x08), attestation("0588960d73d71901", height));
      const slowPending = upgradePendingTimestamps(harness.store, async (proof) =>
        (await upgradeOtsProof(proof, { calendars: [CALENDAR], fetch: calendarReplying(pendingFor("https://other.example"), 50) }))
          .proof,
      );
      const fastConfirmed = upgradePendingTimestamps(harness.store, async (proof) =>
        (await upgradeOtsProof(proof, { calendars: [CALENDAR], fetch: calendarReplying(block) })).proof,
      );
      assert.deepEqual(await Promise.all([slowPending, fastConfirmed]), [0, 1]);
      assert.deepEqual(harness.store.get(manifest.registrationId)?.timestamp, { status: "confirmed" });
    } finally {
      await stop(harness);
    }
  });
});
