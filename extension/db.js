// Fotos y previews, guardadas en IndexedDB dentro del perfil de Chrome.
const MAX_PREVIEWS = 30;
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('probador', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('photos', { keyPath: 'id' });
      request.result.createObjectStore('previews', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

const all = (store) => run(store, 'readonly', (s) => s.getAll());
const remove = (store, id) => run(store, 'readwrite', (s) => s.delete(id));

// La foto principal es la de menor `order`.
export const getPhotos = async () => (await all('photos')).sort((a, b) => a.order - b.order);
export const savePhoto = (photo) => run('photos', 'readwrite', (s) => s.put(photo));
export const deletePhoto = (id) => remove('photos', id);

export const getPreviews = async () =>
  (await all('previews')).sort((a, b) => b.createdAt - a.createdAt);
export const deletePreview = (id) => remove('previews', id);

export async function savePreview(preview) {
  await run('previews', 'readwrite', (s) => s.put(preview));
  for (const old of (await getPreviews()).slice(MAX_PREVIEWS)) await deletePreview(old.id);
}

export async function clearAll() {
  await run('photos', 'readwrite', (s) => s.clear());
  await run('previews', 'readwrite', (s) => s.clear());
}
