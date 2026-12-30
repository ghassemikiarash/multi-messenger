const crypto = require('crypto');

const BROWSER_PRESETS = [
  {
    id: 'chrome-156-win',
    label: 'Chrome 156 (Windows 11 - Native Engine Match)',
    engine: 'Chrome',
    major: '156',
    fullVersion: '156.0.8078.129',
    platform: 'Win32',
    chPlatform: 'Windows',
    chPlatformVersion: '15.0.0',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  },
  {
    id: 'chrome-156-linux',
    label: 'Chrome 156 (Linux x86_64 - Match VPN Stack)',
    engine: 'Chrome',
    major: '156',
    fullVersion: '156.0.8078.129',
    platform: 'Linux x86_64',
    chPlatform: 'Linux',
    chPlatformVersion: '6.8.0',
    ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  },
  {
    id: 'chrome-156-mac',
    label: 'Chrome 156 (macOS)',
    engine: 'Chrome',
    major: '156',
    fullVersion: '156.0.8078.129',
    platform: 'MacIntel',
    chPlatform: 'macOS',
    chPlatformVersion: '14.5.0',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  },
  {
    id: 'edge-156-win',
    label: 'Edge 156 (Windows 11)',
    engine: 'Edge',
    major: '156',
    fullVersion: '156.0.8078.129',
    platform: 'Win32',
    chPlatform: 'Windows',
    chPlatformVersion: '15.0.0',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Edg/156.0.0.0',
  },
  {
    id: 'chrome-131-linux',
    label: 'Chrome 131 (Linux x86_64 - Match VPN Stack)',
    engine: 'Chrome',
    major: '131',
    fullVersion: '131.0.6778.109',
    platform: 'Linux x86_64',
    chPlatform: 'Linux',
    chPlatformVersion: '6.8.0',
    ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  },
  {
    id: 'chrome-132-linux',
    label: 'Chrome 132 (Linux x86_64 - Match VPN Stack)',
    engine: 'Chrome',
    major: '132',
    fullVersion: '132.0.6834.83',
    platform: 'Linux x86_64',
    chPlatform: 'Linux',
    chPlatformVersion: '6.8.0',
    ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
  },
  {
    id: 'chrome-131-win',
    label: 'Chrome 131 (Windows 11)',
    engine: 'Chrome',
    major: '131',
    fullVersion: '131.0.6778.109',
    platform: 'Win32',
    chPlatform: 'Windows',
    chPlatformVersion: '15.0.0',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  },
  {
    id: 'chrome-132-win',
    label: 'Chrome 132 (Windows 11 - High Trust)',
    engine: 'Chrome',
    major: '132',
    fullVersion: '132.0.6834.83',
    platform: 'Win32',
    chPlatform: 'Windows',
    chPlatformVersion: '15.0.0',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
  },
  {
    id: 'chrome-133-win',
    label: 'Chrome 133 (Windows 11)',
    engine: 'Chrome',
    major: '133',
    fullVersion: '133.0.6943.53',
    platform: 'Win32',
    chPlatform: 'Windows',
    chPlatformVersion: '15.0.0',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
  },
  {
    id: 'edge-131-win',
    label: 'Edge 131 (Windows 11)',
    engine: 'Edge',
    major: '131',
    fullVersion: '131.0.2903.86',
    platform: 'Win32',
    chPlatform: 'Windows',
    chPlatformVersion: '15.0.0',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  },
  {
    id: 'chrome-131-mac',
    label: 'Chrome 131 (macOS)',
    engine: 'Chrome',
    major: '131',
    fullVersion: '131.0.6778.109',
    platform: 'MacIntel',
    chPlatform: 'macOS',
    chPlatformVersion: '14.5.0',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  },
  {
    id: 'firefox-133-win',
    label: 'Firefox 133 (Windows 11)',
    engine: 'Firefox',
    major: '133',
    fullVersion: '133.0',
    platform: 'Win32',
    chPlatform: 'Windows',
    chPlatformVersion: '15.0.0',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  },
];

// Only Chromium-family 156 presets are picked for random generation so HTTP/2 + TLS + V8 match 100%
const RANDOM_BROWSER_PRESETS = BROWSER_PRESETS.filter((p) => p.major === '156' && p.platform === 'Win32' && p.engine !== 'Firefox');

const WEBGL_PROFILES = [
  {
    vendor: 'Google Inc. (NVIDIA)',
    renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    extensions: 40,
  },
  {
    vendor: 'Google Inc. (NVIDIA)',
    renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    extensions: 42,
  },
  {
    vendor: 'Google Inc. (NVIDIA)',
    renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 Ti (0x00002182) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    extensions: 39,
  },
  {
    vendor: 'Google Inc. (AMD)',
    renderer: 'ANGLE (AMD, AMD Radeon RX 6700 XT (0x000073DF) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    extensions: 39,
  },
  {
    vendor: 'Google Inc. (Intel)',
    renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    extensions: 38,
  },
];

const LINUX_WEBGL_PROFILES = [
  {
    vendor: 'Google Inc. (NVIDIA Corporation)',
    renderer: 'ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 3060/PCIe/SSE2, OpenGL 4.6.0)',
    extensions: 39,
  },
  {
    vendor: 'Google Inc. (AMD)',
    renderer: 'ANGLE (AMD, AMD Radeon RX 6700 XT (radeonsi, navi22, LLVM 17.0.6, DRM 3.57, 6.8.0), OpenGL 4.6)',
    extensions: 38,
  },
  {
    vendor: 'Google Inc. (Intel)',
    renderer: 'ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2), OpenGL 4.6)',
    extensions: 37,
  },
];

const SCREEN_PROFILES = [
  { width: 1920, height: 1080, availWidth: 1920, availHeight: 1032, windowWidth: 1904, windowHeight: 1032 },
  { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, windowWidth: 1880, windowHeight: 1010 },
  { width: 2560, height: 1440, availWidth: 2560, availHeight: 1392, windowWidth: 2520, windowHeight: 1370 },
  { width: 2560, height: 1440, availWidth: 2560, availHeight: 1400, windowWidth: 2500, windowHeight: 1360 },
  { width: 1680, height: 1050, availWidth: 1680, availHeight: 1002, windowWidth: 1650, windowHeight: 990 },
];

