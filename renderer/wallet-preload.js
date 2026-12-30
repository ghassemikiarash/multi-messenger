const { contextBridge, ipcRenderer, webFrame } = require('electron');

const instArg = process.argv.find((a) => a.startsWith('--mm-instance-id='));
const instanceId = instArg ? instArg.slice('--mm-instance-id='.length) : null;

// Inject per-profile fingerprint spoof synchronously before any page script runs
if (instanceId) {
  try {
    const fpScript = ipcRenderer.sendSync('get-profile-fingerprint-script', instanceId);
    if (fpScript && typeof fpScript === 'string') {
      webFrame.executeJavaScript(fpScript);
    }
  } catch {}
}

// Bridge (isolated world -> page world). Only expose wallet in the top-level frame;
// subframes (e.g. CAPTCHA iframes) still get the fingerprint spoof above for consistency.
const isMainFrame = (typeof process !== 'undefined' && typeof process.isMainFrame === 'boolean')
  ? process.isMainFrame
  : (window === window.top);
const skipWalletInject = /(^|\.)(x\.com|twitter\.com|accounts\.google\.com|appleid\.apple\.com|discord\.com|web\.telegram\.org)$/i.test(location.hostname);
if (!isMainFrame || skipWalletInject) {
  // Do not expose wallet bridge or window.ethereum in subframes or social login hosts
} else {
contextBridge.exposeInMainWorld('__mmWalletBridge', {
  request: (method, params) => ipcRenderer.invoke('wallet-request', { instanceId, origin: location.origin, method, params }),
  onEvent: (cb) => { ipcRenderer.on('wallet-event', (_e, { event, data }) => { try { cb(event, data); } catch {} }); },
});

// This function is serialized and executed inside the PAGE's own JS world so that
// window.ethereum and EIP-6963 announcements are real page-world objects
// (functions can't cross a context-isolation boundary inside CustomEvent.detail).
function mainWorldProvider() {
  const bridge = window.__mmWalletBridge;
  const INSTALLED = Symbol.for('mm.w.i');
  if (!bridge || window[INSTALLED]) return;
  window[INSTALLED] = true;

  const listeners = {};
  const provider = {
    isMetaMask: true,
    chainId: null,
    networkVersion: null,
    selectedAddress: null,
    _metamask: { isUnlocked: async () => true },
    isConnected: () => true,
    request: async (args) => {
      if (!args || typeof args.method !== 'string') throw new Error('Invalid request');
      const res = await bridge.request(args.method, args.params || []);
      if (res && res.error) { const e = new Error(res.error.message); e.code = res.error.code; throw e; }
      return res ? res.result : undefined;
    },
    on(event, fn) { (listeners[event] = listeners[event] || []).push(fn); return provider; },
    addListener(event, fn) { return provider.on(event, fn); },
    once(event, fn) { const w = (d) => { provider.removeListener(event, w); fn(d); }; return provider.on(event, w); },
    removeListener(event, fn) { listeners[event] = (listeners[event] || []).filter((f) => f !== fn); return provider; },
    off(event, fn) { return provider.removeListener(event, fn); },
    removeAllListeners(event) { if (event) delete listeners[event]; else Object.keys(listeners).forEach((k) => delete listeners[k]); return provider; },
    enable() { return provider.request({ method: 'eth_requestAccounts' }); },
    send(a, b) {
      if (typeof a === 'string') return provider.request({ method: a, params: b });
      return provider.request({ method: a.method, params: a.params }).then((result) => ({ id: a.id, jsonrpc: '2.0', result }));
    },
    sendAsync(payload, cb) {
      provider.request({ method: payload.method, params: payload.params })
        .then((result) => cb(null, { id: payload.id, jsonrpc: '2.0', result }))
        .catch((err) => cb(err));
    },
  };

  const emit = (event, data) => (listeners[event] || []).slice().forEach((fn) => { try { fn(data); } catch (e) {} });

  bridge.onEvent((event, data) => {
    if (event === 'chainChanged') { provider.chainId = data; provider.networkVersion = String(parseInt(data, 16)); }
    if (event === 'accountsChanged') provider.selectedAddress = (data && data[0]) || null;
    emit(event, data);
  });

  // Prime synchronous properties some dApps read directly
  provider.request({ method: 'eth_chainId' }).then((id) => {
    provider.chainId = id; provider.networkVersion = String(parseInt(id, 16));
    emit('connect', { chainId: id });
  }).catch(() => {});
  provider.request({ method: 'eth_accounts' }).then((a) => { provider.selectedAddress = (a && a[0]) || null; }).catch(() => {});

  try { Object.defineProperty(window, 'ethereum', { value: provider, writable: true, configurable: true }); }
  catch (e) { try { window.ethereum = provider; } catch (e2) {} }

  // EIP-6963: Multi Injected Provider Discovery (what modern dApps like Uniswap use)
  const uuid = (window.crypto && window.crypto.randomUUID)
    ? window.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#7c5cff"/><path d="M16 22h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4V26a4 4 0 0 1 4-4zm0-6h28v6H16z" fill="#fff"/><circle cx="42" cy="35" r="3.5" fill="#7c5cff"/></svg>';
  const info = Object.freeze({ uuid, name: 'Multi Messenger Wallet', icon: 'data:image/svg+xml;base64,' + btoa(svg), rdns: 'com.multimessenger.wallet' });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
}

try {
  if (isMainFrame && !skipWalletInject) webFrame.executeJavaScript('(' + mainWorldProvider.toString() + ')();');
} catch { /* injection failed; page simply won't see the wallet */ }
}

