import * as db from './db.js';
import { MODELS, checkKey, generateTryOn } from './gemini.js';
import { loadProductImage, normalizeImage } from './images.js';
import { MIN_PASSWORD, forgetKey, lock, migrate, readVault, saveKey, unlock } from './vault.js';

const MAX_PHOTOS = 4;
const $ = (selector) => document.querySelector(selector);
// La pestaña de bienvenida usa esta misma página, pero no atiende pedidos.
const isSetupTab = new URLSearchParams(location.search).has('setup');
const channel = new BroadcastChannel('probador');

let settings = { model: MODELS[0].id, size: '1K' };
let vault = { apiKey: null, stored: false };
let editingKey = false;
let current = null; // lo que se ve en el probador
const running = new Set(); // imágenes que se están generando

// --- Utilidades ---

const urls = new Map(); // un object URL por blob, agrupados por sección
function blobUrl(group, blob) {
  const url = URL.createObjectURL(blob);
  urls.set(group, [...(urls.get(group) ?? []), url]);
  return url;
}
function freeUrls(group) {
  for (const url of urls.get(group) ?? []) URL.revokeObjectURL(url);
  urls.delete(group);
}

function element(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function show(view) {
  for (const section of document.querySelectorAll('main > section')) section.hidden = section.id !== view;
  for (const button of document.querySelectorAll('nav button')) {
    button.toggleAttribute('aria-current', button.dataset.view === view);
  }
  scrollTo(0, 0);
}

const modelInfo = () => MODELS.find((m) => m.id === settings.model) ?? MODELS[0];
const formatPrice = (usd) => `US$ ${usd.toLocaleString('es-AR', { maximumFractionDigits: 3 })}`;

// --- Probador ---

function renderCurrent() {
  $('#empty').hidden = !!current;
  $('#current').hidden = !current;
  if (!current) return;
  freeUrls('current');
  const { result, error, action, loading, productBlob, title, pageUrl } = current;

  $('#loading').hidden = !loading;
  $('#result-link').hidden = $('#download').hidden = loading || !result;
  if (result && !loading) {
    const url = blobUrl('current', result);
    $('#result').src = $('#result-link').href = $('#download').href = url;
    $('#download').download = `preview.${result.type === 'image/png' ? 'png' : 'jpg'}`;
  }

  $('#problem').hidden = loading || !error;
  $('#problem p').textContent = error ?? '';
  const fix = $('#problem button');
  fix.hidden = !action;
  if (action) {
    fix.textContent = action === 'profile' ? 'Cargar mis fotos' : 'Ir a Ajustes';
    fix.onclick = () => show(action);
  }

  const thumb = $('#product img');
  thumb.hidden = !productBlob;
  if (productBlob) thumb.src = blobUrl('current', productBlob);
  const link = $('#product a');
  link.textContent = title || 'Producto';
  if (/^https?:/.test(pageUrl ?? '')) link.href = pageUrl;
  else link.removeAttribute('href');

  $('#generate').disabled = loading;
  $('#generate').textContent = result ? 'Generar otra' : 'Generar';
  $('#generate').hidden = !productBlob && !current.request?.image;
  $('#cost').textContent = `Cada preview cuesta unos ${formatPrice(modelInfo().price[settings.size])} en tu cuenta de Google.`;
}

async function renderHistory() {
  const previews = await db.getPreviews();
  freeUrls('history');
  $('#history-block').hidden = !previews.length;
  $('#history').replaceChildren(...previews.map((preview) => element('li', {},
    element('button', {
      type: 'button',
      className: 'open',
      onclick: () => {
        current = { ...preview, loading: false };
        $('#note').value = preview.note ?? '';
        renderCurrent();
        scrollTo(0, 0);
      },
    }, element('img', { src: blobUrl('history', preview.result), alt: preview.title || 'Preview anterior' })),
    element('button', {
      type: 'button',
      className: 'remove',
      textContent: '×',
      ariaLabel: 'Borrar preview',
      onclick: async () => {
        await db.deletePreview(preview.id);
        if (current?.id === preview.id) {
          current = null;
          renderCurrent();
        }
        renderHistory();
      },
    }),
  )));
}

async function generate() {
  const job = current;
  const jobKey = job.productKey;
  if (running.has(jobKey)) return;
  running.add(jobKey);
  const note = $('#note').value.trim();
  Object.assign(job, { loading: true, error: null, action: null });
  renderCurrent();

  try {
    job.productBlob ??= (await loadProductImage(job.request.image.urls, job.request.tabId)).blob;
    if (current === job) renderCurrent();

    const photos = await db.getPhotos();
    if (!photos.length) throw new Error('Primero cargá al menos una foto tuya.', { cause: 'profile' });
    if (!vault.apiKey) {
      throw new Error(vault.stored ? 'Tu API key está bloqueada.' : 'Falta tu API key de Gemini.', { cause: 'settings' });
    }

    const result = await generateTryOn({
      key: vault.apiKey,
      model: settings.model,
      size: settings.size,
      photos,
      productImage: job.productBlob,
      product: job.product,
      note,
    });
    Object.assign(job, { result, id: crypto.randomUUID(), createdAt: Date.now(), note });
    const { id, createdAt, productBlob, productKey, product, title, pageUrl } = job;
    await db.savePreview({ id, createdAt, result, note, productBlob, productKey, product, title, pageUrl });
    renderHistory();
  } catch (error) {
    job.error = error.message;
    job.action = typeof error.cause === 'string' && $(`#${error.cause}`) ? error.cause : null;
  } finally {
    running.delete(jobKey);
    job.loading = false;
    if (current === job) renderCurrent();
  }
}

function startRequest(request) {
  show('fitting');
  const { image, pageTitle = '', pageUrl, tabId } = request;
  if (image && current?.loading && current.productKey === image.urls[0]) return;
  $('#note').value = '';
  current = {
    request: { image, tabId },
    productKey: image?.urls[0],
    product: [image?.alt, pageTitle].filter(Boolean).join(' | ').slice(0, 300),
    title: image?.alt || pageTitle,
    pageUrl,
    loading: false,
  };
  if (image) return generate();
  current.error = 'No encontré ninguna imagen ahí. Hacé clic derecho justo sobre la foto del producto.';
  renderCurrent();
}

async function listenForRequests() {
  const { id } = await chrome.windows.getCurrent();
  const key = `request:${id}`;
  const take = (request) => {
    if (!request) return;
    chrome.storage.session.remove(key);
    startRequest(request);
  };
  chrome.storage.session.onChanged.addListener((changes) => take(changes[key]?.newValue));
  take((await chrome.storage.session.get(key))[key]);
}

// --- Mis fotos ---

async function renderPhotos() {
  const photos = await db.getPhotos();
  freeUrls('photos');
  $('#add-photo').hidden = photos.length >= MAX_PHOTOS;
  $('#photos').replaceChildren(...photos.map((photo, index) => element('li', {},
    element('img', { src: blobUrl('photos', photo.blob), alt: `Foto ${index + 1}` }),
    element('button', {
      type: 'button',
      className: 'remove',
      textContent: '×',
      ariaLabel: `Borrar foto ${index + 1}`,
      onclick: async () => { await db.deletePhoto(photo.id); photosChanged(); },
    }),
    index === 0
      ? element('span', { className: 'badge', textContent: 'Principal' })
      : element('button', {
        type: 'button',
        className: 'secondary main',
        textContent: 'Usar como principal',
        onclick: async () => {
          await db.savePhoto({ ...photo, order: photos[0].order - 1 });
          photosChanged();
        },
      }),
  )));
}

function photosChanged() {
  channel.postMessage('photos');
  return renderPhotos();
}

async function addPhotos(event) {
  const files = [...event.target.files];
  event.target.value = '';
  const existing = await db.getPhotos();
  const free = MAX_PHOTOS - existing.length;
  let order = (existing.at(-1)?.order ?? 0) + 1;
  const failed = [];
  for (const file of files.slice(0, free)) {
    try {
      await db.savePhoto({ id: crypto.randomUUID(), order: order++, ...(await normalizeImage(file)) });
    } catch (error) {
      console.warn(error);
      failed.push(file.name);
    }
  }
  const messages = [];
  if (failed.length) messages.push(`No pude abrir ${failed.join(', ')}. Usá JPG, PNG o WebP (Chrome no abre HEIC).`);
  if (files.length > free) messages.push(`El máximo es ${MAX_PHOTOS} fotos, así que no agregué las que sobraban.`);
  $('#photo-error').textContent = messages.join(' ');
  $('#photo-error').hidden = !messages.length;
  photosChanged();
}

// --- Ajustes ---

function renderSizes() {
  const { price } = MODELS.find((m) => m.id === $('#model').value);
  $('#size').replaceChildren(...Object.entries(price).map(([size, usd]) =>
    new Option(`${size}, unos ${formatPrice(usd)} por preview`, size)));
}

function renderSettings() {
  $('#model').value = modelInfo().id;
  renderSizes();
  $('#size').value = settings.size;
}

async function saveSettings() {
  settings = { model: $('#model').value, size: $('#size').value };
  await chrome.storage.local.set({ settings });
  renderCurrent();
}

// La key nunca vuelve a mostrarse entera: alcanza con el final para reconocerla.
function renderKey() {
  const { apiKey, stored } = vault;
  $('#unlock-form').hidden = !stored || !!apiKey || editingKey;
  $('#key-ready').hidden = !apiKey || editingKey;
  $('#key-form').hidden = !editingKey && (stored || !!apiKey);
  $('#lock').textContent = stored ? 'Bloquear' : 'Quitar key';
  $('#key-summary').textContent = apiKey
    ? `Key activa, termina en ${apiKey.slice(-4)}. ${stored
      ? 'Está guardada con cifrado.'
      : 'No está guardada: se borra cuando cierres Chrome. Para conservarla, cargala con una contraseña.'}`
    : '';
}

async function refreshKey() {
  vault = await readVault();
  renderKey();
}

function settingsStatus(text, bad = false) {
  const status = $('#settings-status');
  status.hidden = !text;
  status.textContent = text;
  status.classList.toggle('bad', bad);
}

async function submitKey(event) {
  event.preventDefault();
  const button = event.submitter;
  const apiKey = $('#key').value.trim();
  const password = $('#password').value;
  if (password && password.length < MIN_PASSWORD) {
    return settingsStatus(`La contraseña tiene que tener al menos ${MIN_PASSWORD} caracteres.`, true);
  }
  button.disabled = true;
  settingsStatus('Probando la key…');
  let message;
  let bad = false;
  try {
    const available = await checkKey(apiKey, settings.model);
    message = available
      ? 'Listo: la key funciona. La facturación se confirma recién con la primera preview.'
      : 'La key funciona, pero no tiene acceso a ese modelo. Elegí otro.';
    bad = !available;
  } catch (error) {
    settingsStatus(`No guardé la key. ${error.message}`, true);
    button.disabled = false;
    return;
  }
  await saveKey(apiKey, password);
  event.target.reset();
  button.disabled = false;
  editingKey = false;
  await refreshKey();
  settingsStatus(message, bad);
}

async function submitUnlock(event) {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    await unlock($('#unlock-password').value);
  } catch (error) {
    return settingsStatus(error.message, true);
  } finally {
    event.target.reset();
    button.disabled = false;
  }
  settingsStatus('');
  await refreshKey();
  // Si había una preview esperando la key, seguimos con ella.
  if (current?.action === 'settings') {
    show('fitting');
    generate();
  }
}

