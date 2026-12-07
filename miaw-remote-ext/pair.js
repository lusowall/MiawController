/* Identifiants d'appairage et URL de la télécommande.
   Chargé par le service worker (importScripts), le popup, l'offscreen et le panneau. */
/* global chrome */

const PAIR_ID_RE = /^miaw-[a-f0-9]{20}$/;
const PAIR_TOKEN_RE = /^[a-f0-9]{32}$/;
const DEFAULT_REMOTE_URL = 'https://lusowall.github.io/MiawController/';
const THEMES = ['miaw', 'rouge', 'nuit'];

function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

function normalizeRemoteUrl(input) {
  let value = String(input || '').trim();
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.hash = '';
    url.search = '';
    return url.href;
  } catch {
    return '';
  }
}

/** Renvoie { id, token } en créant ce qui manque. forceNew régénère tout. */
async function getPair(forceNew = false) {
  const current = await chrome.storage.local.get(['mrId', 'mrTok']);
  let id = current.mrId;
  let token = current.mrTok;
  const patch = {};
  if (forceNew || !PAIR_ID_RE.test(id || '')) {
    id = 'miaw-' + randomHex(10);
    patch.mrId = id;
  }
  if (forceNew || !PAIR_TOKEN_RE.test(token || '')) {
    token = randomHex(16);
    patch.mrTok = token;
  }
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  return { id, token };
}

async function getRemoteUrl() {
  const { mrUrl } = await chrome.storage.local.get('mrUrl');
  return normalizeRemoteUrl(mrUrl) || DEFAULT_REMOTE_URL;
}

async function setRemoteUrl(value) {
  const url = normalizeRemoteUrl(value);
  await chrome.storage.local.set({ mrUrl: url });
  return url;
}

function buildRemoteLink(url, pair) {
  if (!url || !pair || !pair.id || !pair.token) return '';
  // La version dans l'URL évite que le téléphone garde une ancienne page en
  // cache après une mise à jour de l'extension / du site.
  let version = '';
  try {
    version = chrome.runtime.getManifest().version;
  } catch {
    /* contexte sans manifeste */
  }
  const base = url.split('#')[0].split('?')[0];
  const query = version ? '?v=' + encodeURIComponent(version) : '';
  return base + query + '#' + pair.id + '.' + pair.token;
}

async function getTheme() {
  const { mrTheme } = await chrome.storage.local.get('mrTheme');
  return THEMES.includes(mrTheme) ? mrTheme : 'miaw';
}

async function setTheme(value) {
  const theme = THEMES.includes(value) ? value : 'miaw';
  await chrome.storage.local.set({ mrTheme: theme });
  return theme;
}
