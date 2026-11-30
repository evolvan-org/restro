/**
 * Prepares a waste proof photo on the phone before upload (REST-102): HEIC → JPEG, downscaled to a
 * 1600 px long edge and re-encoded as JPEG, so a photo is a few hundred KB instead of several MB.
 */

const LONG_EDGE = 1600;
const QUALITY = 0.82;

const isHeic = (file: File): boolean =>
  /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);

async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch (error) {
    if (!isHeic(file)) throw error;
    // Safari decodes HEIC natively; other browsers need the converter.
    const { default: heic2any } = await import('heic2any');
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
    return createImageBitmap(Array.isArray(converted) ? converted[0]! : converted);
  }
}

export async function prepareWastePhoto(file: File): Promise<{ blob: Blob; url: string }> {
  if (!file.type.startsWith('image/') && !isHeic(file)) {
    throw new Error('Choose a photo (JPEG, PNG, WebP or HEIC).');
  }
  const bitmap = await decode(file);
  try {
    const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot prepare photos.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('Could not read the photo.'))),
        'image/jpeg',
        QUALITY,
      ),
    );
    return { blob, url: URL.createObjectURL(blob) };
  } finally {
    bitmap.close();
  }
}

/*
 * Hand-off from a "Log waste" menu elsewhere in the app to the quick-log screen: the photo is picked
 * inside the tap (so mobile browsers open the camera), then the flow continues at /waste/new.
 */
let pendingPhoto: File | null = null;

export function setPendingWastePhoto(file: File): void {
  pendingPhoto = file;
}

export function takePendingWastePhoto(): File | null {
  const file = pendingPhoto;
  pendingPhoto = null;
  return file;
}
