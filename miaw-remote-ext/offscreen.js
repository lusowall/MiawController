/* Document offscreen : le seul contexte MV3 autorisé à garder une connexion
   WebRTC ouverte. Il expose un pair PeerJS (serveur public 0.peerjs.com) et
   relaie les commandes vers l'onglet miaw.tv. */
/* global Peer, getPair */

const STATE_TTL = 10 * 60 * 1000;
const IDLE_CLOSE_MS = 5 * 60 * 1000;

/** tabId:frameId -> { tabId, frameId, score, at, state, title, host } */
const frames = new Map();

let peer = null;
let conn = null;
let localId = '';
let localToken = '';
let retryTimer = null;
let starting = false;
let idFailures = 0;
let connected = false;
let lastPushAt = 0;
let pushTimer = null;
let idleSince = Date.now();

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

function stateMessage(frame) {
  if (!frame) return { type: 'state', none: true, at: Date.now() };
  return {
    type: 'state',
    state: {
      ...frame.state,
      title: frame.title,
      host: frame.host,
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

  const frame = bestFrame();
  if (!frame) {
    send({ type: 'toast', message: 'Aucune vidéo détectée sur le Chromebook.' });
    push();
    return;
  }

  if (message.name === 'fs') {
    chrome.runtime
      .sendMessage({ type: 'cmd', name: 'fs', tabId: frame.tabId, frameId: frame.frameId })
      .catch(() => {});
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
    const pair = await getPair();
    if (!pair || !pair.id || !pair.token) {
      retryTimer = setTimeout(start, 1500);
      return;
    }
    localId = pair.id;
    localToken = pair.token;

    let instance;
    try {
      instance = peer = new Peer(localId); // signalisation publique PeerJS
    } catch (error) {
      console.warn('[miaw remote] PeerJS:', error);
      retryTimer = setTimeout(start, 5000);
      return;
    }

    instance.on('open', () => {
      idFailures = 0;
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
          getPair(true)
            .then((newPair) => {
              chrome.runtime.sendMessage({ type: 'pairChanged', pair: newPair }).catch(() => {});
              restart();
            })
            .catch(() => retry(5000));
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
    idleSince = Date.now();
    schedulePush();
    return;
  }

  if (message.type === 'offscreen:tabRemoved') {
    const prefix = message.tabId + ':';
    for (const key of frames.keys()) {
      if (key.startsWith(prefix)) frames.delete(key);
    }
    schedulePush();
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

  if (frames.size || (conn && conn.open)) {
    idleSince = Date.now();
  } else if (Date.now() - idleSince >= IDLE_CLOSE_MS) {
    window.close();
  }
}, 1000);

start();
