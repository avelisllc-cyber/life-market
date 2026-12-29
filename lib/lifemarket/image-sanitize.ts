// Validates and sanitizes lead photo uploads without third-party image libraries.
// JPEG: drops APP1 (EXIF/XMP), APP13 (IPTC) and COM segments.
// PNG: drops tEXt, zTXt, iTXt and eXIf chunks.
// GIF/WEBP: type-checked only; their metadata is NOT stripped.

export const LEAD_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

export type SanitizeImageResult =
  | { ok: true; bytes: Uint8Array; contentType: string; ext: string }
  | { ok: false; code: 'TOO_LARGE' | 'UNSUPPORTED_TYPE' | 'MALFORMED' };

const JPEG_DROP_MARKERS = new Set([0xe1, 0xed, 0xfe]);
const PNG_DROP_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf']);

function detectType(bytes: Uint8Array): { contentType: string; ext: string } | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { contentType: 'image/jpeg', ext: 'jpg' };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { contentType: 'image/png', ext: 'png' };
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return { contentType: 'image/gif', ext: 'gif' };
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return { contentType: 'image/webp', ext: 'webp' };
  return null;
}

function stripJpeg(bytes: Uint8Array): Uint8Array | null {
  const out: number[] = [0xff, 0xd8];
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    // Standalone markers (no length field).
    if (marker === 0xd9) {
      out.push(0xff, 0xd9);
      return Uint8Array.from(out);
    }
    if (marker === 0xda) {
      // Start of scan: copy entropy-coded data verbatim.
      for (let j = i; j < bytes.length; j++) out.push(bytes[j]);
      return Uint8Array.from(out);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(0xff, marker);
      i += 2;
      continue;
    }
    if (i + 4 > bytes.length) return null;
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    const end = i + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    if (!JPEG_DROP_MARKERS.has(marker)) {
      for (let j = i; j < end; j++) out.push(bytes[j]);
    }
    i = end;
  }
  return null;
}

function stripPng(bytes: Uint8Array): Uint8Array | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (signature.some((byte, index) => bytes[index] !== byte)) return null;
  const out: number[] = [...signature];
  const decoder = new TextDecoder('ascii');
  let i = 8;
  while (i + 8 <= bytes.length) {
    const length = ((bytes[i] << 24) >>> 0) + ((bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]);
    const type = decoder.decode(bytes.subarray(i + 4, i + 8));
    const end = i + 12 + length;
    if (end > bytes.length) return null;
    if (!PNG_DROP_CHUNKS.has(type)) {
      for (let j = i; j < end; j++) out.push(bytes[j]);
    }
    i = end;
    if (type === 'IEND') break;
  }
  return Uint8Array.from(out);
}

/** Checks the file's real type from its bytes (not the client-supplied MIME) and strips metadata where supported. */
export async function sanitizeImageUpload(file: File): Promise<SanitizeImageResult> {
  if (file.size === 0 || file.size > LEAD_PHOTO_MAX_BYTES) return { ok: false, code: 'TOO_LARGE' };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectType(bytes);
  if (!detected) return { ok: false, code: 'UNSUPPORTED_TYPE' };

  let cleaned: Uint8Array | null = bytes;
  if (detected.contentType === 'image/jpeg') cleaned = stripJpeg(bytes);
  else if (detected.contentType === 'image/png') cleaned = stripPng(bytes);
  if (!cleaned) return { ok: false, code: 'MALFORMED' };

  return { ok: true, bytes: cleaned, contentType: detected.contentType, ext: detected.ext };
}
