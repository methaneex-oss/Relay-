import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENTS,
  validateImageAttachments,
} from '../core/attachments';
import type { ImageAttachment } from '../core/types';

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error(`Unable to read image "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export async function processImageFilesForComposer(
  files: FileList | File[],
  existing: ImageAttachment[]
): Promise<{ attachments: ImageAttachment[]; error: string | null }> {
  const fileArr = Array.from(files);
  if (fileArr.length === 0) {
    return { attachments: existing, error: null };
  }
  if (existing.length + fileArr.length > MAX_IMAGE_ATTACHMENTS) {
    return {
      attachments: existing,
      error: `Attach at most ${MAX_IMAGE_ATTACHMENTS} screenshots per message.`,
    };
  }

  const incoming: ImageAttachment[] = [];
  for (let i = 0; i < fileArr.length; i++) {
    const file = fileArr[i];
    const mime = file.type.toLowerCase();
    if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime)) {
      return {
        attachments: existing,
        error: `Unsupported file "${file.name}". Use PNG, JPEG, WebP, or GIF images.`,
      };
    }
    if (file.size > MAX_IMAGE_ATTACHMENT_BYTES) {
      return {
        attachments: existing,
        error: `"${file.name}" exceeds the 3 MB image limit.`,
      };
    }
    const base64Data = await readFileAsBase64(file);
    incoming.push({
      id: `img_${Date.now()}_${i}`,
      name: file.name || `screenshot_${existing.length + i + 1}.png`,
      mimeType: mime as ImageAttachment['mimeType'],
      base64Data,
      sizeBytes: file.size,
    });
  }

  const combined = [...existing, ...incoming];
  const checked = validateImageAttachments(combined);
  if (!checked.ok) {
    return { attachments: existing, error: checked.error };
  }
  return { attachments: checked.attachments, error: null };
}

export function formatAttachmentBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
