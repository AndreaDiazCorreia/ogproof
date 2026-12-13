import * as exifr from "exifr";

// Node loads the CommonJS entry while Vite uses the named ES module export.
const sidecar = exifr.sidecar ?? exifr.default.sidecar;

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function* boxes(bytes: Uint8Array) {
  const data = view(bytes);
  for (let offset = 0; offset < bytes.length;) {
    let size = data.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const header = size === 1 ? 16 : 8;
    if (size === 1) size = Number(data.getBigUint64(offset + 8));
    if (size === 0) size = bytes.length - offset;
    if (size < header || size > bytes.length - offset) throw new Error("Invalid HEIC box size.");
    yield { type, body: bytes.subarray(offset + header, offset + size) };
    offset += size;
  }
}

function find(bytes: Uint8Array, type: string) {
  for (const box of boxes(bytes)) if (box.type === type) return box.body;
  throw new Error(`Missing HEIC ${type} box.`);
}

// Property indices are one-based. An auxiliary image can carry a different color profile.
function primaryProperties(bytes: Uint8Array, primary: number): Set<number> {
  const map = view(bytes);
  const idSize = map.getUint8(0) === 0 ? 2 : 4;
  const wide = (map.getUint8(3) & 1) !== 0;
  const count = map.getUint32(4);
  let offset = 8;
  for (let i = 0; i < count; i++) {
    const id = idSize === 2 ? map.getUint16(offset) : map.getUint32(offset);
    offset += idSize;
    const entries = map.getUint8(offset++);
    if (id !== primary) {
      offset += entries * (wide ? 2 : 1);
      continue;
    }
    const indices = new Set<number>();
    for (let j = 0; j < entries; j++) {
      indices.add(wide ? map.getUint16(offset) & 0x7fff : map.getUint8(offset) & 0x7f);
      offset += wide ? 2 : 1;
    }
    return indices;
  }
  throw new Error("Missing HEIC primary image properties.");
}

export async function heicColorSpace(bytes: Uint8Array): Promise<"srgb" | "p3" | "unsupported"> {
  const meta = find(bytes, "meta").subarray(4);
  const item = view(find(meta, "pitm"));
  const primary = item.getUint8(0) === 0 ? item.getUint16(4) : item.getUint32(4);
  const properties = find(meta, "iprp");
  const indices = primaryProperties(find(properties, "ipma"), primary);
  let index = 0;
  let space: "srgb" | "p3" | "unsupported" = "srgb";
  for (const { type, body } of boxes(find(properties, "ipco"))) {
    index++;
    if (type !== "colr" || !indices.has(index)) continue;
    const kind = String.fromCharCode(...body.subarray(0, 4));
    if (kind === "prof" || kind === "rICC") {
      const tags = await sidecar(body.subarray(4), {}, "icc") as { ProfileDescription?: string };
      if (tags.ProfileDescription === "Display P3") return "p3";
      return /^sRGB\b/i.test(tags.ProfileDescription ?? "") ? "srgb" : "unsupported";
    }
    if (kind !== "nclx") return "unsupported";
    const primaries = view(body).getUint16(4);
    const transfer = view(body).getUint16(6);
    if (transfer === 13 && primaries === 12) space = "p3";
    else if (![1, 2].includes(primaries) || ![1, 2, 13].includes(transfer)) space = "unsupported";
  }
  return space;
}
