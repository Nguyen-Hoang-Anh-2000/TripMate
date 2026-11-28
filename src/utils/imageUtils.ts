/**
 * Image compression and downscaling utility for client-side uploads.
 * Guarantees that photos (camera shots, receipts, trip covers) never exceed
 * Firestore 1MiB document limits or trigger Express 413 Payload Too Large errors.
 */

const MAX_COMPRESSED_DATAURL_CHARS = 700_000;

function renderScaledToJpeg(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  initialQuality: number
): string {
  let width = Math.max(1, srcWidth);
  let height = Math.max(1, srcHeight);

  if (width > maxDimension || height > maxDimension) {
    if (width > height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  let currentWidth = Math.max(1, width);
  let currentHeight = Math.max(1, height);
  let currentQuality = initialQuality;

  for (let pass = 0; pass < 5; pass++) {
    const canvas = document.createElement('canvas');
    canvas.width = currentWidth;
    canvas.height = currentHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to create canvas context');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, currentWidth, currentHeight);
    ctx.drawImage(source, 0, 0, currentWidth, currentHeight);

    let dataUrl = canvas.toDataURL('image/jpeg', currentQuality);
    while (dataUrl.length > MAX_COMPRESSED_DATAURL_CHARS && currentQuality > 0.4) {
      currentQuality = Math.max(0.4, currentQuality - 0.12);
      dataUrl = canvas.toDataURL('image/jpeg', currentQuality);
    }
    if (dataUrl.length <= MAX_COMPRESSED_DATAURL_CHARS || pass === 4) {
      return dataUrl;
    }
    currentWidth = Math.max(320, Math.round(currentWidth * 0.75));
    currentHeight = Math.max(320, Math.round(currentHeight * 0.75));
  }

  throw new Error('Failed to compress image within size budget');
}

function loadImageElement(
  input: File | string,
  onReady: (img: HTMLImageElement, cleanup: () => void) => void,
  onError: (err: Error) => void,
  loadErrMsg: string
) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  let objectUrl: string | null = null;

  const cleanup = () => {
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
      objectUrl = null;
    }
  };

  img.onload = () => {
    try {
      onReady(img, cleanup);
    } catch (err) {
      cleanup();
      onError(err instanceof Error ? err : new Error(loadErrMsg));
    }
  };

  img.onerror = () => {
    cleanup();
    onError(new Error(loadErrMsg));
  };

  if (typeof input === 'string') {
    img.src = input;
    return;
  }

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    objectUrl = URL.createObjectURL(input);
    img.src = objectUrl;
    return;
  }

  const reader = new FileReader();
  reader.onload = (e) => {
    img.src = e.target?.result as string;
  };
  reader.onerror = () => {
    onError(new Error('Failed reading file input'));
  };
  reader.readAsDataURL(input);
}

export async function compressImage(
  input: File | string,
  maxDimension = 1200,
  quality = 0.75
): Promise<string> {
  if (typeof input !== 'string' && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(input, {
        resizeWidth: Math.round(maxDimension * 1.5),
        resizeQuality: 'high',
      } as ImageBitmapOptions);
      try {
        return renderScaledToJpeg(bitmap, bitmap.width, bitmap.height, maxDimension, quality);
      } finally {
        if (typeof bitmap.close === 'function') bitmap.close();
      }
    } catch {
      // Fallback to HTMLImageElement + ObjectURL path
    }
  }

  return new Promise((resolve, reject) => {
    loadImageElement(
      input,
      (img, cleanup) => {
        try {
          const dataUrl = renderScaledToJpeg(img, img.width, img.height, maxDimension, quality);
          cleanup();
          resolve(dataUrl);
        } catch (err) {
          cleanup();
          reject(err);
        }
      },
      reject,
      'Failed to load image for compression'
    );
  });
}

/**
 * Square-crops and compresses a user/member avatar image so it stays compact
 * (<= 55,000 chars) for Firestore storage and renders crisply across Banner, Navbar & Expenses.
 */
export async function compressAvatarImage(
  input: File | string,
  size = 160,
  initialQuality = 0.82
): Promise<string> {
  return new Promise((resolve, reject) => {
    loadImageElement(
      input,
      (img, cleanup) => {
        try {
          const minSide = Math.min(img.width, img.height);
          const sx = Math.max(0, Math.floor((img.width - minSide) / 2));
          const sy = Math.max(0, Math.floor((img.height - minSide) / 2));

          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            cleanup();
            return reject(new Error('Failed to create canvas context'));
          }

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, size, size);
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

          let quality = initialQuality;
          let dataUrl = canvas.toDataURL('image/jpeg', quality);
          while (dataUrl.length > 55000 && quality > 0.35) {
            quality -= 0.12;
            dataUrl = canvas.toDataURL('image/jpeg', quality);
          }
          cleanup();
          resolve(dataUrl);
        } catch (err) {
          cleanup();
          reject(err);
        }
      },
      reject,
      'Failed to load avatar image'
    );
  });
}



