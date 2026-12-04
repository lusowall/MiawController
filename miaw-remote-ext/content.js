/* Agent de lecture : injecté dans miaw.tv et dans les iframes de lecteurs.
   Il trouve la plus grosse vidéo de sa frame, publie son état et applique les
   commandes envoyées par la télécommande. */
(() => {
  if (globalThis.__miawRemoteAgent) return;
  globalThis.__miawRemoteAgent = true;

  const MIAW_HOST = /(^|\.)miaw\.tv$/;
  const PLAYER_HOST = /(^|\.)(staticmoly\.me|fradov\.com|ofbax\.com|dotrab\.com|miwav\.net|vrodaz\.com|tapirov\.com|sadrip\.com|vromov\.com)$/;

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

  function applyCommand(name, value) {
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

  heartbeat = setInterval(() => report(), 1000);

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
