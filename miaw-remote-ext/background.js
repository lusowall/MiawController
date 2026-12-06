/* Service worker : orchestration entre l'onglet miaw.tv, le document offscreen
   (WebRTC) et le popup / le panneau injecté. */
/* global getPair, getRemoteUrl, setRemoteUrl, getTheme, setTheme, buildRemoteLink, normalizeRemoteUrl */

importScripts('pair.js');

const MIAW_MATCHES = ['*://miaw.tv/*', '*://*.miaw.tv/*'];
const OFFSCREEN_URL = 'offscreen.html';

let creatingOffscreen = null;
let lastState = null;
let peerConnected = false;
let hostReady = false;
let lastActivityAt = 0;

const PANEL_MODES = new Set(['normal', 'mini', 'hidden']);

async function getPanelMode() {
  try {
    const { panelMode } = await chrome.storage.local.get('panelMode');
    return PANEL_MODES.has(panelMode) ? panelMode : 'normal';
  } catch {
    return 'normal';
  }
}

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

async function tellTab(tabId, message) {
  if (!tabId) return;
  await chrome.tabs
    .sendMessage(tabId, message, { frameId: 0 })
    .catch(() => {});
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

async function setWindowFullscreen(tabId, wanted) {
  if (!tabId) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    const isFullscreen = win.state === 'fullscreen';
    if (wanted !== isFullscreen) {
      if (wanted) {
        await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
        await chrome.storage.session.set({
          prevWindowState: win.state === 'minimized' ? 'normal' : win.state
        });
        await chrome.windows.update(win.id, { state: 'fullscreen', focused: true });
      } else {
        const { prevWindowState } = await chrome.storage.session.get('prevWindowState');
        await chrome.windows.update(win.id, {
          state: prevWindowState === 'normal' ? 'normal' : 'maximized',
          focused: true
        });
      }
    }
    await tellTab(tab.id, { type: 'immersive', active: wanted });
  } catch (error) {
    console.warn('[miaw remote] plein écran:', error);
  }
}

async function toggleFullscreen(tabId) {
  if (!tabId) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    await setWindowFullscreen(tabId, win.state !== 'fullscreen');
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
        const theme = await getTheme();
        const panelMode = await getPanelMode();
        await ensureOffscreen();
        sendResponse({
          ok: true,
          pair,
          url,
          theme,
          panelMode,
          connected: peerConnected,
          hostReady,
          state: lastState
        });
        break;
      }

      case 'offscreen:hello': {
        // Le document offscreen n'a pas accès à chrome.storage : il demande
        // l'appairage au service worker.
        const pair = await getPair();
        const theme = await getTheme();
        const panelMode = await getPanelMode();
        sendResponse({ ok: true, pair, theme, panelMode });
        return;
      }

      case 'regenerate': {
        const pair = await getPair(true);
        await ensureOffscreen();
        await tellExtension({ type: 'offscreen:pair', pair });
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

      case 'setTheme': {
        const theme = await setTheme(message.theme);
        await tellExtension({ type: 'offscreen:theme', theme });
        await tellPanels({ type: 'theme', theme });
        await tellExtension({ type: 'panel:theme', theme });
        sendResponse({ ok: true, theme });
        break;
      }

      case 'panelMode': {
        const value = PANEL_MODES.has(message.value) ? message.value : 'normal';
        await chrome.storage.local.set({ panelMode: value });
        await tellPanels({ type: 'panelMode', value });
        await tellExtension({ type: 'offscreen:panelMode', value });
        sendResponse({ ok: true, value });
        break;
      }

      case 'cinema': {
        // Le mode cinéma agrandit la vidéo sans passer par la Fullscreen API :
        // on masque le raccourci pour ne pas recouvrir les contrôles.
        if (sender.tab) {
          await tellTab(sender.tab.id, { type: 'immersive', active: !!message.active });
        }
        break;
      }

      case 'openHelp': {
        await chrome.tabs.create({ url: chrome.runtime.getURL('help.html') });
        sendResponse({ ok: true });
        break;
      }

      case 'status': {
        sendResponse({
          ok: true,
          connected: peerConnected,
          hostReady,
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

      case 'peer:host': {
        hostReady = !!message.ready;
        await tellPanels({ type: 'host', ready: hostReady });
        await tellExtension({ type: 'panel:host', ready: hostReady });
        break;
      }

      case 'peer:need-pair': {
        // L'ID d'appairage est déjà pris sur la signalisation publique.
        const pair = await getPair(true);
        await tellPanels({ type: 'pair', pair });
        await tellExtension({ type: 'panel:pair', pair });
        await tellExtension({ type: 'offscreen:pair', pair });
        break;
      }

      case 'pairChanged': {
        if (message.pair) {
          await tellPanels({ type: 'pair', pair: message.pair });
          await tellExtension({ type: 'panel:pair', pair: message.pair });
          await tellExtension({ type: 'offscreen:pair', pair: message.pair });
        }
        break;
      }

      case 'cmd': {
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

      case 'windowState': {
        // Le content script ne voit pas l'état de la fenêtre Chrome : on lui
        // répond ici pour qu'il masque son bouton en plein écran (F11 inclus).
        let fullscreen = false;
        if (sender.tab) {
          try {
            const win = await chrome.windows.get(sender.tab.windowId);
            fullscreen = win.state === 'fullscreen';
          } catch {
            /* fenêtre fermée entre-temps */
          }
        }
        sendResponse({ ok: true, fullscreen });
        break;
      }

      case 'windowFs': {
        // Le message peut venir d'un content script (sender.tab) ou du document
        // offscreen, qui doit alors fournir l'onglet cible. `value` force un
        // état précis ; sans lui, on bascule.
        const tabId = message.tabId || (sender.tab && sender.tab.id);
        if (!tabId) break;
        if (typeof message.value === 'boolean') {
          await setWindowFullscreen(tabId, message.value);
        } else {
          await toggleFullscreen(tabId);
        }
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
