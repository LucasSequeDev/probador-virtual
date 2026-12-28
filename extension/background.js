// Service worker: abre el panel lateral y le deja el pedido en storage.session.
// La generación corre en el panel, porque Chrome puede cerrar el service worker
// si una respuesta tarda más de 30 segundos.

const MENU_ID = 'probarme';

// La API key está en storage.session y su copia cifrada en storage.local (ver vault.js).
// Los content scripts no pueden leer ninguno de los dos.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.runtime.onInstalled.addListener(({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'Probármelo',
      contexts: ['image', 'link'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    });
  });
  if (reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('panel.html?setup=1') });
  }
});

function queueRequest(tab, image) {
  return chrome.storage.session.set({
    [`request:${tab.windowId}`]: {
      id: crypto.randomUUID(),
      tabId: tab.id,
      pageUrl: tab.url,
      pageTitle: tab.title,
      image, // null si no encontramos una imagen
    },
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'try-on' || !sender.tab) return;
  // open() tiene que llamarse de forma sincrónica para conservar el gesto del usuario.
  const opened = chrome.sidePanel.open({ windowId: sender.tab.windowId });
  Promise.all([opened, queueRequest(sender.tab, message.image)]).then(
    () => sendResponse({ ok: true }),
    (error) => {
      console.error(error);
      sendResponse({ ok: false });
    },
  );
  return true;
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab) return;
  const opened = chrome.sidePanel.open({ windowId: tab.windowId });
  let image = null;
  try {
    image = await chrome.tabs.sendMessage(tab.id, { type: 'context-image' }, { frameId: 0 });
  } catch {
    // La pestaña se abrió antes de instalar la extensión: alcanza con srcUrl.
  }
  if (info.srcUrl && !image?.urls.includes(info.srcUrl)) {
    image = { urls: [info.srcUrl], alt: '' };
  }
  await opened;
  await queueRequest(tab, image);
});
