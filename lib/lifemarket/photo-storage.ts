// Photos are kept in private storage buckets. The database holds only the file
// path. This file has no imports, so the app, the move script and the tests can
// all load it.

export const CHAT_PHOTO_BUCKET = 'booking-chat-photos';
export const PORTFOLIO_PHOTO_BUCKET = 'pro-portfolio-photos';
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export const PHOTO_ACCEPT = Object.keys(EXTENSIONS).join(',');
export const PHOTO_TYPE_MESSAGE = 'Only JPEG, PNG, WEBP or GIF photos can be added.';
export const PHOTO_SIZE_MESSAGE = 'Images must be 5 MB or smaller.';

export function extensionFor(mimeType: string): string | null {
  return Object.hasOwn(EXTENSIONS, mimeType) ? EXTENSIONS[mimeType] : null;
}

/** A photo saved as text ("data:image/...;base64,..."), or null for anything else. */
export function decodeDataUrl(value: unknown): { bytes: Uint8Array<ArrayBuffer>; mimeType: string } | null {
  if (typeof value !== 'string' || !value.startsWith('data:')) return null;
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/\s]+={0,2})$/.exec(value);
  if (!match) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return { bytes, mimeType: match[1].toLowerCase() };
  } catch {
    return null;
  }
}

/** Decodes a newly picked photo and checks the limits of the buckets. */
export function readPhotoForUpload(value: unknown):
  | { ok: true; bytes: Uint8Array<ArrayBuffer>; mimeType: string; extension: string }
  | { ok: false; error: string } {
  const photo = decodeDataUrl(value);
  if (!photo) return { ok: false, error: 'Could not read this image. Please try another file.' };
  const extension = extensionFor(photo.mimeType);
  if (!extension) return { ok: false, error: PHOTO_TYPE_MESSAGE };
  if (photo.bytes.length > MAX_PHOTO_BYTES) return { ok: false, error: PHOTO_SIZE_MESSAGE };
  return { ok: true, ...photo, extension };
}

export function chatPhotoPath(bookingId: string, folder: string, index: number, extension: string): string {
  return `bookings/${bookingId}/${folder}/${index}.${extension}`;
}

interface UploadClient {
  storage: {
    from(bucket: string): {
      upload(path: string, body: Blob, options: { contentType: string; upsert: boolean }):
        PromiseLike<{ error: { message: string; statusCode?: string } | null }>;
    };
  };
}

/**
 * Uploads a photo and returns an error text, or null. A file that is already at
 * this path counts as uploaded, so a retry does not fail.
 */
export async function uploadPrivatePhoto(
  client: UploadClient,
  bucket: string,
  path: string,
  bytes: Uint8Array<ArrayBuffer>,
  mimeType: string,
): Promise<string | null> {
  const { error } = await client.storage.from(bucket)
    .upload(path, new Blob([bytes], { type: mimeType }), { contentType: mimeType, upsert: false });
  if (!error || error.statusCode === '409' || /already exists/i.test(error.message)) return null;
  return error.message;
}

interface Attachment {
  id: string;
  dataUrl: string;
  fileName: string;
  mimeType: string;
  path?: string;
}

/** A stored attachment has a path and no data. Screens expect `dataUrl` to be a string. */
export function normalizeAttachments(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Partial<Attachment> => Boolean(item) && typeof item === 'object')
    .map((item) => ({ ...item, dataUrl: typeof item.dataUrl === 'string' ? item.dataUrl : '' }) as Attachment);
}

export function normalizePortfolio<T extends { imageDataUrl?: string }>(
  value: readonly T[] | null | undefined,
): Array<T & { imageDataUrl: string }> {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => Boolean(item) && typeof item === 'object')
    .map((item) => ({ ...item, imageDataUrl: item.imageDataUrl ?? '' }));
}
