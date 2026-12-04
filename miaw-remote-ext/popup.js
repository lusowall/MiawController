/* Popup de l'extension : même QR code que le panneau, pratique quand le
   panneau flottant est masqué ou sur une autre page. */
/* global qrcode, buildRemoteLink */

const $ = (id) => document.getElementById(id);
const dot = $('dot');
const statusText = $('statusText');
const qrBox = $('qr');
const linkRow = $('linkRow');
const linkCode = $('link');
const copyBtn = $('copy');
const openBtn = $('open');
const renewBtn = $('renew');
const urlInput = $('url');
const saveBtn = $('save');
const savedLabel = $('saved');
const errorLabel = $('error');

let pair = null;
let remoteUrl = '';
let link = '';
let connected = false;
let hasVideo = false;
let lastQrLink = '';

function setStatus(tone, text) {
  dot.dataset.tone = tone;
  statusText.textContent = text;
}

function renderQr() {
  if (!link) {
    qrBox.innerHTML =
      '<div class="qr-empty">Renseignez l’adresse de la page télécommande ci-dessous.</div>';
    lastQrLink = '';
    return;
  }
  if (link === lastQrLink) return;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    qrBox.innerHTML = qr.createSvgTag({
      cellSize: 4,
      margin: 4,
      scalable: true,
      alt: 'QR code de la télécommande MIAW'
    });
    lastQrLink = link;
  } catch {
    qrBox.innerHTML = '<div class="qr-empty">QR code impossible à générer.</div>';
    lastQrLink = '';
  }
}

function render() {
  link = remoteUrl && pair ? buildRemoteLink(remoteUrl, pair) : '';
  renderQr();

  linkRow.classList.toggle('on', !!link);
  linkCode.textContent = link;
  linkCode.title = link;
  copyBtn.disabled = !link;
  openBtn.disabled = !link;

  if (urlInput.value !== remoteUrl && document.activeElement !== urlInput) {
    urlInput.value = remoteUrl;
  }

  if (!remoteUrl) {
    setStatus('warn', 'Configurez l’adresse de la télécommande');
  } else if (connected) {
    setStatus('ok', hasVideo ? 'Téléphone connecté' : 'Téléphone connecté · aucune vidéo');
  } else if (hasVideo) {
    setStatus('ready', 'Lecteur détecté — scannez le QR code');
  } else {
    setStatus('wait', 'Ouvrez une vidéo, puis scannez le QR code');
  }
}

async function requestStatus() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'status' });
    if (response && response.ok) {
      connected = !!response.connected;
      hasVideo = !!(response.state && response.state.state);
      render();
    }
  } catch {
    setStatus('warn', 'Extension indisponible');
  }
}

async function init() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'pair' });
    if (!response || !response.ok) throw new Error('no response');
    pair = response.pair;
    remoteUrl = response.url || '';
    connected = !!response.connected;
    hasVideo = !!(response.state && response.state.state);
    if (!urlInput.value) urlInput.value = remoteUrl;
    render();
  } catch {
    setStatus('warn', 'Rechargez l’extension');
  }
}

async function saveUrl() {
  savedLabel.hidden = true;
  errorLabel.hidden = true;
  saveBtn.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'setUrl',
      url: urlInput.value.trim()
    });
    if (response && response.ok) {
      remoteUrl = response.url;
      urlInput.value = response.url;
      lastQrLink = '';
      savedLabel.hidden = false;
      setTimeout(() => {
        savedLabel.hidden = true;
      }, 1800);
      render();
    } else {
      errorLabel.textContent = (response && response.error) || 'Adresse invalide.';
      errorLabel.hidden = false;
    }
  } catch {
    errorLabel.textContent = 'Impossible d’enregistrer cette adresse.';
    errorLabel.hidden = false;
  } finally {
    saveBtn.disabled = false;
  }
}

saveBtn.addEventListener('click', saveUrl);
urlInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') saveUrl();
});

renewBtn.addEventListener('click', async () => {
  renewBtn.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: 'regenerate' });
    if (response && response.ok && response.pair) {
      pair = response.pair;
      lastQrLink = '';
      render();
    }
  } catch {
    setStatus('warn', 'Impossible de générer un nouveau code');
  } finally {
    renewBtn.disabled = false;
  }
});

openBtn.addEventListener('click', () => {
  if (link) chrome.runtime.sendMessage({ type: 'open', url: link }).catch(() => {});
});

copyBtn.addEventListener('click', async () => {
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    const area = document.createElement('textarea');
    area.value = link;
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
    } catch {
      /* presse-papiers indisponible */
    }
    area.remove();
  }
  copyBtn.title = 'Lien copié';
  setTimeout(() => {
    copyBtn.title = 'Copier le lien';
  }, 1400);
});

chrome.runtime.onMessage.addListener((message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'panel:peer') {
    connected = !!message.connected;
    if (connected) requestStatus();
    render();
  } else if (message.type === 'panel:pair' && message.pair) {
    pair = message.pair;
    lastQrLink = '';
    render();
  } else if (message.type === 'panel:url' && typeof message.url === 'string') {
    remoteUrl = message.url;
    lastQrLink = '';
    render();
  } else if (message.type === 'panel:state') {
    hasVideo = !!(message.state && message.state.state);
    render();
  }
});

init();
