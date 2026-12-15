/* Agent de lecture : injecté dans miaw.tv et dans les iframes de lecteurs.
   Il trouve la plus grosse vidéo de sa frame, publie son état et applique les
   commandes envoyées par la télécommande. */
(() => {
  if (globalThis.__miawRemoteAgent) return;
  globalThis.__miawRemoteAgent = true;

  // Marqueur de diagnostic : permet de vérifier la version du script
  // réellement chargée dans l'onglet (console : document.documentElement
  // .dataset.miawRemoteAgent).
  try {
    document.documentElement.dataset.miawRemoteAgent =
      chrome.runtime.getManifest().version;
  } catch {
    /* manifeste indisponible */
  }

  const MIAW_HOST = /(^|\.)miaw\.tv$/;
  const PLAYER_HOST = /(^|\.)(staticmoly\.me|fradov\.com|ofbax\.com|dotrab\.com|miwav\.net|vrodaz\.com|tapirov\.com|sadrip\.com|vromov\.com|blinkflux\.lol|uqload\.vc|fxpy\.cc|vidzy\.org|vidzy\.cc|fluxora\.sbs|embedwave\.cc|nxsha\.app|cinesrc\.st|cineflix\.st|vidcore\.org|vidnest\.pro|vidflix\.club|vidprime\.top|moviez\.ac|heiwastream\.fr|aether\.bar|bright67\.online|zxcstream\.xyz)$/;

  const hostOf = (value) => {
    try {
      return new URL(value).hostname;
    } catch {
      return '';
    }
  };

  const ancestors = [...(location.ancestorOrigins || [])];
  let insideMiaw = MIAW_HOST.test(location.hostname) || ancestors.some((origin) => MIAW_HOST.test(hostOf(origin)));

  // Filet de sécurité pour les vieux navigateurs / frames sans ancestorOrigins.
  if (!insideMiaw && window !== window.top) {
    const referrer = hostOf(document.referrer);
    insideMiaw = MIAW_HOST.test(referrer) || PLAYER_HOST.test(referrer);
  }
  if (!insideMiaw) return;

  let lastReportAt = 0;
  let reportTimer = null;
  let heartbeat = null;
  let hadVideo = false;
  let deepCache = [];
  let deepAt = 0;
  let lastUiAt = 0;
  const hooked = new WeakSet();
  const EVENTS = [
    'play',
    'pause',
    'playing',
    'seeked',
    'volumechange',
    'ratechange',
    'durationchange',
    'loadedmetadata',
    'ended',
    'waiting',
    'canplay'
  ];

  function deepVideos() {
    const out = [];
    const seen = new Set();
    const walk = (root) => {
      if (!root || seen.has(root)) return;
      seen.add(root);
      try {
        root.querySelectorAll('video').forEach((video) => out.push(video));
        root.querySelectorAll('*').forEach((element) => {
          if (element.shadowRoot) walk(element.shadowRoot);
        });
      } catch {
        /* racine inaccessible */
      }
    };
    walk(document);
    return out;
  }

  function videos() {
    const light = [...document.querySelectorAll('video')];
    const now = Date.now();
    // Le scan profond (shadow DOM) est coûteux : on ne le lance que si aucune
    // vidéo « light » n'existe, et au plus une fois toutes les 1,5 s.
    if (!light.length && now - deepAt > 1500) {
      deepAt = now;
      deepCache = deepVideos();
    }
    if (!deepCache.length) return light;
    const merged = new Set(light);
    for (const video of deepCache) {
      if (video.isConnected) merged.add(video);
    }
    return [...merged];
  }

  function pick() {
    const candidates = [];
    for (const video of videos()) {
      if (!video || !video.isConnected) continue;
      const hasMedia = !!(video.currentSrc || video.src || video.srcObject);
      if (!hasMedia && video.readyState === 0) continue;
      const rect = video.getBoundingClientRect();
      const area = Math.max(0, rect.width * rect.height);
      const playing = !video.paused && !video.ended && video.readyState > 2;
      if (area === 0 && !playing && video.readyState === 0) continue;
      const score =
        (playing ? 1e9 : 0) +
        (hasMedia ? 1e6 : 0) +
        area +
        (video.readyState > 0 ? 1e4 : 0);
      candidates.push({ video, area, playing, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0] || null;
  }

  function send(message) {
    try {
      const promise = chrome.runtime.sendMessage(message);
      if (promise && typeof promise.catch === 'function') promise.catch(() => {});
    } catch {
      cleanup();
    }
  }

  function cleanup() {
    clearInterval(heartbeat);
    clearTimeout(reportTimer);
    reportTimer = null;
  }

  function report(force = false) {
    const now = Date.now();
    if (!force && now - lastReportAt < 250) {
      if (!reportTimer) {
        reportTimer = setTimeout(() => {
          reportTimer = null;
          report(true);
        }, 250);
      }
      return;
    }
    lastReportAt = now;

    let found = null;
    try {
      found = pick();
    } catch {
      found = null;
    }

    if (!found) {
      if (hadVideo) {
        hadVideo = false;
        send({ type: 'state', gone: true });
      }
      return;
    }

    const video = found.video;
    if (!hooked.has(video)) {
      hooked.add(video);
      for (const event of EVENTS) {
        video.addEventListener(event, () => report(true), { passive: true });
      }
    }

    hadVideo = true;
    send({
      type: 'state',
      score: found.score,
      title: document.title || '',
      state: {
        host: location.hostname || 'lecteur intégré',
        paused: !!video.paused,
        time: Number.isFinite(video.currentTime) ? video.currentTime : 0,
        duration:
          Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0,
        volume: Number.isFinite(video.volume) ? video.volume : 1,
        muted: !!video.muted,
        rate: Number.isFinite(video.playbackRate) ? video.playbackRate : 1,
        area: Math.round(found.area),
        title: document.title || ''
      }
    });
  }

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function play(video) {
    try {
      const promise = video.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch((error) => {
          if (error && error.name === 'NotAllowedError') {
            send({
              type: 'toast',
              message:
                'Lancez la lecture une fois sur le Chromebook, puis utilisez la télécommande.'
            });
          }
        });
      }
    } catch {
      /* lecteur qui refuse play() */
    }
  }

  function seek(video, time) {
    if (!Number.isFinite(time)) return;
    const duration =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const target = duration ? Math.min(time, duration - 0.25) : time;
    video.currentTime = Math.max(0, target);
  }

  // Plein écran du lecteur (et non de l'onglet). Si le navigateur refuse
  // requestFullscreen (pas de geste utilisateur), on agrandit la vidéo en CSS
  // et on demande au service worker de passer la fenêtre en plein écran.
  let cinema = null;
  const isTopFrame = window.top === window;
  let windowFsWanted = false;

  // Demande au service worker de mettre la fenêtre Chrome en plein écran :
  // c'est le seul moyen, sans geste local, de masquer la barre du navigateur.
  function requestWindowFullscreen(entering) {
    if (!isTopFrame) return;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    if (windowFsWanted === entering) return;
    windowFsWanted = entering;
    send({ type: 'windowFs', value: entering });
  }

  function exitCinema() {
    if (!cinema) return false;
    const { video, style } = cinema;
    cinema = null;
    if (style === null) video.removeAttribute('style');
    else video.setAttribute('style', style);
    send({ type: 'cinema', active: false });
    requestWindowFullscreen(false);
    return true;
  }

  function enterCinema(video) {
    cinema = { video, style: video.getAttribute('style') };
    Object.assign(video.style, {
      position: 'fixed',
      inset: '0',
      width: '100vw',
      height: '100vh',
      maxWidth: 'none',
      maxHeight: 'none',
      margin: '0',
      padding: '0',
      zIndex: '2147483647',
      background: '#000',
      objectFit: 'contain'
    });
    send({ type: 'cinema', active: true });
    requestWindowFullscreen(true);
  }

  const FULLSCREEN_LABEL_RE =
    /^(plein écran|quitter le plein écran|fullscreen|exit fullscreen|full screen|exit full screen)$/i;
  const EXIT_FULLSCREEN_RE =
    /^(quitter le plein écran|exit fullscreen|exit full screen)$/i;

  // Raccourci « f » du lecteur miaw.tv (le même que la touche physique).
  const KEY_F_INIT = {
    key: 'f',
    code: 'KeyF',
    keyCode: 70,
    which: 70,
    bubbles: true,
    cancelable: true,
    composed: true
  };

  function pressPlayerKeyF(video) {
    const target = video || document.querySelector('video') || document.body;
    try {
      const down = new KeyboardEvent('keydown', KEY_F_INIT);
      target.dispatchEvent(down);
      target.dispatchEvent(new KeyboardEvent('keyup', KEY_F_INIT));
      return down.defaultPrevented;
    } catch {
      return false;
    }
  }

  function isPlayerFullscreen(video) {
    if (
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement ||
      cinema
    ) {
      return true;
    }
    // Dans une iframe, une vidéo qui remplit l'iframe n'est pas en plein écran.
    if (!isTopFrame) return false;
    // Le libellé du bouton bascule quand miaw.tv est en plein écran, y compris
    // quand la vidéo est dans une iframe (aucune vidéo mesurable ici).
    try {
      for (const node of document.querySelectorAll('button, [role="button"]')) {
        const label = (node.getAttribute('aria-label') || '').trim();
        if (!EXIT_FULLSCREEN_RE.test(label)) continue;
        if (getComputedStyle(node).display !== 'none') return true;
      }
    } catch {
      /* lecture du style indisponible */
    }
    try {
      const node = (video && video.isConnected && video) || document.querySelector('video');
      if (!node) return false;
      const cs = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      const outOfFlow = cs.position === 'fixed' || cs.position === 'absolute';
      return (
        outOfFlow &&
        rect.width >= window.innerWidth - 6 &&
        rect.height >= window.innerHeight - 6 &&
        rect.left <= 4 &&
        rect.top <= 4
      );
    } catch {
      return false;
    }
  }

  // miaw.tv gère son plein écran en CSS via un bouton natif (aucune API
  // Fullscreen). Le cliquer reproduit exactement le comportement attendu et
  // fonctionne depuis un message de la télécommande, sans geste utilisateur.
  function findFullscreenToggle() {
    let fallback = null;
    for (const node of document.querySelectorAll('button, [role="button"]')) {
      const label = (node.getAttribute('aria-label') || node.getAttribute('title') || '').trim();
      if (!label || !FULLSCREEN_LABEL_RE.test(label)) continue;
      if (node.closest('#miaw-remote-root')) continue;
      if (isVisible(node)) return node;
      if (!fallback) fallback = node;
    }
    return fallback;
  }

  function clickNativeFullscreen(video) {
    const native = findFullscreenToggle();
    if (native) {
      try {
        native.click();
        return;
      } catch {
        /* on tente les méthodes suivantes */
      }
    }
    if (exitCinema()) return;
    if (document.fullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      return;
    }
    if (!video) return;
    const request = video.requestFullscreen || video.webkitRequestFullscreen;
    if (!request) {
      enterCinema(video);
      return;
    }
    let result;
    try {
      result = request.call(video);
    } catch {
      enterCinema(video);
      return;
    }
    Promise.resolve(result).catch(() => enterCinema(video));
  }

  let fsRequest = 0;

  function toggleFullscreen(video) {
    // 1. Le raccourci « f » : le plus proche de la touche physique. Sans geste
    //    utilisateur Chrome refuse le vrai Fullscreen API et miaw.tv bascule
    //    sur son plein écran CSS, qui remplit tout l'onglet.
    const wasFullscreen = isPlayerFullscreen(video);
    const ticket = ++fsRequest;

    const settle = (allowFallback) => {
      // Un appui plus récent a pris le relais : on ne fait rien.
      if (ticket !== fsRequest) return;
      const now = isPlayerFullscreen(video);
      if (now === wasFullscreen) {
        // Le raccourci n'a rien changé : on clique le bouton de la page.
        if (!allowFallback) return;
        clickNativeFullscreen(video);
        setTimeout(() => settle(false), 600);
        return;
      }
      // miaw.tv gère le plein écran CSS du lecteur : on complète avec la
      // fenêtre Chrome pour masquer la barre du navigateur, comme la touche f.
      requestWindowFullscreen(now);
    };

    if (pressPlayerKeyF(video)) {
      setTimeout(() => settle(true), 600);
      return;
    }
    // 2. Bouton « Plein écran » de la page, puis méthodes génériques.
    clickNativeFullscreen(video);
    setTimeout(() => settle(false), 600);
  }

  function isVisible(element) {
    if (!element || !element.isConnected) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const style = getComputedStyle(element);
    return (
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      Number(style.opacity) !== 0
    );
  }

  // En plein écran, miaw.tv replie la fiche du lecteur : les boutons de
  // versions et de lecteurs existent toujours dans la page mais mesurent 0 px.
  // Un clic programmé fonctionne quand même, on les garde donc disponibles
  // pour que la télécommande puisse encore changer de lecteur.
  function isUsable(element) {
    if (!element || !element.isConnected) return false;
    const style = getComputedStyle(element);
    return (
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      Number(style.opacity) !== 0
    );
  }

  const SKIP_INTRO_RE =
    /(passer|sauter|ignorer)\s+(l['’]\s*|le\s+)?(introduction|intro|g[ée]n[ée]rique)|skip\s+(the\s+)?(intro|opening)/i;
  // Le lecteur miaw.tv affiche « Passer le récap » quand TheIntroDB fournit un
  // segment « recap » (résumé des épisodes précédents).
  const SKIP_RECAP_RE =
    /(passer|sauter|ignorer)\s+(le\s+|la\s+)?(r[ée]cap|r[ée]sum[ée])|skip\s+(the\s+)?recap/i;
  const NEXT_EPISODE_RE =
    /^(?:[▶►]\s*)?(?:(?:épisode|episode)\s+suivant|suivant|next\s+episode)\b/i;
  const EPISODE_CODE_RE = /\bS\d{1,2}\s*E\d{1,3}\b/i;

  function findSkipButton(re) {
    for (const node of document.querySelectorAll('button,a,[role="button"]')) {
      if (!isVisible(node)) continue;
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      const label = (node.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (
        (text && text.length < 80 && re.test(text)) ||
        (label && label.length < 80 && re.test(label))
      ) {
        return node;
      }
    }
    return null;
  }

  function findSkipIntro() {
    return findSkipButton(SKIP_INTRO_RE);
  }

  function findSkipRecap() {
    return findSkipButton(SKIP_RECAP_RE);
  }

  function findNextEpisode() {
    for (const node of document.querySelectorAll(
      'a[href*="/episode/"],button,[role="button"]'
    )) {
      if (!isVisible(node)) continue;
      const href = node.getAttribute('href') || '';
      const episodeHref = /\/episode\//.test(href);
      const label = (node.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();

      for (const candidate of [label, text]) {
        if (!candidate || candidate.length > 90) continue;
        if (!NEXT_EPISODE_RE.test(candidate)) continue;
        // « Épisode suivant · S01E02 » ou « Suivant · S01E02 » côté mobile :
        // le lien d'épisode ou le code SxxExx évite d'afficher ce bouton sur
        // un film ou sur un simple « Suivant » de pagination.
        if (
          episodeHref ||
          EPISODE_CODE_RE.test(candidate) ||
          /(?:épisode|episode)\s+suivant|next\s+episode/i.test(candidate)
        ) {
          return node;
        }
      }
    }
    return null;
  }

  const clampText = (value, max) =>
    String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

  // La page /regarder de miaw.tv expose deux sélecteurs :
  //   [data-testid="player-versions"]  → boutons VF / VOSTFR / VO
  //   [data-testid="player-list"]      → boutons de lecteurs (data-entry)
  function versionNodes() {
    return document.querySelectorAll(
      '[data-testid="player-versions"] button, [data-testid="player-versions"] [role="radio"]'
    );
  }

  function sourceNodes() {
    return document.querySelectorAll(
      '[data-testid="player-list"] button[data-entry], [data-testid="player-list"] [data-entry][role="radio"], ' +
        '[data-testid="player-rows"] button[data-entry], [data-testid="player-rows"] [data-entry][role="radio"]'
    );
  }

  function readVersions() {
    const out = [];
    const seen = new Set();
    for (const node of versionNodes()) {
      if (!isUsable(node)) continue;
      const label = clampText(node.getAttribute('aria-label') || node.textContent, 28);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      out.push({
        label,
        active:
          node.getAttribute('aria-checked') === 'true' ||
          node.getAttribute('aria-pressed') === 'true'
      });
    }
    return out;
  }

  function readSources() {
    const out = [];
    const seen = new Set();
    for (const node of sourceNodes()) {
      if (!isUsable(node)) continue;
      const entry = clampText(node.getAttribute('data-entry'), 120);
      if (!entry || seen.has(entry)) continue;
      seen.add(entry);
      const aria = clampText(node.getAttribute('aria-label'), 90);
      const text = clampText(node.textContent, 90);
      const raw = aria || text;
      const parts = raw.split(/\s+(?:·|•|–|—|-)\s+/).filter(Boolean);
      const language =
        parts.find((part) => /^(vf|vo|vostfr|vost|multi|fr|en)$/i.test(part)) || '';
      let name = parts.length > 1 ? parts[parts.length - 1] : raw;
      if (language && name.toLowerCase() === language.toLowerCase()) name = raw;
      out.push({
        entry,
        name: clampText(name || raw, 40),
        language: language ? language.toUpperCase() : '',
        hd: /\bHD\b/i.test(aria + ' ' + text),
        active:
          node.getAttribute('aria-checked') === 'true' ||
          node.getAttribute('aria-pressed') === 'true'
      });
    }
    return out;
  }

  function findVersion(value) {
    const wanted = String(value || '').trim().toLowerCase();
    if (!wanted) return null;
    let exact = null;
    let partial = null;
    for (const node of versionNodes()) {
      if (!isUsable(node)) continue;
      const label = clampText(
        node.getAttribute('aria-label') || node.textContent,
        28
      ).toLowerCase();
      if (label === wanted) {
        if (isVisible(node)) return node;
        exact = exact || node;
      } else if (!partial && label.includes(wanted)) {
        partial = node;
      }
    }
    return exact || partial;
  }

  function findSource(value) {
    const wanted = String(value || '').trim();
    if (!wanted) return null;
    let exact = null;
    let partial = null;
    for (const node of document.querySelectorAll(
      'button[data-entry], [data-entry][role="radio"]'
    )) {
      if (!isUsable(node)) continue;
      const entry = clampText(node.getAttribute('data-entry'), 120);
      if (entry === wanted) {
        if (isVisible(node)) return node;
        exact = exact || node;
        continue;
      }
      const label = clampText(node.getAttribute('aria-label') || node.textContent, 90);
      if (label === wanted) {
        if (isVisible(node)) return node;
        exact = exact || node;
      } else if (!partial && label.includes(wanted)) {
        partial = node;
      }
    }
    return exact || partial;
  }

  let lastUiKey = '';
  let lastUiSentAt = 0;

  function reportUi(force = false) {
    let skipIntro = false;
    let skipRecap = false;
    let nextEpisode = false;
    let versions = [];
    let sources = [];
    try {
      skipIntro = !!findSkipIntro();
    } catch {
      skipIntro = false;
    }
    try {
      skipRecap = !!findSkipRecap();
    } catch {
      skipRecap = false;
    }
    try {
      nextEpisode = !!findNextEpisode();
    } catch {
      nextEpisode = false;
    }
    try {
      versions = readVersions();
    } catch {
      versions = [];
    }
    try {
      sources = readSources();
    } catch {
      sources = [];
    }
    const key = JSON.stringify([
      skipIntro,
      skipRecap,
      nextEpisode,
      versions.map((item) => item.label + ':' + item.active),
      sources.map((item) => item.entry + ':' + item.active)
    ]);
    const now = Date.now();
    // On republie aussi périodiquement une interface inchangée : l'offscreen
    // oublie les frames muettes depuis plus de 6 s, ce qui faisait disparaître
    // les boutons « épisode suivant » / « lecteur » au bout de quelques secondes.
    const stale = now - lastUiSentAt > 4000;
    if (!force && !stale && key === lastUiKey) return;
    lastUiKey = key;
    lastUiSentAt = now;
    send({ type: 'ui', skipIntro, skipRecap, nextEpisode, versions, sources });
  }

  // Attend le rendu React après un clic avant de republier l'état.
  function reportUiSoon() {
    reportUi(true);
    setTimeout(() => reportUi(true), 320);
    setTimeout(() => reportUi(true), 1100);
  }

  function applyCommand(name, value) {
    // Certaines actions vivent dans la page (épisode suivant) et pas dans la
    // frame qui contient la vidéo : on les traite avant d'exiger une vidéo.
    if (name === 'next') {
      const next = findNextEpisode();
      if (!next) return false;
      next.click();
      reportUiSoon();
      return true;
    }
    if (name === 'skipIntro') {
      const skip = findSkipIntro();
      if (!skip) return false;
      skip.click();
      reportUiSoon();
      return true;
    }
    if (name === 'skipRecap') {
      const skip = findSkipRecap();
      if (!skip) return false;
      skip.click();
      reportUiSoon();
      return true;
    }
    if (name === 'version') {
      const version = findVersion(value);
      if (!version) return false;
      version.click();
      reportUiSoon();
      return true;
    }
    if (name === 'source') {
      const source = findSource(value);
      if (!source) return false;
      source.click();
      reportUiSoon();
      return true;
    }

    if (name === 'fs') {
      // Le plein écran vit dans la page miaw.tv (raccourci « f » / bouton),
      // pas forcément dans la frame qui contient la vidéo.
      const current = pick();
      toggleFullscreen(current ? current.video : null);
      return true;
    }

    const found = pick();
    if (!found) return false;
    const video = found.video;

    switch (name) {
      case 'toggle':
        if (video.paused || video.ended) play(video);
        else video.pause();
        break;
      case 'play':
        play(video);
        break;
      case 'pause':
        video.pause();
        break;
      case 'seek':
        seek(video, (Number(video.currentTime) || 0) + Number(value || 0));
        break;
      case 'seekTo':
        seek(video, Number(value));
        break;
      case 'volume':
        video.muted = false;
        video.volume = clamp(Number(value), 0, 1);
        break;
      case 'mute':
        video.muted = !video.muted;
        break;
      case 'rate':
        video.playbackRate = clamp(Number(value) || 1, 0.25, 4);
        break;
      default:
        return false;
    }

    report(true);
    return true;
  }

  heartbeat = setInterval(() => {
    report();
    const now = Date.now();
    if (now - lastUiAt > 1500) {
      lastUiAt = now;
      reportUi();
    }
  }, 1000);

  document.addEventListener('fullscreenchange', () => {
    send({ type: 'cinema', active: !!document.fullscreenElement || !!cinema });
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return;

    if (message.type === 'report') {
      report(true);
      if (sendResponse) sendResponse({ ok: true });
      return;
    }

    if (message.type !== 'cmd') return;
    let ok = false;
    try {
      ok = applyCommand(message.name, message.value);
    } catch (error) {
      ok = false;
    }
    if (sendResponse) sendResponse({ ok });
  });

  window.addEventListener(
    'pagehide',
    () => {
      send({ type: 'state', gone: true });
    },
    { once: true }
  );

  report(true);
})();