async function wipe() {
  if (!confirm('¿Borrar todas tus fotos, previews y la API key de este navegador?')) return;
  await db.clearAll();
  await chrome.storage.local.clear();
  await forgetKey();
  channel.postMessage('wipe');
  location.reload();
}

// --- Inicio ---

for (const button of document.querySelectorAll('nav button')) button.onclick = () => show(button.dataset.view);
$('#generate').onclick = generate;
$('#add-photo input').onchange = addPhotos;
$('#model').append(...MODELS.map((m) => new Option(m.name, m.id)));
$('#model').onchange = () => { renderSizes(); saveSettings(); };
$('#size').onchange = saveSettings;
$('#key-form').onsubmit = submitKey;
$('#unlock-form').onsubmit = submitUnlock;
$('#lock').onclick = lock;
$('#reset-key').onclick = forgetKey;
$('#change-key').onclick = () => {
  editingKey = true;
  settingsStatus('');
  renderKey();
};
$('#wipe').onclick = wipe;
$('#show-button').onchange = (event) => chrome.storage.sync.set({ showButton: event.target.checked });

channel.onmessage = ({ data }) => (data === 'wipe' ? location.reload() : renderPhotos());
chrome.storage.local.onChanged.addListener((changes) => {
  if (changes.vault) refreshKey();
  if (!changes.settings?.newValue) return;
  settings = changes.settings.newValue;
  renderSettings();
  renderCurrent();
});

chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.apiKey) refreshKey();
});

await migrate();
settings = { ...settings, ...(await chrome.storage.local.get('settings')).settings };
$('#show-button').checked = (await chrome.storage.sync.get({ showButton: true })).showButton;
renderSettings();
renderCurrent();
await Promise.all([refreshKey(), renderPhotos(), renderHistory()]);
show(isSetupTab || !(await db.getPhotos()).length ? 'profile' : vault.apiKey ? 'fitting' : 'settings');
if (!isSetupTab) await listenForRequests();
