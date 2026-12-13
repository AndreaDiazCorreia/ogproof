// Browser services shared by both screens. Everything runs on this device; the
// standalone build blocks all network access and says so in its head.
import type { Result } from "#contract";
import { fingerprintImage } from "#engine";
import { createTimestampVerifier } from "#registry";
import { APP_PROFILE } from "./config/app-config.ts";
import { createBlockHeaderLookup } from "./index/block-source.ts";
import { decodeImage } from "./device/image-decoder.ts";
import { createIndexClient } from "./index/index-client.ts";
import { createKeyLoader } from "./device/key-store.ts";
import type { QueryPhoto } from "./flows/verify-flow.ts";

export const standalone = document.querySelector('meta[name="ogproof-build"][content="standalone"]') !== null;

export const index = standalone ? null : createIndexClient({ fetch: (url, init) => fetch(url, init) });

export const verifyTimestamp = standalone
  ? null
  : createTimestampVerifier(createBlockHeaderLookup({ fetch: (url, init) => fetch(url, init) }));

export const loadKey = createKeyLoader(browserStorage());

/** Some sandboxes throw on the property access itself. */
export function browserStorage(): IDBFactory | undefined {
  try {
    return globalThis.indexedDB;
  } catch {
    return undefined;
  }
}

/** Decodes and fingerprints on this device; both screens show the same pixels they measure. */
export async function readPhoto(bytes: Uint8Array): Promise<Result<QueryPhoto>> {
  await paintStatus();
  const decoded = await decodeImage({ bytes });
  if (!decoded.ok) return decoded;
  const { image } = decoded.value;
  try {
    const fingerprints = fingerprintImage({ image, profile: APP_PROFILE });
    if (!fingerprints.ok) return fingerprints;
    return { ok: true, value: { image, fingerprints: fingerprints.value, jpegWithoutIcc: decoded.value.jpegWithoutIcc } };
  } catch {
    const message = "The image could not be processed. It may be too large for this device.";
    return { ok: false, error: { code: "invalid_image", message } };
  }
}

export function saveBundle(text: string, registrationId: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = `ogproof-bundle-${registrationId.slice(0, 12)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** Lets the working state paint before synchronous processing. */
function paintStatus(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}
