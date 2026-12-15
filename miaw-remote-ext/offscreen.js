/* Document offscreen : le seul contexte MV3 autorisé à garder une connexion
   WebRTC ouverte. Il expose un pair PeerJS (serveur public 0.peerjs.com) et
   relaie les commandes vers l'onglet miaw.tv.
   Rappel : un document offscreen n'a accès qu'à chrome.runtime, jamais à
   chrome.storage. L'appairage lui est donc transmis par le service worker. */
/* global Peer */

const STATE_TTL = 10 * 60 * 1000;

// STUN + TURN public : le relais sert quand la connexion directe échoue
// (4G, partage de connexion, NAT strict). Le canal WebRTC reste chiffré de
// bout en bout ; le relais ne voit que des paquets chiffrés.
const PEER_CONFIG = {
  config: {
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:global.stun.twilio.com:3478'] },
      {
        urls: [
          'turn:turn.evan-brass.net:3478?transport=udp',
          'turns:turn.evan-brass.net:443?transport=tcp'
        ],
        username: 'user',
        credential: 'password'
      }
    ]
  }
};

/** tabId:frameId -> { tabId, frameId, score, at, state, title, host } */
const frames = new Map();
/** tabId:frameId -> { tabId, frameId, skipIntro, skipRecap, nextEpisode, versions, sources, at } */
const uiFrames = new Map();

let peer = null;
let conn = null;
let localId = '';
let localToken = '';
let theme = 'miaw';
let panelMode = 'normal';
let retryTimer = null;
let starting = false;
let idFailures = 0;
let connected = false;
let hostReady = false;
let lastPushAt = 0;
let pushTimer = null;

function setHostReady(value) {
  if (hostReady === value) return;
  hostReady = value;
  chrome.runtime.sendMessage({ type: 'peer:host', ready: value }).catch(() => {});
}

function safeClose(target) {
  try {
    target.close();
  } catch {
    /* déjà fermé */
  }
}

function send(message) {
  if (!conn || !conn.open) return false;
  try {
    conn.send(message);
    return true;
  } catch {
    return false;
  }
}

function liveFrames() {
  const cutoff = Date.now() - STATE_TTL;
  return [...frames.values()]
    .filter((frame) => frame.at >= cutoff)
    .sort((a, b) => b.score - a.score || b.at - a.at);
}

function bestFrame() {
  return liveFrames()[0] || null;
}

function cleanVersions(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const label = String(item.label || '').slice(0, 28);
    if (!label) continue;
    out.push({ label, active: !!item.active });
  }
  return out;
}

function cleanSources(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 24)) {
    if (!item || typeof item !== 'object') continue;
    const entry = String(item.entry || '').slice(0, 120);
    if (!entry) continue;
    out.push({
      entry,
      name: String(item.name || '').slice(0, 40),
      language: String(item.language || '').slice(0, 10),
      hd: !!item.hd,
      active: !!item.active
    });
  }
  return out;
}

function mergedUi(tabId) {
  const cutoff = Date.now() - 6000;
  let skipIntro = false;
  let skipRecap = false;
  let nextEpisode = false;
  let versions = [];
  let sources = [];
  for (const [key, entry] of uiFrames) {
    if (entry.at < cutoff) {
      uiFrames.delete(key);
      continue;
    }
    if (entry.tabId !== tabId) continue;
    skipIntro = skipIntro || entry.skipIntro;
    skipRecap = skipRecap || entry.skipRecap;
    nextEpisode = nextEpisode || entry.nextEpisode;
    if (!versions.length && entry.versions && entry.versions.length) versions = entry.versions;
    if (!sources.length && entry.sources && entry.sources.length) sources = entry.sources;
  }
  return { skipIntro, skipRecap, nextEpisode, versions, sources };
}

// Retrouve la frame précise qui a signalé un bouton (intro / épisode suivant),
// pour cliquer une seule fois au bon endroit.
function frameForUi(tabId, field) {
  const cutoff = Date.now() - 6000;
  let best = null;
  for (const entry of uiFrames.values()) {
    if (entry.at < cutoff || entry.tabId !== tabId || !entry[field]) continue;
    if (!best || entry.at > best.at) best = entry;
  }
  return best;
}

function cleanPanelMode(value) {
  return ['normal', 'mini', 'hidden'].includes(value) ? value : 'normal';
}

// Onglet miaw.tv qui signale encore une interface (versions / lecteurs /
// épisode suivant), même quand aucune vidéo n'est mesurable.
function uiTabId() {
  const cutoff = Date.now() - 6000;
  let best = null;
  for (const entry of uiFrames.values()) {
    if (entry.at < cutoff) continue;
    if (!best || entry.at > best.at) best = entry;
  }
  return best ? best.tabId : null;
}