function randHex(bytes = 4) {
  return crypto.randomBytes(bytes).toString('hex');
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function defaultFingerprint() {
  const b = BROWSER_PRESETS[0];
  return {
    enabled: false,
    preset: b.id,
    canvas: {
      toDataURL: 'e1561ec7',
      getImageData: '0, 127, 255',
    },
    webgl: {
      vendor: 'Google Inc. (NVIDIA)',
      renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      extensions: 40,
    },
    audio: {
      startRendering: '35.749972093850374',
    },
    fonts: {
      measureText: '48 / 101',
    },
    browser: {
      headersUa: b.ua,
      jsUa: b.ua,
      engine: b.engine,
      platform: b.platform,
    },
    screen: {
      colorDepth: 24,
      pixelDepth: 24,
      width: 1920,
      height: 1080,
      availWidth: 1920,
      availHeight: 1032,
      top: 0,
      left: 0,
      availTop: 0,
      availLeft: 0,
      windowWidth: 1904,
      windowHeight: 1032,
    },
    hardware: {
      hardwareConcurrency: 12,
      deviceMemory: '16',
      maxTouchPoints: 0,
      architecture: 'x86',
    },
    math: {
      seed: 'b7d84261',
    },
    scripts: {
      webrtc: 'masked',
      adblock: 'disabled',
    },
  };
}

function generateRandomFingerprint(presetId) {
  const b = (presetId && BROWSER_PRESETS.find((x) => x.id === presetId)) || pickRandom(RANDOM_BROWSER_PRESETS);
  const isLinux = b.platform === 'Linux x86_64' || /Linux/i.test(b.ua);
  const isMac = b.platform === 'MacIntel' || /Macintosh/i.test(b.ua);
  const macGl = {
    vendor: 'Google Inc. (Apple)',
    renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
    extensions: 37,
  };
  const gl = isMac ? macGl : pickRandom(isLinux ? LINUX_WEBGL_PROFILES : WEBGL_PROFILES);
  const scr = isMac
    ? { width: 1440, height: 900, availWidth: 1440, availHeight: 875, windowWidth: 1420, windowHeight: 850 }
    : pickRandom(SCREEN_PROFILES);
  const cores = pickRandom([8, 12, 16]);
  const isFirefox = b.engine === 'Firefox';
  const r = Math.floor(Math.random() * 256);
  const g = Math.floor(Math.random() * 256);
  const bl = Math.floor(Math.random() * 256);
  const audioBase = (35.74 + Math.random() * 0.02).toFixed(15);
  const matchedFonts = isLinux ? (38 + Math.floor(Math.random() * 14)) : (48 + Math.floor(Math.random() * 18));

  return {
    enabled: true,
    preset: b.id,
    canvas: {
      toDataURL: randHex(4),
      getImageData: `${r}, ${g}, ${bl}`,
    },
    webgl: {
      vendor: gl.vendor,
      renderer: gl.renderer,
      extensions: gl.extensions + Math.floor(Math.random() * 3) - 1,
    },
    audio: {
      startRendering: audioBase,
    },
    fonts: {
      measureText: `${matchedFonts} / 101`,
    },
    browser: {
      headersUa: b.ua,
      jsUa: b.ua,
      engine: b.engine,
      platform: b.platform,
    },
    screen: {
      colorDepth: 24,
      pixelDepth: 24,
      width: scr.width,
      height: scr.height,
      availWidth: scr.availWidth,
      availHeight: scr.availHeight,
      top: 0,
      left: 0,
      availTop: 0,
      availLeft: 0,
      windowWidth: scr.windowWidth,
      windowHeight: scr.windowHeight,
    },
    hardware: {
      hardwareConcurrency: cores,
      deviceMemory: isFirefox ? 'N/A' : String(pickRandom([8, 16, 32])),
      maxTouchPoints: 0,
      architecture: isFirefox ? 'N/A' : (isMac ? 'arm' : 'x86'),
    },
    math: {
      seed: randHex(4),
    },
    scripts: {
      webrtc: 'masked',
      adblock: 'disabled',
    },
  };
}

function getClientHintsMeta(fp) {
  if (!fp || !fp.browser) return null;
  const ua = fp.browser.headersUa || fp.browser.jsUa || '';
  const isFf = fp.browser.engine === 'Firefox' || /Firefox\//i.test(ua);
  if (isFf) return null;

  const preset = BROWSER_PRESETS.find((p) => p.id === fp.preset);
  const chromeMatch = ua.match(/Chrome\/(\d+)/i);
  const edgMatch = ua.match(/Edg\/(\d+)/i);
  const major = (chromeMatch && chromeMatch[1]) || (preset && preset.major) || '131';
  const fullVer = (preset && preset.fullVersion) || `${major}.0.0.0`;
  const isMac = fp.browser.platform === 'MacIntel' || /Macintosh/i.test(ua);
  const isLinux = fp.browser.platform === 'Linux x86_64' || /Linux/i.test(ua);
  const chPlatform = isMac ? 'macOS' : (isLinux ? 'Linux' : 'Windows');
  const chPlatformVersion = isMac ? '14.5.0' : (isLinux ? '6.8.0' : '15.0.0');
  const arch = isMac ? 'arm' : ((fp.hardware && fp.hardware.architecture && fp.hardware.architecture !== 'N/A') ? fp.hardware.architecture : 'x86');

  const brands = fp.preset === 'chrome-156-win'
    ? [{ brand: 'Not:A-Brand', version: '8' }, { brand: 'Chromium', version: major }]
    : [{ brand: 'Chromium', version: major }, { brand: 'Not_A Brand', version: '24' }];
  const fullVersionList = fp.preset === 'chrome-156-win'
    ? [{ brand: 'Not:A-Brand', version: '8.0.0.0' }, { brand: 'Chromium', version: fullVer }]
    : [{ brand: 'Chromium', version: fullVer }, { brand: 'Not_A Brand', version: '24.0.0.0' }];
  if (fp.preset === 'chrome-156-win') {
    // Keep native Chromium brands so HTTP Sec-CH-UA matches navigator.userAgentData 100%
  } else if (edgMatch || fp.browser.engine === 'Edge') {
    const eMajor = (edgMatch && edgMatch[1]) || major;
    brands.unshift({ brand: 'Microsoft Edge', version: eMajor });
    fullVersionList.unshift({ brand: 'Microsoft Edge', version: fullVer });
  } else {
    brands.unshift({ brand: 'Google Chrome', version: major });
    fullVersionList.unshift({ brand: 'Google Chrome', version: fullVer });
  }

  return {
    brands,
    fullVersionList,
    platform: chPlatform,
    platformVersion: chPlatformVersion,
    architecture: arch,
    bitness: '64',
    model: '',
    mobile: false,
    wow64: false,
    secChUa: brands.map((b) => `"${b.brand}";v="${b.version}"`).join(', '),
    secChUaPlatform: `"${chPlatform}"`,
    secChUaMobile: '?0',
  };
}

function sanitizeFingerprint(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const def = defaultFingerprint();
  const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const str = (v, fallback) => (v != null && String(v).trim() ? String(v).trim().slice(0, 500) : fallback);

  const c = raw.canvas || {};
  const w = raw.webgl || {};
  const a = raw.audio || {};
  const f = raw.fonts || {};
  const b = raw.browser || {};
  const s = raw.screen || {};
  const h = raw.hardware || {};
  const m = raw.math || {};
  const sc = raw.scripts || {};

  const webrtcVal = ['enabled', 'masked', 'disabled'].includes(sc.webrtc) ? sc.webrtc : def.scripts.webrtc;
  const adblockVal = ['disabled', 'enabled'].includes(sc.adblock) ? sc.adblock : def.scripts.adblock;

  return {
    enabled: !!raw.enabled,
    preset: str(raw.preset, def.preset),
    canvas: {
      toDataURL: str(c.toDataURL, def.canvas.toDataURL),
      getImageData: str(c.getImageData, def.canvas.getImageData),
    },
    webgl: {
      vendor: str(w.vendor, def.webgl.vendor),
      renderer: str(w.renderer, def.webgl.renderer),
      extensions: Math.max(1, Math.min(80, Math.round(num(w.extensions, def.webgl.extensions)))),
    },
    audio: {
      startRendering: str(a.startRendering, def.audio.startRendering),
    },
    fonts: {
      measureText: str(f.measureText, def.fonts.measureText),
    },
    browser: {
      headersUa: str(b.headersUa, def.browser.headersUa),
      jsUa: str(b.jsUa, def.browser.jsUa),
      engine: str(b.engine, def.browser.engine),
      platform: str(b.platform, def.browser.platform),
    },
    screen: {
      colorDepth: num(s.colorDepth, def.screen.colorDepth),
      pixelDepth: num(s.pixelDepth, def.screen.pixelDepth),
      width: num(s.width, def.screen.width),
      height: num(s.height, def.screen.height),
      availWidth: num(s.availWidth, def.screen.availWidth),
      availHeight: num(s.availHeight, def.screen.availHeight),
      top: num(s.top, def.screen.top),
      left: num(s.left, def.screen.left),
      availTop: num(s.availTop, def.screen.availTop),
      availLeft: num(s.availLeft, def.screen.availLeft),
      windowWidth: num(s.windowWidth, def.screen.windowWidth),
      windowHeight: num(s.windowHeight, def.screen.windowHeight),
    },
    hardware: {
      hardwareConcurrency: Math.max(1, Math.min(64, Math.round(num(h.hardwareConcurrency, def.hardware.hardwareConcurrency)))),
      deviceMemory: str(h.deviceMemory, def.hardware.deviceMemory),
      maxTouchPoints: Math.max(0, Math.min(20, Math.round(num(h.maxTouchPoints, def.hardware.maxTouchPoints)))),
      architecture: str(h.architecture, def.hardware.architecture),
    },
    math: {
      seed: str(m.seed, def.math.seed),
    },
    scripts: {
      webrtc: webrtcVal,
      adblock: adblockVal,
    },
  };
}

function buildFingerprintInjectionScript(fp, geo) {
  const fpEnabled = !!(fp && fp.enabled);
  const hasGeo = !!(geo && (geo.timezone || geo.locale || (geo.lat != null && geo.lon != null)));
  const defaultChMeta = {
    brands: [
      { brand: 'Not/A)Brand', version: '8' },
      { brand: 'Chromium', version: '156' },
      { brand: 'Google Chrome', version: '156' },
    ],
    fullVersionList: [
      { brand: 'Not/A)Brand', version: '8.0.0.0' },
      { brand: 'Chromium', version: '156.0.8078.129' },
      { brand: 'Google Chrome', version: '156.0.8078.129' },
    ],
    platform: 'Windows',
    platformVersion: '15.0.0',
    architecture: 'x86',
    bitness: '64',
  };
  const chMeta = fpEnabled ? getClientHintsMeta(fp) : defaultChMeta;
  const langList = hasGeo && Array.isArray(geo.languages) && geo.languages.length
    ? geo.languages
    : (hasGeo && geo.locale ? [geo.locale, 'en'] : null);
  const primaryLang = (hasGeo && geo.locale) || (langList && langList[0]) || '';
  const tz = (hasGeo && geo.timezone) ? String(geo.timezone) : '';
  const lat = (hasGeo && geo.lat != null) ? Number(geo.lat) : null;
  const lon = (hasGeo && geo.lon != null) ? Number(geo.lon) : null;
  const cfg = JSON.stringify({ fp: fpEnabled ? fp : null, fpEnabled, chMeta, langList, primaryLang, tz, lat, lon });

  return `(function(){
    const INSTALLED_SYM = Symbol.for('mm.fp.i');
    const WIN_SYM = Symbol.for('mm.fp.w');
    if (window[INSTALLED_SYM]) return;
    try { Object.defineProperty(window, INSTALLED_SYM, { value: true, enumerable: false, configurable: false }); } catch { return; }

    const { fp: FP, fpEnabled: FP_ON, chMeta: CH, langList: LANGS, primaryLang: LANG, tz: TZ, lat: LAT, lon: LON } = ${cfg};

    function hashStr(s) {
      let h = 2166136261 >>> 0;
      const str = String(s || '');
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
      return h >>> 0;
    }

    const _href = String((typeof location !== 'undefined' && location.href) || '').toLowerCase();
    const IS_CAPTCHA_FRAME =
      _href.includes('challenges.cloudflare.com') ||
      _href.includes('arkoselabs.com') ||
      _href.includes('funcaptcha.com') ||
      _href.includes('google.com/recaptcha') ||
      _href.includes('gstatic.com/recaptcha') ||
      _href.includes('recaptcha.net/');
    if (!FP_ON && IS_CAPTCHA_FRAME) return;

    const isNativeWinPreset = !!(FP_ON && FP && FP.preset === 'chrome-156-win');
    const NEEDS_PATCH = !!((FP_ON && !isNativeWinPreset) || TZ || LANG || LANGS || (LAT !== null && LON !== null));
    const nativeStrMap = new WeakMap();
    function patchFnToString(win) {
      if (!NEEDS_PATCH || !win || !win.Function || !win.Function.prototype) return;
      try {
        const orig = win.Function.prototype.toString;
        if (nativeStrMap.has(orig)) return;
        const proxyToString = new Proxy(orig, {
          apply(target, thisArg, args) {
            if (nativeStrMap.has(thisArg)) return nativeStrMap.get(thisArg);
            return Reflect.apply(target, thisArg, args);
          },
        });
        win.Function.prototype.toString = proxyToString;
        nativeStrMap.set(proxyToString, 'function toString() { [native code] }');
      } catch {}
    }

    function markNative(fn, name) {
      if (NEEDS_PATCH && typeof fn === 'function') {
        try { nativeStrMap.set(fn, 'function ' + name + '() { [native code] }'); } catch {}
        try { Object.defineProperty(fn, 'name', { value: name, configurable: true }); } catch {}
      }
      return fn;
    }

    function defGetter(proto, prop, fn) {
      if (!proto) return;
      try {
        Object.defineProperty(proto, prop, { get: markNative(fn, 'get ' + prop), enumerable: true, configurable: true });
      } catch {}
    }

    const applyToWindow = (win) => {
      if (!win || win[WIN_SYM]) return;
      try { Object.defineProperty(win, WIN_SYM, { value: true, enumerable: false, configurable: false }); } catch { return; }
      patchFnToString(win);

    // 0. Timezone & Geolocation (replaces CDP Emulation overrides so no debugger is attached)
    if (TZ) {
      try {
        const OrigDTF = win.Intl && win.Intl.DateTimeFormat;
        if (OrigDTF) {
          const tzCache = new Map();
          const getOffsetMin = (ms) => {
            const key = Math.floor(ms / 60000);
            if (tzCache.has(key)) return tzCache.get(key);
            try {
              const parts = new OrigDTF('en-US', { timeZone: TZ, timeZoneName: 'shortOffset' }).formatToParts(ms);
              const p = parts.find((x) => x.type === 'timeZoneName');
              const m = p && p.value && p.value.match(/GMT([+-])(\\d{1,2})(?::(\\d{2}))?/);
              let off = 0;
              if (m) {
                const sign = m[1] === '+' ? -1 : 1; // getTimezoneOffset is UTC - local
                off = sign * (parseInt(m[2], 10) * 60 + parseInt(m[3] || '0', 10));
              }
              tzCache.set(key, off);
              return off;
            } catch { return 0; }
          };
          const PatchedDTF = function(locales, options) {
            const opts = options ? Object.assign({}, options) : {};
            if (!opts.timeZone) opts.timeZone = TZ;
            return new OrigDTF(locales, opts);
          };
          PatchedDTF.prototype = OrigDTF.prototype;
          PatchedDTF.supportedLocalesOf = OrigDTF.supportedLocalesOf.bind(OrigDTF);
          win.Intl.DateTimeFormat = markNative(PatchedDTF, 'DateTimeFormat');
          if (win.Date && win.Date.prototype) {
            win.Date.prototype.getTimezoneOffset = markNative(function() {
              const t = this.getTime();
              return isNaN(t) ? NaN : getOffsetMin(t);
            }, 'getTimezoneOffset');
            const formatTzStr = function(date, mode) {
              const t = date.getTime();
              if (isNaN(t)) return 'Invalid Date';
              const offMin = getOffsetMin(t);
              const sign = offMin <= 0 ? '+' : '-';
              const abs = Math.abs(offMin);
              const hh = String(Math.floor(abs / 60)).padStart(2, '0');
              const mm = String(abs % 60).padStart(2, '0');
              const map = {};
              new OrigDTF('en-US', {
                timeZone: TZ,
                weekday: 'short', month: 'short', day: '2-digit', year: 'numeric',
                hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
                timeZoneName: 'long',
              }).formatToParts(t).forEach(function(p) { map[p.type] = p.value; });
              const h24 = map.hour === '24' ? '00' : map.hour;
              const dPart = map.weekday + ' ' + map.month + ' ' + map.day + ' ' + map.year;
              const tPart = h24 + ':' + map.minute + ':' + map.second + ' GMT' + sign + hh + mm + ' (' + (map.timeZoneName || TZ) + ')';
              if (mode === 'date') return dPart;
              if (mode === 'time') return tPart;
              return dPart + ' ' + tPart;
            };
            win.Date.prototype.toString = markNative(function() { return formatTzStr(this, 'full'); }, 'toString');
            win.Date.prototype.toDateString = markNative(function() { return formatTzStr(this, 'date'); }, 'toDateString');
            win.Date.prototype.toTimeString = markNative(function() { return formatTzStr(this, 'time'); }, 'toTimeString');
            const origToLocaleStr = win.Date.prototype.toLocaleString;
            const origToLocaleDateStr = win.Date.prototype.toLocaleDateString;
            const origToLocaleTimeStr = win.Date.prototype.toLocaleTimeString;
            win.Date.prototype.toLocaleString = markNative(function(locales, options) {
              const opts = options ? Object.assign({}, options) : {};
              if (!opts.timeZone) opts.timeZone = TZ;
              return origToLocaleStr.call(this, locales, opts);
            }, 'toLocaleString');
            win.Date.prototype.toLocaleDateString = markNative(function(locales, options) {
              const opts = options ? Object.assign({}, options) : {};
              if (!opts.timeZone) opts.timeZone = TZ;
              return origToLocaleDateStr.call(this, locales, opts);
            }, 'toLocaleDateString');
            win.Date.prototype.toLocaleTimeString = markNative(function(locales, options) {
              const opts = options ? Object.assign({}, options) : {};
              if (!opts.timeZone) opts.timeZone = TZ;
              return origToLocaleTimeStr.call(this, locales, opts);
            }, 'toLocaleTimeString');
          }
        }
      } catch {}
    }
    if (LAT !== null && LON !== null) {
      try {
        const geoObj = win.navigator && win.navigator.geolocation;
        if (geoObj) {
          const makePos = () => ({
            coords: { latitude: LAT, longitude: LON, accuracy: 85, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
            timestamp: Date.now(),
          });
          geoObj.getCurrentPosition = markNative(function(ok) {
            if (typeof ok === 'function') setTimeout(() => ok(makePos()), 15);
          }, 'getCurrentPosition');
          geoObj.watchPosition = markNative(function(ok) {
            if (typeof ok === 'function') setTimeout(() => ok(makePos()), 15);
            return 1;
          }, 'watchPosition');
        }
      } catch {}
    }

    // 1. Browser / Navigator / Client Hints / Hardware / Languages
    try {
      const navProto = win.Navigator.prototype;
      const jsUa = FP && FP.browser && FP.browser.jsUa;
      const plat = FP && FP.browser && FP.browser.platform;
      const isFf = !!(FP && ((FP.browser && FP.browser.engine === 'Firefox') || /Firefox\\//i.test(jsUa || '')));

      if (FP_ON) defGetter(navProto, 'webdriver', () => false);
      if (LANG) defGetter(navProto, 'language', () => LANG);
      if (LANGS) defGetter(navProto, 'languages', () => Object.freeze(LANGS.slice()));

      // Ensure window.chrome looks like Google Chrome instead of Electron's empty {}
      try {
        if (!win.chrome) win.chrome = {};
        if (!win.chrome.csi) {
          win.chrome.csi = markNative(() => ({ startE: Date.now(), onloadT: Date.now(), pageT: performance.now(), tran: 15 }), 'csi');
        }
        if (!win.chrome.loadTimes) {
          win.chrome.loadTimes = markNative(() => ({
            commitLoadTime: Date.now() / 1000,
            connectionInfo: 'h2',
            finishDocumentLoadTime: Date.now() / 1000,
            finishLoadTime: Date.now() / 1000,
            firstPaintAfterLoadTime: 0,
            firstPaintTime: Date.now() / 1000,
            navigationType: 'Other',
            npnNegotiatedProtocol: 'h2',
            requestTime: Date.now() / 1000,
            startLoadTime: Date.now() / 1000,
            wasAlternateProtocolAvailable: false,
            wasFetchedViaSpdy: true,
            wasNpnNegotiated: true,
          }), 'loadTimes');
        }
        if (!win.chrome.app) {
          win.chrome.app = {
            isInstalled: false,
            InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
            RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
            getDetails: markNative(() => null, 'getDetails'),
            getIsInstalled: markNative(() => false, 'getIsInstalled'),
            runningState: markNative(() => 'cannot_run', 'runningState'),
          };
        }
      } catch {}

      // BrowserView has outerHeight === innerHeight; real Chrome has ~85px chrome bar height
      if (!FP_ON) {
        try {
          if (win.innerHeight > 0 && win.outerHeight === win.innerHeight) {
            defGetter(win, 'outerHeight', () => win.innerHeight + 85);
          }
        } catch {}
      }

      if (FP_ON && FP) {
        if (jsUa && win.navigator && win.navigator.userAgent !== jsUa) {
          defGetter(navProto, 'userAgent', () => jsUa);
          defGetter(navProto, 'appVersion', () => jsUa.replace(/^Mozilla\\//, ''));
        }
        if (plat && win.navigator && win.navigator.platform !== plat) {
          defGetter(navProto, 'platform', () => plat);
        }
        if (isFf) {
          defGetter(navProto, 'vendor', () => '');
          defGetter(navProto, 'productSub', () => '20100101');
          defGetter(navProto, 'oscpu', () => (plat === 'MacIntel' ? 'Intel Mac OS X 10.15' : 'Windows NT 10.0; Win64; x64'));
          defGetter(navProto, 'userAgentData', () => undefined);
        } else {
          defGetter(navProto, 'vendor', () => 'Google Inc.');
          const isNativeWin156 = !!(FP.preset === 'chrome-156-win' && win.navigator && win.navigator.userAgentData);
          if (CH && !isNativeWin156) {
            const uaDataProto = win.NavigatorUAData && win.NavigatorUAData.prototype;
            const uaDataObj = uaDataProto ? Object.create(uaDataProto) : {};
            const frozenBrands = Object.freeze(CH.brands.map((b) => Object.freeze({ brand: b.brand, version: b.version })));
            defGetter(uaDataObj, 'brands', () => frozenBrands);
            defGetter(uaDataObj, 'mobile', () => false);
            defGetter(uaDataObj, 'platform', () => CH.platform);
            Object.defineProperty(uaDataObj, 'toJSON', {
              value: markNative(function() { return { brands: frozenBrands, mobile: false, platform: CH.platform }; }, 'toJSON'),
              configurable: true,
            });
            Object.defineProperty(uaDataObj, 'getHighEntropyValues', {
              value: markNative(function(hints) {
                const out = { brands: frozenBrands, mobile: false, platform: CH.platform };
                if (Array.isArray(hints)) {
                  if (hints.includes('architecture')) out.architecture = CH.architecture;
                  if (hints.includes('bitness')) out.bitness = CH.bitness;
                  if (hints.includes('model')) out.model = '';
                  if (hints.includes('platformVersion')) out.platformVersion = CH.platformVersion;
                  if (hints.includes('uaFullVersion')) out.uaFullVersion = (CH.fullVersionList[0] && CH.fullVersionList[0].version) || '156.0.0.0';
                  if (hints.includes('fullVersionList')) out.fullVersionList = CH.fullVersionList;
                  if (hints.includes('wow64')) out.wow64 = false;
                }
                return Promise.resolve(out);
              }, 'getHighEntropyValues'),
              configurable: true,
            });
            defGetter(navProto, 'userAgentData', () => uaDataObj);
          }
        }
        if (FP.hardware) {
          if (FP.hardware.hardwareConcurrency > 0) {
            defGetter(navProto, 'hardwareConcurrency', () => FP.hardware.hardwareConcurrency);
          }
          defGetter(navProto, 'maxTouchPoints', () => FP.hardware.maxTouchPoints || 0);
          const dm = String(FP.hardware.deviceMemory || '').trim();
          if (!dm || dm.toUpperCase() === 'N/A') {
            defGetter(navProto, 'deviceMemory', () => undefined);
          } else if (!isNaN(Number(dm))) {
            const cappedDm = Math.min(8, Math.max(0.25, Number(dm)));
            defGetter(navProto, 'deviceMemory', () => cappedDm);
          }
        }
      }
    } catch {}

    if (!FP_ON || !FP) return;

    // 2. Screen & Window Size (keep native so CSS matchMedia & outerHeight match BrowserWindow)

    // 3. Canvas (toDataURL, toBlob, getImageData - Edge-Only deterministic so solid-color & repeat-draw checks pass)
    try {
      const cSeed = hashStr((FP.canvas && FP.canvas.toDataURL) || 'canvas');
      const imgNums = String((FP.canvas && FP.canvas.getImageData) || '0,127,255')
        .split(/[^0-9-]+/).map((n) => parseInt(n, 10)).filter((n) => !isNaN(n));
      const chIdx = ((cSeed ^ (imgNums[0] || 0) ^ (imgNums[1] || 0)) % 3);

      function perturbEdgePixels(d) {
        if (!d || d.length < 16 || d.length > 2000000) return;
        let tweaked = 0;
        const startOffset = (cSeed % Math.max(1, Math.floor(d.length / 4))) * 4;
        const step = 4;
        for (let pass = 0; pass < d.length && tweaked < 3; pass += step * 7) {
          const i = (startOffset + pass) % (d.length - (d.length % 4));
          const a = d[i + 3];
          // Only touch anti-aliased edge pixels (0 < alpha < 255), never solid rects (alpha === 255 or 0)
          if (a > 10 && a < 245) {
            const delta = ((cSeed >>> (tweaked * 3)) & 1) ? 1 : -1;
            const c = i + chIdx;
            const v = d[c] + delta;
            if (v >= 0 && v <= 255) {
              d[c] = v;
              tweaked++;
            }
          }
        }
      }

      const ctx2dProto = win.CanvasRenderingContext2D && win.CanvasRenderingContext2D.prototype;
      const htmlCanvasProto = win.HTMLCanvasElement && win.HTMLCanvasElement.prototype;
      const origGetImageData = ctx2dProto && ctx2dProto.getImageData;
      if (ctx2dProto && origGetImageData) {
        ctx2dProto.getImageData = markNative(function() {
          const img = origGetImageData.apply(this, arguments);
          try {
            perturbEdgePixels(img.data);
          } catch {}
          return img;
        }, 'getImageData');
      }

      const clonePerturbedCanvas = (canvas) => {
        const clone = win.document.createElement('canvas');
        clone.width = canvas.width;
        clone.height = canvas.height;
        const ctx = clone.getContext('2d');
        if (ctx && origGetImageData && canvas.width > 0 && canvas.height > 0) {
          ctx.drawImage(canvas, 0, 0);
          const img = origGetImageData.call(ctx, 0, 0, canvas.width, canvas.height);
          perturbEdgePixels(img.data);
          ctx.putImageData(img, 0, 0);
        }
        return clone;
      };

      const origToDataURL = htmlCanvasProto && htmlCanvasProto.toDataURL;
      if (htmlCanvasProto && origToDataURL) {
        htmlCanvasProto.toDataURL = markNative(function() {
          try {
            if (this.width > 0 && this.height > 0 && this.width <= 1200 && this.height <= 1200 && this.getContext('2d')) {
              return origToDataURL.apply(clonePerturbedCanvas(this), arguments);
            }
          } catch {}
          return origToDataURL.apply(this, arguments);
        }, 'toDataURL');
      }

      const origToBlob = htmlCanvasProto && htmlCanvasProto.toBlob;
      if (htmlCanvasProto && origToBlob) {
        htmlCanvasProto.toBlob = markNative(function() {
          try {
            if (this.width > 0 && this.height > 0 && this.width <= 1200 && this.height <= 1200 && this.getContext('2d')) {
              return origToBlob.apply(clonePerturbedCanvas(this), arguments);
            }
          } catch {}
          return origToBlob.apply(this, arguments);
        }, 'toBlob');
      }
    } catch {}

    // 4. WebGL (skip on chrome-156-win native engine match so GPU shader output matches renderer 100%)
    if (!isNativeWinPreset) try {
      const glVendor = FP.webgl && FP.webgl.vendor;
      const glRenderer = FP.webgl && FP.webgl.renderer;
      const patchWebGL = (Proto) => {
        if (!Proto) return;
        const origGetParam = Proto.getParameter;
        Proto.getParameter = markNative(function(param) {
          if (param === 0x9245 && glVendor) return glVendor;
          if (param === 0x9246 && glRenderer) return glRenderer;
          return origGetParam.apply(this, arguments);
        }, 'getParameter');
      };
      if (typeof win.WebGLRenderingContext !== 'undefined') patchWebGL(win.WebGLRenderingContext.prototype);
      if (typeof win.WebGL2RenderingContext !== 'undefined') patchWebGL(win.WebGL2RenderingContext.prototype);
    } catch {}

    // 5. Audio (startRendering / getChannelData / copyFromChannel)
    try {
      const aSeed = hashStr((FP.audio && FP.audio.startRendering) || 'audio');
      const aOffset = ((aSeed % 997) + 1) * 1e-7;
      const patchedAudio = new WeakSet();
      const abProto = win.AudioBuffer && win.AudioBuffer.prototype;
      const origGetChannelData = abProto && abProto.getChannelData;
      if (abProto && origGetChannelData) {
        abProto.getChannelData = markNative(function() {
          const ch = origGetChannelData.apply(this, arguments);
          try {
            if (ch && ch.length > 0 && !patchedAudio.has(ch)) {
              patchedAudio.add(ch);
              const step = Math.max(1, Math.floor(ch.length / 32));
              for (let i = 0; i < ch.length; i += step) {
                if (ch[i] !== 0) ch[i] += aOffset;
              }
            }
          } catch {}
          return ch;
        }, 'getChannelData');
        const origCopyFromChannel = abProto.copyFromChannel;
        if (origCopyFromChannel) {
          abProto.copyFromChannel = markNative(function(dest, chNum) {
            try { abProto.getChannelData.call(this, chNum); } catch {}
            return origCopyFromChannel.apply(this, arguments);
          }, 'copyFromChannel');
        }
      }
    } catch {}

    // 6. Fonts (measureText + OS-matched font availability so Linux/macOS profiles never leak Windows fonts)
    try {
      const fSeed = hashStr((FP.fonts && FP.fonts.measureText) || 'fonts');
      const fDelta = (((fSeed % 97) - 48) || 1) * 0.00013;
      const platStr = String((FP.browser && FP.browser.platform) || '');
      const uaStr = String((FP.browser && FP.browser.jsUa) || '');
      const isLinuxOs = platStr === 'Linux x86_64' || /Linux/i.test(uaStr);
      const isMacOs = platStr === 'MacIntel' || /Macintosh/i.test(uaStr);

      const WIN_ONLY_RE = /^(segoe\\s*(ui|print|script|mdl2\\s*assets|emoji|historic|symbol|fluent\\s*icons)|calibri(\\s*light)?|cambria(\\s*math)?|candara|consolas|constantia|corbel|ebrima|franklin\\s*gothic(\\s*medium)?|gabriola|gadugi|ink\\s*free|javanese\\s*text|leelawadee(\\s*ui)?|lucida\\s*(console|bright|calligraphy|fax|handwriting|sans|sans\\s*typewriter|sans\\s*unicode)|malgun\\s*gothic|marlett|microsoft\\s*(himalaya|jhenghei|new\\s*tai\\s*lue|phagspa|sans\\s*serif|tai\\s*le|yahei|yi\\s*baiti)|mingliu(-extb)?|mongolian\\s*baiti|ms\\s*(gothic|pgothic|mincho|pmincho|ui\\s*gothic|reference\\s*sans\\s*serif|reference\\s*specialty)|mv\\s*boli|myanmar\\s*text|nirmala\\s*ui|palatino(\\s*linotype)?|simhei|simsun(-extb)?|sitka(\\s*\\w+)?|sylfaen|tahoma|trebuchet\\s*ms|verdana|webdings|wingdings(\\s*[23])?|yu\\s*gothic(\\s*ui)?|meiryo(\\s*ui)?|bahnschrift|cascadia\\s*(code|mono)|arial(\\s*(black|narrow|nova|rounded\\s*mt\\s*bold))?|times(\\s*new\\s*roman)?|courier(\\s*new)?|georgia|impact|comic\\s*sans\\s*ms|garamond|book\\s*antiqua|bookman\\s*old\\s*style|century(\\s*gothic|\\s*schoolbook)?|monotype\\s*corsiva|papyrus|perpetua|rockwell|symbol)$/i;
      const MAC_ONLY_RE = /^(sf\\s*pro(\\s*display|\\s*text)?|san\\s*francisco|helvetica(\\s*neue)?|menlo|monaco|pingfang\\s*(sc|tc|hk)|hiragino\\s*\\w+|apple\\s*(chancery|color\\s*emoji|sd\\s*gothic\\s*neo|symbols)|lucida\\s*grande|geneva|chalkboard(\\s*se)?|optima|futura|baskerville|avenir(\\s*next)?)$/i;
      const LINUX_ONLY_RE = /^(dejavu\\s*(sans|serif|sans\\s*mono)|liberation\\s*(sans|serif|mono)|ubuntu(\\s*mono)?|noto\\s*(sans|serif|mono|color\\s*emoji)|cantarell|droid\\s*(sans|serif|sans\\s*mono)|freesans|freeserif|freemono|nimbus\\s*(sans|roman|mono)|bitstream\\s*vera\\s*\\w+)$/i;

      const LINUX_FONT_MAP = [
        [/^(liberation\\s*sans|noto\\s*sans|freesans|nimbus\\s*sans)$/i, 'Arial'],
        [/^(dejavu\\s*sans|cantarell|droid\\s*sans|bitstream\\s*vera\\s*sans)$/i, 'Verdana'],
        [/^ubuntu$/i, 'Tahoma'],
        [/^(liberation\\s*serif|dejavu\\s*serif|noto\\s*serif|freeserif|nimbus\\s*roman|droid\\s*serif)$/i, 'Georgia'],
        [/^(liberation\\s*mono|dejavu\\s*sans\\s*mono|ubuntu\\s*mono|freemono|droid\\s*sans\\s*mono|noto\\s*mono)$/i, 'Courier New'],
      ];
      const MAC_FONT_MAP = [
        [/^(helvetica\\s*neue|sf\\s*pro(\\s*display|\\s*text)?|san\\s*francisco|lucida\\s*grande|geneva)$/i, 'Arial'],
        [/^(menlo|monaco)$/i, 'Courier New'],
        [/^(baskerville|optima|palatino)$/i, 'Georgia'],
      ];

      function filterFamilyList(familyStr) {
        const parts = String(familyStr || '').split(',').map((s) => s.trim()).filter(Boolean);
        const kept = [];
        for (const p of parts) {
          const clean = p.replace(/^['"]|['"]$/g, '').trim();
          if (!clean) continue;
          if (isLinuxOs) {
            let mapped = null;
            for (const [re, rep] of LINUX_FONT_MAP) {
              if (re.test(clean)) { mapped = rep; break; }
            }
            if (mapped) { kept.push('"' + mapped + '"'); continue; }
            if (WIN_ONLY_RE.test(clean) || MAC_ONLY_RE.test(clean)) continue;
            kept.push(p);
          } else if (isMacOs) {
            let mapped = null;
            for (const [re, rep] of MAC_FONT_MAP) {
              if (re.test(clean)) { mapped = rep; break; }
            }
            if (mapped) { kept.push('"' + mapped + '"'); continue; }
            if (WIN_ONLY_RE.test(clean) || LINUX_ONLY_RE.test(clean)) continue;
            kept.push(p);
          } else {
            kept.push(p);
          }
        }
        return kept.length ? kept.join(', ') : 'sans-serif';
      }

      function rewriteFontStr(raw, isCanvasFont) {
        if (!raw || typeof raw !== 'string') return raw;
        if (!isLinuxOs && !isMacOs) return raw;
        if (!isCanvasFont) return filterFamilyList(raw);
        const m = raw.match(/^(.*?\\b\\d+(?:\\.\\d+)?(?:px|pt|em|rem|%|ex|ch|vw|vh)(?:\\s*\\/\\s*[\\d.a-z%]+)?\\s+)(.+)$/i);
        if (!m) return raw;
        return m[1] + filterFamilyList(m[2]);
      }

      const c2dProto = win.CanvasRenderingContext2D && win.CanvasRenderingContext2D.prototype;
      if (c2dProto && (isLinuxOs || isMacOs)) {
        const fontDesc = Object.getOwnPropertyDescriptor(c2dProto, 'font');
        if (fontDesc && fontDesc.set && fontDesc.get) {
          const origFontMap = new WeakMap();
          Object.defineProperty(c2dProto, 'font', {
            get() { return origFontMap.get(this) || fontDesc.get.call(this); },
            set(v) {
              origFontMap.set(this, String(v));
              return fontDesc.set.call(this, rewriteFontStr(String(v), true));
            },
            configurable: true,
          });
        }
      }

      const cssProto = win.CSSStyleDeclaration && win.CSSStyleDeclaration.prototype;
      if (cssProto && (isLinuxOs || isMacOs)) {
        const ffDesc = Object.getOwnPropertyDescriptor(cssProto, 'fontFamily');
        if (ffDesc && ffDesc.set && ffDesc.get) {
          Object.defineProperty(cssProto, 'fontFamily', {
            get() { return ffDesc.get.call(this); },
            set(v) { return ffDesc.set.call(this, rewriteFontStr(String(v), false)); },
            configurable: true,
          });
        }
        const origSetProp = cssProto.setProperty;
        if (origSetProp) {
          cssProto.setProperty = markNative(function(prop, val, prio) {
            if (typeof prop === 'string' && prop.toLowerCase() === 'font-family' && typeof val === 'string') {
              return origSetProp.call(this, prop, rewriteFontStr(val, false), prio);
            }
            return origSetProp.apply(this, arguments);
          }, 'setProperty');
        }
      }

      if (win.document && win.document.fonts && typeof win.document.fonts.check === 'function' && (isLinuxOs || isMacOs)) {
        const origFontsCheck = win.document.fonts.check.bind(win.document.fonts);
        win.document.fonts.check = markNative(function(fontSpec, text) {
          const f = String(fontSpec || '');
          const m = f.match(/^(.*?\\b\\d+(?:\\.\\d+)?(?:px|pt|em|rem|%|ex|ch|vw|vh)(?:\\s*\\/\\s*[\\d.a-z%]+)?\\s+)(.+)$/i);
          const fam = (m ? m[2] : f).split(',')[0].replace(/^['"]|['"]$/g, '').trim();
          if (isLinuxOs && (WIN_ONLY_RE.test(fam) || MAC_ONLY_RE.test(fam))) return false;
          if (isMacOs && (WIN_ONLY_RE.test(fam) || LINUX_ONLY_RE.test(fam))) return false;
          return origFontsCheck(rewriteFontStr(f, true), text);
        }, 'check');
      }

    } catch {}

    // 7. Math seed (kept native so trigonometric identities like cos(0)===1 and sin^2+cos^2===1 never break anti-bot checks)

    // 8. WebRTC disable mode
    try {
      if (FP.scripts && FP.scripts.webrtc === 'disabled') {
        ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection'].forEach((k) => {
          try { Object.defineProperty(win, k, { value: undefined, configurable: true }); } catch {}
        });
      }
    } catch {}

    // 9. Patch same-origin / about:blank iframes so toString & navigator stay consistent
    try {
      const iframeProto = win.HTMLIFrameElement && win.HTMLIFrameElement.prototype;
      const cwDesc = iframeProto && Object.getOwnPropertyDescriptor(iframeProto, 'contentWindow');
      if (cwDesc && cwDesc.get) {
        Object.defineProperty(iframeProto, 'contentWindow', {
          get: markNative(function() {
            const cw = cwDesc.get.call(this);
            try { if (cw && cw.location && cw.location.origin === win.location.origin && cw.Function) applyToWindow(cw); } catch {}
            return cw;
          }, 'get contentWindow'),
          enumerable: true,
          configurable: true,
        });
      }
    } catch {}
    };

    applyToWindow(window);
  })();`;
}

module.exports = {
  BROWSER_PRESETS,
  WEBGL_PROFILES,
  SCREEN_PROFILES,
  defaultFingerprint,
  generateRandomFingerprint,
  getClientHintsMeta,
  sanitizeFingerprint,
  buildFingerprintInjectionScript,
};
