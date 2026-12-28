// Guarda la API key. En disco solo queda cifrada con la contraseña del usuario
// (AES-GCM, clave derivada con PBKDF2). Descifrada vive nada más que en
// storage.session: memoria de Chrome, que se vacía al cerrar el navegador.
const ITERATIONS = 600000;
export const MIN_PASSWORD = 10;

const { local, session } = chrome.storage;
const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function deriveKey(password, salt, iterations) {
  const material = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

// `apiKey` es null si no hay key o si está bloqueada; `stored` dice si hay una cifrada.
export async function readVault() {
  const [{ vault }, { apiKey = null }] = await Promise.all([local.get('vault'), session.get('apiKey')]);
  return { apiKey, stored: !!vault };
}

// Sin contraseña no se escribe nada en disco.
export async function saveKey(apiKey, password) {
  if (password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, ITERATIONS);
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(apiKey));
    await local.set({ vault: { iterations: ITERATIONS, salt: encode(salt), iv: encode(iv), data: encode(data) } });
  } else {
    await local.remove('vault');
  }
  await session.set({ apiKey });
}

export async function unlock(password) {
  const { vault } = await local.get('vault');
  const key = await deriveKey(password, decode(vault.salt), vault.iterations);
  let data;
  try {
    data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(vault.iv) }, key, decode(vault.data));
  } catch {
    throw new Error('Esa contraseña no es correcta.');
  }
  await session.set({ apiKey: new TextDecoder().decode(data) });
}

export const lock = () => session.remove('apiKey');

export async function forgetKey() {
  await local.remove('vault');
  await session.remove('apiKey');
}

// La versión 0.1.0 guardaba la key sin cifrar: la saca del disco y la deja en memoria.
export async function migrate() {
  const { settings } = await local.get('settings');
  if (!settings || !('apiKey' in settings)) return;
  const { apiKey, ...rest } = settings;
  if (apiKey) await session.set({ apiKey });
  await local.set({ settings: rest });
}