function stateMessage(frame) {
  if (!frame) {
    const tabId = uiTabId();
    return {
      type: 'state',
      none: true,
      panelMode,
      // Sans vidéo, on transmet quand même les boutons de page : la
      // télécommande peut changer de lecteur pendant « Recherche du lecteur… ».
      ui: tabId ? mergedUi(tabId) : undefined,
      at: Date.now()
    };
  }
  return {
    type: 'state',
    panelMode,
    state: {
      ...frame.state,
      title: frame.title,
      host: frame.host,
      ui: mergedUi(frame.tabId),
      at: Date.now()
    }
  };
}

function push() {
  if (!conn || !conn.open) return;
  lastPushAt = Date.now();
  send(stateMessage(bestFrame()));
}

function schedulePush() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    push();
  }, 120);
}

function setConnected(value) {
  if (connected === value) return;
  connected = value;
  chrome.runtime.sendMessage({ type: 'peer', connected: value }).catch(() => {});
  if (value) {
    chrome.runtime.sendMessage({ type: 'report' }).catch(() => {});
    push();
  }
}

function handleCommand(message) {
  if (!message || typeof message !== 'object') return;

  if (message.type === 'ping') {
    send({ type: 'pong', ts: message.ts });
    return;
  }

  if (message.type !== 'cmd') return;

  // Le réglage d'affichage du raccourci doit fonctionner même sans vidéo.
  if (message.name === 'panelMode') {
    chrome.runtime
      .sendMessage({ type: 'panelMode', value: message.value })
      .catch(() => {});
    return;
  }

  const frame = bestFrame();
  const pageTabId = frame ? frame.tabId : uiTabId();

  // Boutons de page : ils doivent rester utilisables même quand aucune vidéo
  // n'est détectée (lecteur en cours de chargement, iframe bloquée…), car la
  // télécommande affiche alors « Recherche du lecteur… ».
  if (
    message.name === 'next' ||
    message.name === 'skipIntro' ||
    message.name === 'skipRecap' ||
    message.name === 'version' ||
    message.name === 'source' ||
    message.name === 'fs'
  ) {
    if (!pageTabId) {
      send({ type: 'toast', message: 'Aucune page miaw.tv détectée sur le Chromebook.' });
      push();
      return;
    }
    // « épisode suivant », « ignorer l'intro » et « ignorer le récap » peuvent
    // vivre dans la page miaw.tv ou dans l'iframe du lecteur : on clique dans
    // la frame qui les a signalés. Versions et lecteurs sont toujours dans la
    // page principale.
    let frameId = 0;
    if (message.name === 'next') {
      const ui = frameForUi(pageTabId, 'nextEpisode');
      if (ui) frameId = ui.frameId;
    } else if (message.name === 'skipIntro') {
      const ui = frameForUi(pageTabId, 'skipIntro');
      if (ui) frameId = ui.frameId;
    } else if (message.name === 'skipRecap') {
      const ui = frameForUi(pageTabId, 'skipRecap');
      if (ui) frameId = ui.frameId;
    }
    chrome.runtime
      .sendMessage({
        type: 'cmd',
        tabId: pageTabId,
        frameId,
        name: message.name,
        value: message.value
      })
      .catch(() => {});
    return;
  }

  if (!frame) {
    send({ type: 'toast', message: 'Aucune vidéo détectée sur le Chromebook.' });
    push();
    return;
  }

  chrome.runtime
    .sendMessage({
      type: 'cmd',
      tabId: frame.tabId,
      frameId: frame.frameId,
      name: message.name,
      value: message.value
    })
    .catch(() => {});
}

function onConnection(connection) {
  let authenticated = false;
  const authTimer = setTimeout(() => {
    if (!authenticated) safeClose(connection);
  }, 6000);

  connection.on('data', (message) => {
    if (!authenticated) {
      if (message && message.type === 'hello' && message.token === localToken) {
        authenticated = true;
        clearTimeout(authTimer);
        if (conn && conn !== connection) safeClose(conn);
        conn = connection;
        setConnected(true);
        try {
          connection.send({ type: 'welcome', ok: true });
        } catch {
          /* la connexion vient de tomber */
        }
        push();
      } else {
        safeClose(connection);
      }
      return;
    }
    handleCommand(message);
  });

  connection.on('close', () => {
    if (conn === connection) {
      conn = null;
      setConnected(false);
    }
  });

  connection.on('error', () => {
    if (conn === connection) {
      conn = null;
      setConnected(false);
    }
  });
}

function cleanupPeer() {
  clearTimeout(retryTimer);
  retryTimer = null;
  if (conn) {
    safeClose(conn);
    conn = null;
  }
  setConnected(false);
  setHostReady(false);
  if (peer) {
    const old = peer;
    peer = null;
    try {
      old.destroy();
    } catch {
      /* déjà détruit */
    }
  }
}

