import type { Result, VerifiedReference } from "#contract";
import { fingerprintImage, inspectRegions } from "#engine";
import type { DecodedImage, RegionalInspection } from "#engine";
import { displayP3ToSrgb } from "../../image/color.ts";
import { APP_POLICY, APP_PROFILE } from "../config/app-config.ts";

/** A local diagnostic for exports with a missing ICC profile. Search always uses the original pixels. */
export function inspectDisplayP3(image: DecodedImage, reference: VerifiedReference): Result<RegionalInspection> {
  try {
    const data = new Uint8ClampedArray(image.data);
    displayP3ToSrgb(data);
    const query = fingerprintImage({ image: { ...image, data }, profile: APP_PROFILE });
    if (!query.ok) return query;
    return inspectRegions({ query: query.value, reference, policy: APP_POLICY });
  } catch {
    return { ok: false, error: { code: "invalid_image", message: "Could not process the Display P3 preview." } };
  }
}
