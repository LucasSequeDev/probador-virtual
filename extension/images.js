const MAX_SIDE = 1536;

// Achica y pasa a JPEG. Al redibujar también se pierden los metadatos (GPS, cámara).
export async function normalizeImage(blob) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // los PNG transparentes quedarían negros en JPEG
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { blob: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 }), width, height };
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(data, type) {
  return new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type });
}

async function download(url, tabId) {
  if (/^(https?|data):/.test(url)) {
    try {
      const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(20000) });
      if (response.ok) return await normalizeImage(await response.blob());
    } catch {
      // Probamos desde la página.
    }
  }
  const reply = await chrome.tabs.sendMessage(tabId, { type: 'fetch-image', url }, { frameId: 0 });
  if (!reply) throw new Error('fetch-image');
  return normalizeImage(await (await fetch(reply.dataUrl)).blob());
}

export async function loadProductImage(urls, tabId) {
  for (const url of urls) {
    try {
      const image = await download(url, tabId);
      if (Math.min(image.width, image.height) >= 100) return image;
    } catch (error) {
      console.warn('No se pudo cargar', url, error);
    }
  }
  throw new Error('No pude descargar la imagen del producto. Probá con otra foto de la misma tienda.');
}
