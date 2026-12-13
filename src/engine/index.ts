export { areaAverage, MAX_DIMENSION, MAX_PIXELS } from "./area-average.ts";
export type { Raster } from "./area-average.ts";
export { normalizeImage } from "./normalize.ts";
export type {
  DecodedImage,
  ExifOrientation,
  NormalizedImage,
  NormalizeImageInput,
} from "./normalize.ts";
export { createProfile, validateProfile } from "./profile.ts";
export { dHash64, hammingDistance } from "./dhash.ts";
export { fingerprintImage, fingerprintNormalizedImage } from "./fingerprint.ts";
export type { FingerprintNormalizedImageInput } from "./fingerprint.ts";
export { compareFingerprints, compareVisualOnly, inspectRegions, measureGlobalDistance } from "./compare.ts";
export type {
  RegionalInspection,
  RegionMeasurement,
  ThresholdCrossings,
  VisualComparisonInput,
} from "./compare.ts";
export { validateFingerprintSet, validatePolicy } from "./validate.ts";