// Per-profile password autofill & capture (runs in isolated world, main frame only)
if (isMainFrame && (location.protocol === 'https:' || location.protocol === 'http:')) {
  const isStrictAuthHost = /(^|\.)(x\.com|twitter\.com|accounts\.google\.com|appleid\.apple\.com)$/i.test(location.hostname);
  let cachedCreds = null;
  let lastTypedUsername = '';

  const isVisible = (el) => {
    if (!el || el.disabled || el.readOnly) return false;
    const t = (el.type || 'text').toLowerCase();
    if (t === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const findUsernameInput = (pwInput) => {
    const scope = (pwInput && pwInput.form) || document;
    const all = Array.from(scope.querySelectorAll('input')).filter(isVisible);
    const pwIdx = pwInput ? all.indexOf(pwInput) : all.length;
    const candidates = all.slice(0, pwIdx >= 0 ? pwIdx : all.length).filter((el) => {
      const t = (el.type || 'text').toLowerCase();
      return t === 'email' || t === 'text' || t === 'tel';
    });
    const best = candidates.slice().reverse().find((el) => {
      const hint = ((el.autocomplete || '') + ' ' + (el.name || '') + ' ' + (el.id || '')).toLowerCase();
      return /user|email|login|account|phone|handle/.test(hint);
    });
    return best || candidates[candidates.length - 1] || null;
  };

  const setNativeValue = (el, val) => {
    try {
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      if (desc && desc.set) desc.set.call(el, val);
      else el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } catch {}
  };

  const tryAutofill = async () => {
    if (isStrictAuthHost) return;
    try {
      const pwInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisible);
      const userCandidates = Array.from(document.querySelectorAll('input[autocomplete="username"], input[type="email"]')).filter(isVisible);
      if (!pwInputs.length && !userCandidates.length) return;
      if (cachedCreds === null) {
        cachedCreds = await ipcRenderer.invoke('pw-get-for-origin');
      }
      if (!Array.isArray(cachedCreds) || !cachedCreds.length) return;
      const cred = cachedCreds[0];
      if (pwInputs.length) {
        const pwEl = pwInputs[0];
        const uEl = findUsernameInput(pwEl);
        if (uEl && !uEl.value && !uEl.dataset.mmAutofilled && cred.username) {
          uEl.dataset.mmAutofilled = '1';
          setNativeValue(uEl, cred.username);
        }
        if (!pwEl.value && !pwEl.dataset.mmAutofilled && cred.password) {
          pwEl.dataset.mmAutofilled = '1';
          setNativeValue(pwEl, cred.password);
        }
      } else if (userCandidates.length) {
        const uEl = userCandidates[0];
        if (uEl && !uEl.value && !uEl.dataset.mmAutofilled && cred.username) {
          uEl.dataset.mmAutofilled = '1';
          setNativeValue(uEl, cred.username);
        }
      }
    } catch {}
  };

  const captureCredentials = () => {
    try {
      const pwInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter((el) => el.value && el.value.length > 0);
      if (!pwInputs.length) return;
      const pwEl = pwInputs[0];
      const uEl = findUsernameInput(pwEl);
      const username = (uEl && uEl.value ? uEl.value.trim() : '') || lastTypedUsername;
      const password = pwEl.value;
      if (!password) return;
      cachedCreds = null;
      ipcRenderer.send('pw-capture', { username, password });
    } catch {}
  };

  window.addEventListener('DOMContentLoaded', () => {
    tryAutofill();
    let timer = null;
    const obs = new MutationObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(tryAutofill, 250);
    });
    if (document.documentElement) obs.observe(document.documentElement, { childList: true, subtree: true });
  });

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'INPUT') return;
    const t = (el.type || 'text').toLowerCase();
    if ((t === 'email' || t === 'text' || t === 'tel') && el.value && el.value.trim().length > 0) {
      const hint = ((el.autocomplete || '') + ' ' + (el.name || '') + ' ' + (el.id || '') + ' ' + (el.placeholder || '')).toLowerCase();
      if (t === 'email' || /user|email|login|account|phone|name|handle/.test(hint)) {
        lastTypedUsername = el.value.trim();
      }
    }
  }, true);

  document.addEventListener('submit', captureCredentials, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') captureCredentials();
  }, true);
  document.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('button, [role="button"], input[type="submit"]')) {
      setTimeout(captureCredentials, 10);
    }
  }, true);
}
