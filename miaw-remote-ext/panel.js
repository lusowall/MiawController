/* Panneau flottant affiché sur miaw.tv : QR code, état de la connexion et
   réglage de l'adresse où est hébergée la page télécommande. */
/* global qrcode, getPair, getRemoteUrl, setRemoteUrl, buildRemoteLink */

(() => {
  if (window !== window.top) return;
  if (globalThis.__miawRemotePanel) return;
  globalThis.__miawRemotePanel = true;
  if (!/(^|\.)miaw\.tv$/.test(location.hostname)) return;

  const HOST_ID = 'miaw-remote-root';
  if (document.getElementById(HOST_ID)) return;

  const ICONS = {
    cat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.4 9.4 5.5 3.8l4.6 3.3h3.8l4.6-3.3 1.1 5.6c1 1.7 1.3 3.9.7 5.8-.9 3-3.7 4.8-8.3 4.8s-7.4-1.8-8.3-4.8c-.6-1.9-.3-4.1.7-5.8Z"/><path d="M9.2 13.4v.9M14.8 13.4v.9M10.8 16.3c.8.5 1.6.5 2.4 0"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.2"/><path d="M5.5 15.5H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h9A1.5 1.5 0 0 1 15.5 5v.5"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2.4" width="10" height="19.2" rx="2.6"/><path d="M10.5 5.2h3M10.5 18.8h3"/><path d="m10.4 12.1 4 2.3-4 2.3z" fill="currentColor" stroke="none"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 6.2"/><path d="M20 4v7h-7"/></svg>',
    external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5H10"/></svg>',
    help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>'
  };

  const CSS = `
    :host { all: initial; }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .wrap {
      --bg: #05080a;
      --card: #0c1112;
      --card-2: #121819;
      --line: rgba(250, 251, 251, .11);
      --text: #fafbfb;
      --muted: rgba(250, 251, 251, .58);
      --accent: #c7f36b;
      --accent-ink: #141b0b;
      --fab-bottom: max(76px, calc(env(safe-area-inset-bottom) + 64px));
      font-family: "Instrument Sans", "Segoe UI", system-ui, -apple-system, sans-serif;
      color: var(--text);
      font-size: 14px;
      line-height: 1.35;
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
    }
    .fab {
      position: fixed;
      right: max(18px, env(safe-area-inset-right));
      bottom: var(--fab-bottom);
      width: 52px;
      height: 52px;
      display: grid;
      place-items: center;
      padding: 0;
      border: 0;
      border-radius: 16px;
      background: var(--accent);
      color: var(--accent-ink);
      box-shadow: 0 14px 38px rgba(0, 0, 0, .5), 0 0 0 1px rgba(199, 243, 107, .22);
      cursor: pointer;
      pointer-events: auto;
      transition: transform .18s ease, box-shadow .18s ease;
      outline: none;
    }
    .fab:hover { transform: translateY(-2px) scale(1.03); box-shadow: 0 18px 42px rgba(0, 0, 0, .55), 0 0 0 1px rgba(199, 243, 107, .35); }
    .fab:active { transform: scale(.95); }
    .fab:focus-visible { box-shadow: 0 0 0 3px rgba(199, 243, 107, .35), 0 14px 38px rgba(0, 0, 0, .5); }
    .fab svg { width: 24px; height: 24px; }
    .fab-dot {
      position: absolute;
      top: 7px;
      right: 7px;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #39d98a;
      box-shadow: 0 0 0 2.5px var(--accent);
    }
    .wrap[data-mode="mini"] .fab {
      width: 36px;
      height: 36px;
      border-radius: 12px;
      opacity: .58;
      box-shadow: 0 8px 22px rgba(0, 0, 0, .38), 0 0 0 1px rgba(199, 243, 107, .16);
    }
    .wrap[data-mode="mini"] .fab:hover {
      opacity: 1;
      transform: translateY(-1px) scale(1.04);
    }
    .wrap[data-mode="mini"] .fab svg { width: 17px; height: 17px; }
    .wrap[data-mode="mini"] .fab-dot {
      top: 5px;
      right: 5px;
      width: 7px;
      height: 7px;
      box-shadow: 0 0 0 2px var(--accent);
    }
    .wrap[data-mode="mini"] .panel { bottom: calc(var(--fab-bottom) + 48px); }
    .panel {
      position: fixed;
      right: max(18px, env(safe-area-inset-right));
      bottom: calc(var(--fab-bottom) + 62px);
      width: 332px;
      max-width: calc(100vw - 36px);
      max-height: calc(100dvh - var(--fab-bottom) - 76px);
      overflow: auto;
      padding: 16px;
      border: 1px solid var(--line);
      border-radius: 22px;
      background:
        radial-gradient(120% 70% at 100% 0%, rgba(199, 243, 107, .09), transparent 55%),
        linear-gradient(180deg, #101617 0%, #090d0e 100%);
      box-shadow: 0 30px 80px rgba(0, 0, 0, .65), inset 0 1px 0 rgba(255, 255, 255, .04);
      pointer-events: auto;
      animation: mr-pop .18s cubic-bezier(.2, .8, .3, 1);
    }
    @keyframes mr-pop {
      from { opacity: 0; transform: translateY(8px) scale(.985); }
      to { opacity: 1; transform: none; }
    }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .brand-ico {
      width: 30px;
      height: 30px;
      display: grid;
      place-items: center;
      border-radius: 10px;
      background: rgba(199, 243, 107, .12);
      color: var(--accent);
      border: 1px solid rgba(199, 243, 107, .18);
    }
    .brand-ico svg { width: 19px; height: 19px; }
    .brand-name { font-weight: 700; letter-spacing: .16em; font-size: 12.5px; }
    .brand-sub { color: var(--muted); font-size: 10.5px; letter-spacing: .14em; font-weight: 600; }
    .icon-btn {
      width: 30px;
      height: 30px;
      display: grid;
      place-items: center;
      flex: none;
      padding: 0;
      border: 1px solid transparent;
      border-radius: 9px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      outline: none;
    }
    .icon-btn:hover { color: var(--text); background: rgba(250, 251, 251, .07); }
    .icon-btn:focus-visible { border-color: rgba(199, 243, 107, .5); color: var(--text); }
    .icon-btn svg { width: 17px; height: 17px; }
    .status { display: flex; align-items: center; gap: 8px; margin: 14px 0 12px; min-height: 18px; }
    .dot { width: 8px; height: 8px; flex: none; border-radius: 50%; background: var(--muted); }
    .dot[data-tone="ok"] { background: #39d98a; box-shadow: 0 0 9px rgba(57, 217, 138, .55); }
    .dot[data-tone="ready"] { background: var(--accent); box-shadow: 0 0 9px rgba(199, 243, 107, .5); }
    .dot[data-tone="warn"] { background: #e8b04a; box-shadow: 0 0 9px rgba(232, 176, 74, .4); }
    .dot[data-tone="wait"] { background: #e8b04a; animation: mr-pulse 1.2s ease-in-out infinite; }
    @keyframes mr-pulse { 50% { opacity: .35; } }
    .status-text { color: var(--muted); font-size: 12.5px; }
    .qr-wrap {
      padding: 10px;
      border-radius: 15px;
      background: #fff;
      box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .06);
      min-height: 176px;
      display: grid;
      place-items: center;
    }
    .qr { width: 100%; line-height: 0; color: #111; }
    .qr svg { display: block; width: 100%; height: auto; }
    .qr-empty { color: #5b625f; font-size: 12px; text-align: center; padding: 26px 18px; line-height: 1.4; }
    .hint { margin: 10px 2px 0; color: var(--muted); font-size: 11.5px; text-align: center; }
    .link-row {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 12px;
      padding: 4px 4px 4px 10px;
      border: 1px solid var(--line);
      border-radius: 10px;
      background: rgba(250, 251, 251, .035);
    }
    .link {
      min-width: 0;
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: rgba(250, 251, 251, .7);
      font: 11px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace;
    }
    .link-row .icon-btn { width: 27px; height: 27px; }
    .actions { display: flex; gap: 8px; margin-top: 10px; }
    .btn {
      font: inherit;
      font-weight: 600;
      font-size: 13px;
      height: 38px;
      padding: 0 14px;
      border-radius: 11px;
      border: 1px solid transparent;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      outline: none;
      transition: filter .15s ease, background .15s ease, transform .1s ease;
    }
    .btn:active { transform: scale(.975); }
    .btn:disabled { opacity: .45; cursor: default; }
    .btn svg { width: 16px; height: 16px; }
    .btn.primary { flex: 1; background: var(--accent); color: var(--accent-ink); }
    .btn.primary:hover { filter: brightness(1.05); }
    .btn.ghost { background: rgba(250, 251, 251, .055); border-color: var(--line); color: var(--text); }
    .btn.ghost:hover { background: rgba(250, 251, 251, .09); }
    .btn.small { height: 32px; padding: 0 12px; font-size: 12px; border-radius: 9px; }
    .settings { margin-top: 12px; border-top: 1px solid var(--line); padding-top: 10px; }
    .settings summary {
      cursor: pointer;
      color: var(--muted);
      font-size: 11.5px;
      font-weight: 600;
      list-style: none;
      display: flex;
      align-items: center;
      gap: 6px;
      outline: none;
    }
    .settings summary::-webkit-details-marker { display: none; }
    .settings summary::before { content: "+"; font-size: 14px; line-height: 1; color: var(--accent); }
    .settings[open] summary::before { content: "−"; }
    .settings summary:hover { color: var(--text); }
    .lbl { display: block; margin: 10px 0 5px; font-size: 11px; color: var(--muted); }
    .input {
      width: 100%;
      height: 34px;
      padding: 0 10px;
      border: 1px solid var(--line);
      border-radius: 9px;
      background: rgba(0, 0, 0, .28);
      color: var(--text);
      font: 12px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace;
      outline: none;
    }
    .input:focus { border-color: rgba(199, 243, 107, .55); box-shadow: 0 0 0 3px rgba(199, 243, 107, .1); }
    .tiny { margin: 7px 0 0; color: var(--muted); font-size: 10.5px; line-height: 1.45; }
    .tiny b { color: rgba(250, 251, 251, .78); font-weight: 600; }
    .settings-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
    .saved { color: #39d98a; font-size: 11px; }
    .error { margin: 7px 0 0; color: #ff9d8a; font-size: 11px; }
    .foot {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      margin-top: 12px;
      padding-top: 10px;
      border-top: 1px solid var(--line);
      color: rgba(250, 251, 251, .38);
      font-size: 10px;
      letter-spacing: .04em;
    }
    .live-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); opacity: .8; }
    @media (max-width: 440px) {
      .panel { left: 12px; right: 12px; width: auto; max-width: none; bottom: calc(var(--fab-bottom) + 58px); }
      .fab { right: 12px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .panel, .dot { animation: none !important; }
      .fab, .btn { transition: none !important; }
    }
  `;

  const TEMPLATE = `
    <div class="wrap">
      <button class="fab" type="button" aria-label="Ouvrir la télécommande MIAW" aria-expanded="false" title="Télécommande MIAW">
        <span class="fab-ico">${ICONS.phone}</span>
        <span class="fab-dot" hidden></span>
      </button>
      <section class="panel" hidden aria-label="Télécommande MIAW">
        <header class="head">
          <div class="brand">
            <span class="brand-ico">${ICONS.cat}</span>
            <span class="brand-name">MIAW</span>
            <span class="brand-sub">REMOTE</span>
          </div>
          <button class="icon-btn close" type="button" aria-label="Fermer">${ICONS.close}</button>
        </header>
        <div class="status"><span class="dot"></span><span class="status-text">Initialisation…</span></div>
        <div class="qr-wrap"><div class="qr" role="img" aria-label="QR code de la télécommande"></div></div>
        <p class="hint">Scannez avec l'appareil photo du téléphone. Aucune application à installer.</p>
        <div class="link-row" hidden>
          <code class="link"></code>
          <button class="icon-btn copy" type="button" aria-label="Copier le lien" title="Copier le lien">${ICONS.copy}</button>
        </div>
        <div class="actions">
          <button class="btn primary open" type="button" disabled>${ICONS.external} Ouvrir</button>
          <button class="btn ghost renew" type="button">${ICONS.refresh} Nouveau code</button>
        </div>
        <details class="settings">
          <summary>Réglages</summary>
          <label class="lbl" for="mr-url">Adresse de la page télécommande</label>
          <input class="input" id="mr-url" type="url" inputmode="url" spellcheck="false" autocomplete="off" placeholder="https://pseudo.github.io/miaw-remote/" />
          <p class="tiny">Hébergez <b>index.html</b> sur GitHub Pages ou Netlify, puis collez son adresse ici.</p>
          <div class="settings-row"><button class="btn ghost small save" type="button">Enregistrer</button><span class="saved" hidden>Enregistré</span></div>
          <p class="error" hidden></p>
        </details>
        <footer class="foot"><span class="live-dot"></span>WebRTC direct · aucun serveur</footer>
        <div class="foot"><button class="btn ghost small" id="helpBtn" type="button">${ICONS.help} Aide</button></div>
      </section>
    </div>
  `;

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText =
    'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);
  }
  const container = document.createElement('div');
  container.innerHTML = TEMPLATE;
  shadow.appendChild(container);

  const $ = (selector) => shadow.querySelector(selector);
  const fab = $('.fab');
  const panel = $('.panel');
  const fabDot = $('.fab-dot');
  const statusDot = $('.dot');
  const statusText = $('.status-text');
  const qrBox = $('.qr');
  const linkRow = $('.link-row');
  const linkCode = $('.link');
  const copyBtn = $('.copy');
  const openBtn = $('.open');
  const renewBtn = $('.renew');
  const closeBtn = $('.close');
  const settings = $('.settings');
  const urlInput = $('#mr-url');
  const saveBtn = $('.save');
  const savedLabel = $('.saved');
  const errorLabel = $('.error');
  const wrap = $('.wrap');

  // Le raccourci ne sert que sur les pages de contenu (film, série, épisode…).
  // Il reste masqué sur l'accueil, les catalogues, la recherche, etc.
  const CONTENT_PATH =
    /^\/(?:film|films|serie|series|anime|animes|manga|mangas|documentaire|documentaires|spectacle|spectacles|collection|collections|saga|sagas|movie|movies|episode|episodes|saison|saisons|regarder|watch|tv)\/[^/?#]+/i;
  const PANEL_MODES = new Set(['normal', 'mini', 'hidden']);
  const MODE_CACHE_KEY = 'miaw.panel.mode';

  let mode = 'normal';
  let remoteImmersive = false;
  let windowFs = false;
  try {
    const cached = localStorage.getItem(MODE_CACHE_KEY);
    if (PANEL_MODES.has(cached)) mode = cached;
  } catch {
    /* stockage local indisponible */
  }

  function isContentPage() {
    return CONTENT_PATH.test(location.pathname);
  }

  function isImmersive() {
    if (remoteImmersive || windowFs) return true;
    if (
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement
    ) {
      return true;
    }
    // Plein écran CSS : le bouton "Plein écran" de miaw.tv agrandit la vidéo
    // sur toute la fenêtre sans utiliser l'API Fullscreen. document.*FullscreenElement
    // reste alors null, il faut détecter la vidéo qui recouvre la fenêtre.
    try {
      const video = document.querySelector('video');
      if (video && video.isConnected) {
        const cs = getComputedStyle(video);
        const r = video.getBoundingClientRect();
        const outOfFlow = cs.position === 'fixed' || cs.position === 'absolute';
        const fills =
          r.width >= window.innerWidth - 6 &&
          r.height >= window.innerHeight - 6 &&
          r.left <= 4 &&
          r.top <= 4;
        if (outOfFlow && fills) return true;
      }
    } catch {
      /* lecture du style indisponible */
    }
    return false;
  }

  // Le content script ne peut pas savoir si la fenêtre Chrome est en plein
  // écran (F11) : seul le service worker a accès à chrome.windows. On lui pose
  // la question à chaque redimensionnement, avec une petite temporisation.
  let fsTimer = null;
  function refreshWindowFullscreen() {
    try {
      chrome.runtime.sendMessage({ type: 'windowState' }, (response) => {
        if (chrome.runtime.lastError) return;
        const next = !!(response && response.fullscreen);
        if (next === windowFs) return;
        windowFs = next;
        applyVisibility();
      });
    } catch {
      /* runtime indisponible (extension rechargée) */
    }
  }

  function scheduleWindowFullscreenCheck(delay) {
    if (fsTimer) clearTimeout(fsTimer);
    fsTimer = setTimeout(refreshWindowFullscreen, delay);
  }

  function applyVisibility() {
    const visible = mode !== 'hidden' && isContentPage() && !isImmersive();
    host.style.display = visible ? 'block' : 'none';
    wrap.dataset.mode = mode;
    if (!visible && !panel.hidden) closePanel();
  }

  function setMode(value) {
    mode = PANEL_MODES.has(value) ? value : 'normal';
    try {
      localStorage.setItem(MODE_CACHE_KEY, mode);
    } catch {
      /* stockage local indisponible */
    }
    applyVisibility();
  }

  function loadMode() {
    try {
      chrome.storage.local.get('panelMode', (result) => {
        if (result && PANEL_MODES.has(result.panelMode)) setMode(result.panelMode);
        else applyVisibility();
      });
    } catch {
      applyVisibility();
    }
  }

  // Next.js change d'URL sans recharger la page : on surveille le chemin pour
  // masquer/afficher le raccourci au bon moment.
  let lastLocation = location.pathname + location.search;
  function checkRoute() {
    const next = location.pathname + location.search;
    if (next === lastLocation) return;
    lastLocation = next;
    applyVisibility();
  }
  setInterval(checkRoute, 900);

  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(type, applyVisibility);
  }
  window.addEventListener(
    'resize',
    () => scheduleWindowFullscreenCheck(80),
    { passive: true }
  );
  window.addEventListener('popstate', applyVisibility);
  if (window.navigation && window.navigation.addEventListener) {
    window.navigation.addEventListener('navigatesuccess', applyVisibility);
  }
  refreshWindowFullscreen();

  // Le bouton "Plein écran" de miaw.tv ne déclenche aucun événement
  // Fullscreen API : on réévalue après un clic pour détecter le plein écran CSS.
  document.addEventListener(
    'click',
    () => setTimeout(applyVisibility, 150),
    { passive: true }
  );

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.panelMode) setMode(changes.panelMode.newValue);
    });
  } catch {
    /* chrome.storage indisponible */
  }

  let currentPair = null;
  let currentUrl = '';
  let currentLink = '';
  let connected = false;
  let hasVideo = false;
  let lastQrLink = '';
  let settingsTouched = false;

  function setStatus(tone, text) {
    statusDot.dataset.tone = tone;
    statusText.textContent = text;
  }

  function setBusy(busy) {
    renewBtn.disabled = busy;
    saveBtn.disabled = busy;
  }

  function renderQr(link) {
    if (!link) {
      qrBox.innerHTML =
        '<div class="qr-empty">Renseignez l’adresse de la page télécommande dans les réglages.</div>';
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
    } catch (error) {
      qrBox.innerHTML = '<div class="qr-empty">QR code impossible à générer.</div>';
      lastQrLink = '';
    }
  }

  function render() {
    fabDot.hidden = !connected;

    if (!currentUrl) {
      setStatus('warn', 'Configurez l’adresse de la télécommande');
      renderQr('');
      linkRow.hidden = true;
      copyBtn.disabled = true;
      openBtn.disabled = true;
      if (!settingsTouched) settings.open = true;
      return;
    }

    currentLink = buildRemoteLink(currentUrl, currentPair);
    renderQr(currentLink);
    linkRow.hidden = !currentLink;
    linkCode.textContent = currentLink;
    linkCode.title = currentLink;
    copyBtn.disabled = !currentLink;
    openBtn.disabled = !currentLink;

    if (shadow.activeElement !== urlInput && urlInput.value !== currentUrl) {
      urlInput.value = currentUrl;
    }

    if (connected) {
      setStatus('ok', hasVideo ? 'Téléphone connecté' : 'Téléphone connecté · aucune vidéo');
    } else if (hasVideo) {
      setStatus('ready', 'Lecteur détecté — scannez le QR code');
    } else {
      setStatus('wait', 'Ouvrez une vidéo, puis scannez le QR code');
    }
  }

  async function load() {
    setStatus('wait', 'Connexion à l’extension…');
    try {
      const response = await chrome.runtime.sendMessage({ type: 'pair' });
      if (!response || !response.ok) throw new Error('no response');
      currentPair = response.pair;
      currentUrl = response.url || '';
      connected = !!response.connected;
      hasVideo = !!(response.state && response.state.state);
      if (!urlInput.value) urlInput.value = currentUrl;
      render();
    } catch {
      setStatus('warn', 'Rechargez la page miaw.tv');
    }
  }

  function openPanel() {
    panel.hidden = false;
    fab.setAttribute('aria-expanded', 'true');
    load();
  }

  function closePanel() {
    panel.hidden = true;
    fab.setAttribute('aria-expanded', 'false');
  }

  fab.addEventListener('click', (event) => {
    event.stopPropagation();
    if (panel.hidden) openPanel();
    else closePanel();
  });

  closeBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    closePanel();
  });

  copyBtn.addEventListener('click', async (event) => {
    event.stopPropagation();
    if (!currentLink) return;
    try {
      await navigator.clipboard.writeText(currentLink);
    } catch {
      const area = document.createElement('textarea');
      area.value = currentLink;
      area.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
      shadow.appendChild(area);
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

  openBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!currentLink) return;
    chrome.runtime.sendMessage({ type: 'open', url: currentLink }).catch(() => {});
  });

  renewBtn.addEventListener('click', async (event) => {
    event.stopPropagation();
    setBusy(true);
    try {
      const response = await chrome.runtime.sendMessage({ type: 'regenerate' });
      if (response && response.ok && response.pair) {
        currentPair = response.pair;
        lastQrLink = '';
        render();
      }
    } catch {
      setStatus('warn', 'Impossible de générer un nouveau code');
    } finally {
      setBusy(false);
    }
  });

  async function saveUrl() {
    const value = urlInput.value.trim();
    errorLabel.hidden = true;
    savedLabel.hidden = true;
    setBusy(true);
    try {
      const response = await chrome.runtime.sendMessage({ type: 'setUrl', url: value });
      if (response && response.ok) {
        currentUrl = response.url;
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
      setBusy(false);
    }
  }

  saveBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    saveUrl();
  });

  settings.addEventListener('toggle', () => {
    settingsTouched = true;
  });

  urlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveUrl();
    }
  });

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (panel.hidden) return;
      if (event.composedPath().includes(host)) return;
      closePanel();
    },
    true
  );

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) closePanel();
  });

  for (const type of ['pointerdown', 'click', 'keydown', 'keyup', 'wheel']) {
    host.addEventListener(type, (event) => event.stopPropagation());
  }
  host.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closePanel();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'peer') {
      connected = !!message.connected;
      render();
    } else if (message.type === 'pair' && message.pair) {
      currentPair = message.pair;
      lastQrLink = '';
      render();
    } else if (message.type === 'url' && typeof message.url === 'string') {
      currentUrl = message.url;
      lastQrLink = '';
      render();
    } else if (message.type === 'activity') {
      hasVideo = !!(message.state && message.state.state);
      render();
    } else if (message.type === 'panelMode') {
      setMode(message.value);
    } else if (message.type === 'immersive') {
      remoteImmersive = !!message.active;
      applyVisibility();
      // La fenêtre peut finir sa transition après le message : on recontrôle.
      scheduleWindowFullscreenCheck(400);
    }
  });

  applyVisibility();
  loadMode();
  load();
})();
