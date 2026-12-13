import exifr from "exifr";

export async function readIccProfile(bytes: Uint8Array): Promise<string | undefined> {
  const tags = await exifr.parse(bytes, { tiff: false, icc: true, exif: false, gps: false });
  return tags?.ProfileDescription;
}

// Display P3 and sRGB share a transfer curve. Lookup tables avoid exponentiation for every channel of each pixel.
const linear = Float64Array.from({ length: 256 }, (_, value) => {
  const x = value / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});
const encoded = Uint8ClampedArray.from({ length: 65536 }, (_, value) => {
  const x = value / 65535;
  return 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
});

function channel(x: number): number {
  return encoded[Math.round(Math.max(0, Math.min(1, x)) * 65535)]!;
}

export function displayP3ToSrgb(data: Uint8Array | Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const r = linear[data[i]!]!;
    const g = linear[data[i + 1]!]!;
    const b = linear[data[i + 2]!]!;
    data[i] = channel(1.22494 * r - 0.22494 * g);
    data[i + 1] = channel(-0.042057 * r + 1.042057 * g);
    data[i + 2] = channel(-0.019638 * r - 0.078636 * g + 1.098274 * b);
  }
}
