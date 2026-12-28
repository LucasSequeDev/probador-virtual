// Muestra el botón "Probármelo" sobre las imágenes de la página.
// No tiene acceso a las fotos ni a la API key.
(() => {
  const MIN_SIZE = 140;
  const host = document.createElement('div');
  host.style.cssText =
    'all:initial;position:fixed;z-index:2147483647;top:0;left:0;display:none';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      button {
        font: 600 13px/1 system-ui, sans-serif; color: #1b2230; background: #f4c531;
        border: 0; border-radius: 6px; padding: 10px 12px; cursor: pointer;
        box-shadow: 0 1px 2px #0005, 0 4px 14px #0003; white-space: nowrap;
      }
      button:hover { background: #ffd34a; }
      button:focus-visible { outline: 3px solid #1b2230; outline-offset: 2px; }
      button:disabled { cursor: default; }
    </style>
    <button type="button">Probármelo</button>`;
  const button = root.querySelector('button');

  let enabled = true;
  let target = null;
  let contextTarget = null;
  let pointer = null;
  let resetTimer;

  chrome.storage.sync.get({ showButton: true }).then((v) => { enabled = v.showButton; });
  chrome.storage.sync.onChanged.addListener((changes) => {
    if (!changes.showButton) return;
    enabled = changes.showButton.newValue !== false;
    if (!enabled) hide();
  });

  function hide() {
    target = null;
    host.style.display = 'none';
  }

  function elementsAt(scope, x, y) {
    return scope.elementsFromPoint(x, y).flatMap((el) =>
      el.shadowRoot && el.shadowRoot !== scope
        ? [...elementsAt(el.shadowRoot, x, y).filter((inner) => inner !== el), el]
        : [el]);
  }

  function backgroundUrl(style) {
    const match = style.backgroundImage.match(/url\((["']?)(.*?)\1\)/);
    return match ? match[2] : null;
  }

  function isOpaque(style) {
    const match = style.backgroundColor.match(/^rgba?\(([^)]+)\)/);
    if (!match) return false;
    const parts = match[1].split(/[\s,/]+/);
    return parts.length < 4 || parseFloat(parts[3]) > 0.5;
  }

  // Muchas tiendas ponen capas transparentes sobre la foto, así que buscamos
  // la primera imagen debajo del puntero hasta encontrar algo opaco.
  function imageAt(x, y) {
    for (const el of elementsAt(document, x, y)) {
      if (el === host) continue;
      const box = el.getBoundingClientRect();
      const big = box.width >= MIN_SIZE && box.height >= MIN_SIZE;
      if (el instanceof HTMLImageElement) {
        if (big && (el.currentSrc || el.src)) return el;
        continue;
      }
      const style = getComputedStyle(el);
      if (big && el !== document.body && el !== document.documentElement && backgroundUrl(style)) {
        return el;
      }
      if (isOpaque(style)) return null;
    }
    return null;
  }

  function largestFromSrcset(img) {
    const sets = [img.srcset];
    if (img.parentElement instanceof HTMLPictureElement) {
      for (const source of img.parentElement.querySelectorAll('source')) {
        if (!source.media || matchMedia(source.media).matches) sets.push(source.srcset);
      }
    }
    let best = null;
    for (const set of sets) {
      for (const [, url, width] of (set || '').matchAll(/(\S+)\s+(\d+)w/g)) {
        const w = Number(width);
        // Más de 2000 px no mejora la preview y solo demora la descarga.
        if (w <= 2000 && (!best || w > best.w)) best = { url, w };
      }
    }
    return best && best.w > img.naturalWidth ? best.url : null;
  }

  function describe(el) {
    const urls = el instanceof HTMLImageElement
      ? [largestFromSrcset(el), el.currentSrc || el.src]
      : [backgroundUrl(getComputedStyle(el))];
    return {
      urls: [...new Set(urls.filter(Boolean).map((u) => new URL(u, document.baseURI).href))],
      alt: (el.alt || el.getAttribute('aria-label') || '').slice(0, 200),
    };
  }

  function place(el) {
    const box = el.getBoundingClientRect();
    host.style.display = 'block';
    host.style.left = `${Math.max(box.left, 0) + 10}px`;
    host.style.top = `${Math.max(box.top, 0) + 10}px`;
  }

  function update() {
    const { x, y, path } = pointer;
    pointer = null;
    if (!chrome.runtime?.id) return destroy();
    if (!enabled || path) return;
    const found = imageAt(x, y);
    if (!found) return hide();
    if (!host.isConnected) document.documentElement.append(host);
    if (found !== target) {
      clearTimeout(resetTimer);
      resetButton();
    }
    target = found;
    place(found);
  }

  function onMove(event) {
    const pending = pointer !== null;
    pointer = { x: event.clientX, y: event.clientY, path: event.composedPath().includes(host) };
    if (!pending) requestAnimationFrame(update);
  }

  function onContextMenu(event) {
    contextTarget = imageAt(event.clientX, event.clientY);
  }

  function resetButton() {
    button.textContent = 'Probármelo';
    button.disabled = false;
  }

  // Si la extensión se recarga, este script queda huérfano.
  function destroy() {
    host.remove();
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('contextmenu', onContextMenu, true);
    removeEventListener('scroll', hide, true);
  }

  button.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    // Cada preview cuesta plata: ignorar clicks simulados por la página.
    if (!event.isTrusted || !target) return;
    if (!chrome.runtime?.id) return destroy();
    button.disabled = true;
    const reply = await chrome.runtime
      .sendMessage({ type: 'try-on', image: describe(target) })
      .catch(() => null);
    button.textContent = reply?.ok ? 'Mirá el panel' : 'Abrí el panel desde el ícono';
    resetTimer = setTimeout(resetButton, 2500);
  });

  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('contextmenu', onContextMenu, true);
  addEventListener('scroll', hide, { capture: true, passive: true });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'context-image') {
      sendResponse(contextTarget ? describe(contextTarget) : null);
      return;
    }
    // Plan B para tiendas que solo entregan la imagen desde su propia página.
    if (message?.type === 'fetch-image') {
      fetch(message.url)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((blob) => {
          const reader = new FileReader();
          reader.onload = () => sendResponse({ dataUrl: reader.result });
          reader.onerror = () => sendResponse(null);
          reader.readAsDataURL(blob);
        })
        .catch(() => sendResponse(null));
      return true;
    }
  });
})();