function retry(delay = 4000) {
  cleanupPeer();
  clearTimeout(retryTimer);
  retryTimer = setTimeout(start, delay);
}

async function restart() {
  cleanupPeer();
  idFailures = 0;
  clearTimeout(retryTimer);
  retryTimer = setTimeout(start, 250);
}

async function start() {
  if (starting) return;
  starting = true;
  try {
    if (!localId || !localToken) {
      retryTimer = setTimeout(start, 1000);
      return;
    }

    let instance;
    try {
      instance = peer = new Peer(localId, PEER_CONFIG); // signalisation publique PeerJS
    } catch (error) {
      console.warn('[miaw remote] PeerJS:', error);
      retryTimer = setTimeout(start, 5000);
      return;
    }

    instance.on('open', () => {
      idFailures = 0;
      setHostReady(true);
    });

    instance.on('connection', onConnection);

    instance.on('disconnected', () => {
      if (!instance.destroyed) {
        try {
          instance.reconnect();
        } catch {
          retry(4000);
        }
      }
    });

    instance.on('error', (error) => {
      const type = error && error.type;
      console.warn('[miaw remote] pair:', type, (error && error.message) || '');
      if (instance !== peer) return;

      if (type === 'unavailable-id') {
        idFailures += 1;
        if (idFailures >= 3) {
          // L'ID est déjà pris sur la signalisation : demander au service
          // worker (seul détenteur de chrome.storage) de le régénérer.
          chrome.runtime.sendMessage({ type: 'peer:need-pair' }).catch(() => {});
          retry(5000);
        } else {
          retry(4000);
        }
        return;
      }

      if (
        type === 'network' ||
        type === 'server-error' ||
        type === 'socket-error' ||
        type === 'socket-closed' ||
        type === 'browser-incompatible' ||
        type === 'ssl-unavailable'
      ) {
        retry(5000);
      }
    });
  } finally {
    starting = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || typeof message !== 'object') return;

  if (message.type === 'state' && sender.tab) {
    const key = sender.tab.id + ':' + sender.frameId;
    if (message.gone) {
      frames.delete(key);
      schedulePush();
      return;
    }
    if (!message.state) return;
    frames.set(key, {
      tabId: sender.tab.id,
      frameId: sender.frameId,
      score: Number(message.score) || 0,
      at: Date.now(),
      state: message.state,
      title: message.title || sender.tab.title || '',
      host: message.state.host || ''
    });
    schedulePush();
    return;
  }

  if (message.type === 'ui' && sender.tab) {
    uiFrames.set(sender.tab.id + ':' + sender.frameId, {
      tabId: sender.tab.id,
      frameId: sender.frameId,
      skipIntro: !!message.skipIntro,
      skipRecap: !!message.skipRecap,
      nextEpisode: !!message.nextEpisode,
      versions: cleanVersions(message.versions),
      sources: cleanSources(message.sources),
      at: Date.now()
    });
    schedulePush();
    return;
  }

  if (message.type === 'offscreen:tabRemoved') {
    const prefix = message.tabId + ':';
    for (const key of frames.keys()) {
      if (key.startsWith(prefix)) frames.delete(key);
    }
    for (const key of uiFrames.keys()) {
      if (key.startsWith(prefix)) uiFrames.delete(key);
    }
    schedulePush();
    return;
  }

  if (message.type === 'offscreen:panelMode') {
    const next = cleanPanelMode(message.value);
    if (next !== panelMode) {
      panelMode = next;
      schedulePush();
    }
    return;
  }

  if (message.type === 'offscreen:pair' && message.pair) {
    const { id, token } = message.pair;
    if (id && token) {
      localId = String(id);
      localToken = String(token);
      restart();
    }
    return;
  }

  if (message.type === 'offscreen:restart') {
    restart();
    return;
  }

  if (message.type === 'report') {
    schedulePush();
    return;
  }

  if (message.type === 'toast' && message.message) {
    send({ type: 'toast', message: String(message.message) });
    return;
  }
});

setInterval(() => {
  const cutoff = Date.now() - STATE_TTL;
  for (const [key, frame] of frames) {
    if (frame.at < cutoff) frames.delete(key);
  }

  if (conn && conn.open) {
    if (Date.now() - lastPushAt > 900) push();
  }
}, 1000);

/* Un document offscreen n'a pas chrome.storage : on demande l'appairage au
   service worker, puis on démarre le pair PeerJS. */
function requestPair() {
  chrome.runtime.sendMessage({ type: 'offscreen:hello' }, (response) => {
    if (chrome.runtime.lastError || !response || !response.pair) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(requestPair, 1500);
      return;
    }
    localId = response.pair.id;
    localToken = response.pair.token;
    panelMode = cleanPanelMode(response.panelMode);
    start();
  });
}

requestPair();
