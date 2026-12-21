export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export interface ImageAttachmentInput {
  id?: string;
  name?: string;
  mimeType: string;
  base64Data: string;
  sizeBytes?: number;
}

export interface ValidatedImageAttachment {
  id: string;
  name: string;
  mimeType: AllowedImageMimeType;
  base64Data: string;
  sizeBytes: number;
}

export const MAX_IMAGE_ATTACHMENTS = 3;
export const MAX_IMAGE_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 MB

export function validateImageAttachments(
  rawList: unknown
): { ok: true; attachments: ValidatedImageAttachment[] } | { ok: false; error: string } {
  if (rawList === undefined || rawList === null) {
    return { ok: true, attachments: [] };
  }
  if (!Array.isArray(rawList)) {
    return { ok: false, error: 'Attachments must be an array.' };
  }
  if (rawList.length > MAX_IMAGE_ATTACHMENTS) {
    return { ok: false, error: `Attach at most ${MAX_IMAGE_ATTACHMENTS} images per message.` };
  }

  const out: ValidatedImageAttachment[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i] as Partial<ImageAttachmentInput> | null;
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Invalid attachment at index ${i}.` };
    }
    const mime = String(item.mimeType || '').trim().toLowerCase();
    if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime)) {
      return {
        ok: false,
        error: `Unsupported image type "${mime || 'unknown'}". Use PNG, JPEG, WebP, or GIF.`,
      };
    }

    let rawB64 = String(item.base64Data || '').trim();
    const dataPrefixMatch = rawB64.match(/^data:([^;]+);base64,(.+)$/i);
    if (dataPrefixMatch) {
      rawB64 = dataPrefixMatch[2];
    }
    rawB64 = rawB64.replace(/\s+/g, '');
    if (!rawB64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawB64)) {
      return { ok: false, error: `Invalid base64 image data for "${item.name || `image_${i + 1}`}".` };
    }

    const approxBytes = Math.floor((rawB64.length * 3) / 4);
    if (approxBytes <= 0 || approxBytes > MAX_IMAGE_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: `Image "${item.name || `image_${i + 1}`}" exceeds the 3 MB limit.`,
      };
    }

    const safeName =
      String(item.name || `screenshot_${i + 1}.png`)
        .replace(/[^A-Za-z0-9._-]+/g, '_')
        .slice(0, 64) || `screenshot_${i + 1}.png`;

    out.push({
      id: String(item.id || `img_${i + 1}`).replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 32) || `img_${i + 1}`,
      name: safeName,
      mimeType: mime as AllowedImageMimeType,
      base64Data: rawB64,
      sizeBytes: approxBytes,
    });
  }

  return { ok: true, attachments: out };
}
