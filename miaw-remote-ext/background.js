/* Service worker : orchestration entre l'onglet miaw.tv, le document offscreen
   (WebRTC) et le popup / le panneau injecté. */
/* global getPair, getRemoteUrl, setRemoteUrl, buildRemoteLink, normalizeRemoteUrl */

importScripts('pair.js');

const MIAW_MATCHES = ['*://miaw.tv/*', '*://*.miaw.tv/*'];
const OFFSCREEN_URL = 'offscreen.html';

let creatingOffscreen = null;
let lastState = null;
let peerConnected = false;
let lastActivityAt = 0;

async function hasOffscreen() {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
    });
    return contexts.length > 0;
  } catch {
    try {
      return await chrome.offscreen.hasDocument();
    } catch {
      return false;
    }
  }
}

async function ensureOffscreen() {
  await getPair();
  if (await hasOffscreen()) return;
  if (creatingOffscreen) return creatingOffscreen;
  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WEB_RTC'],
      justification: 'Connexion WebRTC directe avec la télécommande du téléphone'
    })
    .catch((error) => {
      const message = String(error && error.message ? error.message : error);
      if (!message.includes('Only a single offscreen')) {
        console.warn('[miaw remote] offscreen:', message);
      }
    })
    .finally(() => {
      creatingOffscreen = null;
    });
  return creatingOffscreen;
}

async function miawTabs() {
  try {
    return await chrome.tabs.query({ url: MIAW_MATCHES });
  } catch {
    return [];
  }
}

async function tellPanels(message) {
  const tabs = await miawTabs();
  await Promise.all(
    tabs.map((tab) =>
      chrome.tabs.sendMessage(tab.id, message, { frameId: 0 }).catch(() => {})
    )
  );
}

async function reportAllFrames() {
  const tabs = await miawTabs();
  await Promise.all(
    tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: 'report' }).catch(() => {}))
  );
}

async function tellExtension(message) {
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    /* aucun autre contexte ouvert */
  }
}

async function toggleFullscreen(tabId) {
  if (!tabId) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    if (win.state === 'fullscreen') {
      const { prevWindowState } = await chrome.storage.session.get('prevWindowState');
      await chrome.windows.update(win.id, {
        state: prevWindowState === 'normal' ? 'normal' : 'maximized'
      });
    } else {
      await chrome.storage.session.set({
        prevWindowState: win.state === 'minimized' ? 'normal' : win.state
      });
      await chrome.windows.update(win.id, { state: 'fullscreen' });
    }
  } catch (error) {
    console.warn('[miaw remote] plein écran:', error);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message && message.type) {
      case 'pair': {
        const pair = await getPair();
        const url = await getRemoteUrl();
        await ensureOffscreen();
        sendResponse({
          ok: true,
          pair,
          url,
          connected: peerConnected,
          state: lastState
        });
        break;
      }

      case 'regenerate': {
        const pair = await getPair(true);
        await ensureOffscreen();
        await tellExtension({ type: 'offscreen:restart' });
        await tellPanels({ type: 'pair', pair });
        await tellExtension({ type: 'panel:pair', pair });
        sendResponse({ ok: true, pair });
        break;
      }

      case 'setUrl': {
        const url = await setRemoteUrl(message.url);
        if (!url) {
          sendResponse({ ok: false, error: 'Adresse invalide. Utilise http(s)://…' });
          break;
        }
        await tellPanels({ type: 'url', url });
        await tellExtension({ type: 'panel:url', url });
        sendResponse({ ok: true, url });
        break;
      }

      case 'status': {
        sendResponse({
          ok: true,
          connected: peerConnected,
          state: lastState
        });
        break;
      }

      case 'open': {
        if (message.url) await chrome.tabs.create({ url: message.url });
        sendResponse({ ok: true });
        break;
      }

      case 'state': {
        if (!sender.tab) break;
        if (message.gone) {
          if (lastState && lastState.tabId === sender.tab.id) lastState = null;
          lastActivityAt = Date.now();
          tellPanels({ type: 'activity', state: lastState });
          tellExtension({ type: 'panel:state', state: lastState });
        } else {
          lastState = {
            state: message.state,
            title: message.title || sender.tab.title || '',
            host: (message.state && message.state.host) || '',
            at: Date.now(),
            tabId: sender.tab.id,
            frameId: sender.frameId
          };
        }
        ensureOffscreen();
        if (Date.now() - lastActivityAt > 1500) {
          lastActivityAt = Date.now();
          tellPanels({ type: 'activity', state: lastState });
          tellExtension({ type: 'panel:state', state: lastState });
        }
        break;
      }

      case 'peer': {
        peerConnected = !!message.connected;
        if (peerConnected) reportAllFrames();
        await tellPanels({ type: 'peer', connected: peerConnected });
        await tellExtension({ type: 'panel:peer', connected: peerConnected });
        break;
      }

      case 'pairChanged': {
        if (message.pair) {
          await tellPanels({ type: 'pair', pair: message.pair });
          await tellExtension({ type: 'panel:pair', pair: message.pair });
        }
        break;
      }

      case 'cmd': {
        if (message.name === 'fs') {
          await toggleFullscreen(message.tabId);
          break;
        }
        if (!message.tabId) break;
        const options = Number.isInteger(message.frameId)
          ? { frameId: message.frameId }
          : undefined;
        await chrome.tabs
          .sendMessage(
            message.tabId,
            { type: 'cmd', name: message.name, value: message.value },
            options
          )
          .catch(() => {});
        break;
      }

      case 'report': {
        reportAllFrames();
        break;
      }

      default:
        break;
    }

    // Ferme le canal pour les messages qui n'ont pas de réponse explicite
    // (état, activité, peer…), afin d'éviter des promesses en attente.
    try {
      sendResponse({ ok: true });
    } catch {
      /* canal déjà fermé */
    }
  })()
    .catch((error) => {
      console.warn('[miaw remote] message:', error);
      try {
        sendResponse({ ok: false, error: String(error && error.message ? error.message : error) });
      } catch {
        /* canal déjà fermé */
      }
    });

  // On garde le canal ouvert : plusieurs branches répondent après un await.
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (lastState && lastState.tabId === tabId) lastState = null;
  tellExtension({ type: 'offscreen:tabRemoved', tabId });
});

chrome.runtime.onInstalled.addListener(() => {
  getPair().catch(() => {});
});
