const { app, BrowserWindow, BrowserView, ipcMain, Menu, clipboard, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const net = require('net');
const attachNativeMenus = require('./native-menus');
const { createWallet, resolveConfirm } = require('./wallet');

const walletManager = new Map(); // instanceId -> wallet instance, fully isolated per profile
let ElectronBlocker = null;
try { ElectronBlocker = require('@ghostery/adblocker-electron').ElectronBlocker; } catch { ElectronBlocker = null; }

// Privacy: stop WebRTC from leaking the real local/public IP behind a VPN/proxy
app.commandLine.appendSwitch('webrtc-ip-handling-policy', 'disable_non_proxied_udp');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
app.commandLine.appendSwitch('enable-features', 'WebRtcHideLocalIpsWithMdns');

const SIDEBAR_WIDTH = 78;
const TOOLBAR_HEIGHT = 78;
const BOOKMARKS_BAR_HEIGHT = 34;
let rightPanelWidth = 0;
let audioState = {};
const tabLastUsed = {};
const catalog = require('./catalog.json');
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
let userDataPath, statePath, lockPath, state, mainWindow;
let cachedLock = null;
let views = {}; // key: `${instanceId}::${tabId}`
let overlayOpen = false;
let saveTimer = null;
let lastActivity = Date.now();
let blocker = null;
const blockedPartitions = new Set();
const headerPartitions = new Set();
const permissionPartitions = new Set();
const proxyAuthByPartition = new Map();
const wireproxyProcs = new Map(); // instanceId -> { proc, port, confPath }
const vpnRuntimeStatus = {}; // instanceId -> 'off' | 'connected' | 'blocked' | 'error'
let pendingBlockerViews = [];

function getWireproxyPath() {
  const resPath = path.join(process.resourcesPath || '', 'bin', 'wireproxy.exe');
  if (fs.existsSync(resPath)) return resPath;
  const devPath = path.join(__dirname, 'bin', 'wireproxy.exe');
  if (fs.existsSync(devPath)) return devPath;
  return null;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && addr.port;
      srv.close(() => resolve(port));
    });
  });
}

function stopWireproxy(instanceId) {
  const entry = wireproxyProcs.get(instanceId);
  if (entry) {
    wireproxyProcs.delete(instanceId);
    try { if (entry.proc && !entry.proc.killed) entry.proc.kill(); } catch {}
    try { if (entry.confPath && fs.existsSync(entry.confPath)) fs.unlinkSync(entry.confPath); } catch {}
  }
}

function stopAllWireproxies() {
  for (const id of Array.from(wireproxyProcs.keys())) stopWireproxy(id);
}

function buildWireproxyIni(wg, localPort) {
  const lines = [
    '[Interface]',
    'PrivateKey = ' + String(wg.privateKey || '').trim(),
    'Address = ' + String(wg.address || '10.0.0.2/32').trim(),
  ];
  if (wg.dns && String(wg.dns).trim()) lines.push('DNS = ' + String(wg.dns).trim());
  if (wg.mtu && Number(wg.mtu) > 0) lines.push('MTU = ' + Number(wg.mtu));
  lines.push(
    '',
    '[Peer]',
    'PublicKey = ' + String(wg.publicKey || '').trim()
  );
  if (wg.presharedKey && String(wg.presharedKey).trim()) {
    lines.push('PresharedKey = ' + String(wg.presharedKey).trim());
  }
  lines.push(
    'Endpoint = ' + String(wg.endpoint || '').trim(),
    'AllowedIPs = ' + (wg.allowedIps && String(wg.allowedIps).trim() ? String(wg.allowedIps).trim() : '0.0.0.0/0'),
    'PersistentKeepalive = 25',
    '',
    '[Socks5]',
    'BindAddress = 127.0.0.1:' + localPort,
    ''
  );
  return lines.join('\n');
}

async function engageKillSwitch(ses, instanceId) {
  try {
    await ses.closeAllConnections().catch(() => {});
    await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:1', proxyBypassRules: '' });
  } catch {}
  vpnRuntimeStatus[instanceId] = 'blocked';
  sendUi();
}

async function applyProxyToInstance(inst) {
  if (!inst || !inst.instanceId) return;
  const partition = 'persist:' + inst.instanceId;
  const ses = session.fromPartition(partition);
  const p = inst.proxy;
  stopWireproxy(inst.instanceId);
  try {
    if (!p || !p.enabled) {
      proxyAuthByPartition.delete(partition);
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({ mode: 'direct' });
      vpnRuntimeStatus[inst.instanceId] = 'off';
      return;
    }

    if (p.protocol === 'wireguard') {
      const wg = p.wireguard || {};
      const wpBin = getWireproxyPath();
      if (!wpBin || !wg.privateKey || !wg.publicKey || !wg.endpoint) {
        if (p.killSwitch) await engageKillSwitch(ses, inst.instanceId);
        else vpnRuntimeStatus[inst.instanceId] = 'error';
        return;
      }
      const localPort = await findFreePort();
      const confPath = path.join(userDataPath, 'wg-' + inst.instanceId + '.conf');
      fs.writeFileSync(confPath, buildWireproxyIni(wg, localPort), 'utf-8');
      const proc = spawn(wpBin, ['-c', confPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      wireproxyProcs.set(inst.instanceId, { proc, port: localPort, confPath });

      let earlyExited = false;
      proc.on('exit', () => {
        const cur = wireproxyProcs.get(inst.instanceId);
        if (cur && cur.proc === proc) {
          wireproxyProcs.delete(inst.instanceId);
          earlyExited = true;
          const latestInst = state.instances.find((x) => x.instanceId === inst.instanceId);
          if (latestInst && latestInst.proxy && latestInst.proxy.enabled && latestInst.proxy.killSwitch) {
            engageKillSwitch(ses, inst.instanceId);
          } else {
            vpnRuntimeStatus[inst.instanceId] = 'error';
            sendUi();
          }
        }
      });

      await new Promise((r) => setTimeout(r, 350));
      if (earlyExited || !wireproxyProcs.has(inst.instanceId)) {
        if (p.killSwitch) await engageKillSwitch(ses, inst.instanceId);
        else vpnRuntimeStatus[inst.instanceId] = 'error';
        return;
      }
      proxyAuthByPartition.delete(partition);
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({
        proxyRules: 'socks5://127.0.0.1:' + localPort,
        proxyBypassRules: '',
      });
      vpnRuntimeStatus[inst.instanceId] = 'connected';
      return;
    }

    if (p.host && p.port) {
      const proto = ['socks5', 'https', 'http'].includes(p.protocol) ? p.protocol : 'socks5';
      const port = Number(p.port);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        if (p.killSwitch) await engageKillSwitch(ses, inst.instanceId);
        return;
      }
      proxyAuthByPartition.set(partition, {
        username: String(p.username || ''),
        password: String(p.password || ''),
      });
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({
        proxyRules: proto + '://' + String(p.host).trim() + ':' + port,
        proxyBypassRules: '',
      });
      vpnRuntimeStatus[inst.instanceId] = 'connected';
    } else if (p.killSwitch) {
      await engageKillSwitch(ses, inst.instanceId);
    } else {
      proxyAuthByPartition.delete(partition);
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({ mode: 'direct' });
      vpnRuntimeStatus[inst.instanceId] = 'off';
    }
  } catch (e) {
    console.error('applyProxyToInstance error:', e && e.message);
    if (p && p.enabled && p.killSwitch) await engageKillSwitch(ses, inst.instanceId);
    else vpnRuntimeStatus[inst.instanceId] = 'error';
  }
}

function moveInstance(instanceId, direction) {
  const step = direction < 0 ? -1 : 1;
  const inst = state.instances.find((i) => i.instanceId === instanceId);
  if (!inst) return;
  if (inst.folderId) {
    const folder = state.folders.find((f) => f.id === inst.folderId);
    if (folder && Array.isArray(folder.itemIds)) {
      const idx = folder.itemIds.indexOf(instanceId);
      const next = idx + step;
      if (idx >= 0 && next >= 0 && next < folder.itemIds.length) {
        [folder.itemIds[idx], folder.itemIds[next]] = [folder.itemIds[next], folder.itemIds[idx]];
        saveStateSoon();
        sendUi();
      }
      return;
    }
  }
  const topIds = state.order.filter((id) => {
    const item = state.instances.find((i) => i.instanceId === id);
    return item && !item.folderId;
  });
  const pos = topIds.indexOf(instanceId);
  const nextPos = pos + step;
  if (pos === -1 || nextPos < 0 || nextPos >= topIds.length) return;
  const swapId = topIds[nextPos];
  const a = state.order.indexOf(instanceId);
  const b = state.order.indexOf(swapId);
  if (a >= 0 && b >= 0) {
    [state.order[a], state.order[b]] = [state.order[b], state.order[a]];
    saveStateSoon();
    sendUi();
  }
}

function isNewerVersion(latest, current) {
  const a = String(latest || '').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const b = String(current || '').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

async function initAdblock() {
  if (!ElectronBlocker) return;
  try {
    const enginePath = path.join(app.getPath('userData'), 'adblock-engine.bin');
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
      path: enginePath,
      read: fs.promises.readFile,
      write: fs.promises.writeFile,
    });
    const pending = pendingBlockerViews;
    pendingBlockerViews = [];
    pending.forEach(({ partition, view }) => {
      if (!view.webContents.isDestroyed()) attachBlockerToPartition(partition, view);
    });
  } catch (e) {
    console.error('adblock init failed:', e && e.message);
  }
}

function attachBlockerToPartition(partition, view) {
  if (blockedPartitions.has(partition)) return;
  if (!blocker) { pendingBlockerViews.push({ partition, view }); return; }
  try {
    blocker.enableBlockingInSession(view.webContents.session);
    blockedPartitions.add(partition);
  } catch {}
}

function applyPrivacyHeaders(partition, ses) {
  if (headerPartitions.has(partition)) return;
  headerPartitions.add(partition);
  try {
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      details.requestHeaders['DNT'] = '1';
      details.requestHeaders['Sec-GPC'] = '1';
      callback({ requestHeaders: details.requestHeaders });
    });
  } catch {}
}

function applyPermissionHandlers(partition, ses) {
  if (permissionPartitions.has(partition)) return;
  permissionPartitions.add(partition);
  try {
    ses.setPermissionRequestHandler((_wc, permission, callback) => {
      if (permission === 'notifications') {
        return callback(state && state.settings ? state.settings.notifications !== false : true);
      }
      if (permission === 'media' || permission === 'clipboard-read' || permission === 'fullscreen') {
        return callback(true);
      }
      callback(false);
    });
    ses.setPermissionCheckHandler((_wc, permission) => {
      if (permission === 'geolocation' && proxyAuthByPartition.has(partition)) {
        return false;
      }
      if (permission === 'notifications') {
        return state && state.settings ? state.settings.notifications !== false : true;
      }
      return true;
    });
  } catch {}
}

function seedState() {
  return {
    folders: [],
    instances: catalog.slice(0, 4).map((def) => ({
      instanceId: def.appId + '-1',
      appId: def.appId,
      label: def.name,
      color: def.color,
      url: def.url,
      folderId: null,
      tabs: [{ id: 'tab-1', url: def.url, title: def.name }],
      activeTabId: 'tab-1',
    })),
    activeId: catalog[0] ? catalog[0].appId + '-1' : null,
    order: catalog.slice(0, 4).map((d) => d.appId + '-1'),
    settings: { language: 'en', notifications: true, autoLockMinutes: 0, autoSleepMinutes: 20, showBookmarksBar: true },
    bookmarks: [],
  };
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf-8'));
    if (!raw || !Array.isArray(raw.instances)) return seedState();
    const instances = raw.instances.filter((i) => i && i.instanceId && i.url).map((i) => {
      if (!Array.isArray(i.tabs) || !i.tabs.length) {
        return { ...i, tabs: [{ id: 'tab-1', url: i.url, title: i.label }], activeTabId: 'tab-1' };
      }
      if (!i.activeTabId || !i.tabs.some((t) => t.id === i.activeTabId)) i.activeTabId = i.tabs[0].id;
      return i;
    });
    if (!instances.length) return seedState();
    return {
      folders: raw.folders || [],
      instances,
      activeId: raw.activeId || instances[0].instanceId,
      order: raw.order || instances.map((i) => i.instanceId),
      settings: {
        language: 'en',
        notifications: true,
        autoLockMinutes: 0,
        autoSleepMinutes: 20,
        showBookmarksBar: true,
        ...(raw.settings || {}),
      },
      bookmarks: Array.isArray(raw.bookmarks) ? raw.bookmarks.filter((b) => b && b.id && typeof b.url === 'string') : [],
    };
  } catch {
    return seedState();
  }
}

function saveStateNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!statePath || !state) return;
  try { fs.writeFileSync(statePath, JSON.stringify(state, null, 2)); } catch {}
}

function saveStateSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveStateNow, 800);
}

function loadLock() {
  if (cachedLock) return cachedLock;
  try { cachedLock = JSON.parse(fs.readFileSync(lockPath, 'utf-8')); }
  catch { cachedLock = { enabled: false, salt: null, hash: null }; }
  return cachedLock;
}

function saveLock(lock) {
  cachedLock = lock;
  fs.writeFileSync(lockPath, JSON.stringify(lock));
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

function isSafeHttpUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeAddress(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s) && !s.includes(' ')) return 'https://' + s;
  return 'https://www.google.com/search?q=' + encodeURIComponent(s);
}

function tabKey(instanceId, tabId) {
  return instanceId + '::' + tabId;
}

function getOrCreateWallet(instanceId) {
  if (walletManager.has(instanceId)) return walletManager.get(instanceId);
  const dir = path.join(userDataPath, 'wallets', instanceId);
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  const w = createWallet({
    instanceId,
    getLabel: () => {
      const inst = state.instances.find((i) => i.instanceId === instanceId);
      return inst ? inst.label : instanceId;
    },
    userDataPath: dir,
    getMainWindow: () => mainWindow,
    broadcastToPages: (event, data) => {
      Object.entries(views).forEach(([key, v]) => {
        if (!key.startsWith(instanceId + '::')) return;
        try { if (!v.webContents.isDestroyed()) v.webContents.send('wallet-event', { event, data }); } catch {}
      });
    },
  });
  walletManager.set(instanceId, w);
  return w;
}

function toolbarHeight() {
  return TOOLBAR_HEIGHT + ((state && state.settings && state.settings.showBookmarksBar === false) ? 0 : BOOKMARKS_BAR_HEIGHT);
}

function getContentBounds() {
  const th = toolbarHeight();
  if (!mainWindow) return { x: SIDEBAR_WIDTH, y: th, width: 800, height: 600 };
  const [width, height] = mainWindow.getContentSize();
  return {
    x: SIDEBAR_WIDTH,
    y: th,
    width: Math.max(200, width - SIDEBAR_WIDTH - rightPanelWidth),
    height: Math.max(150, height - th),
  };
}

function openNewTab(instanceId, customUrl) {
  const inst = state.instances.find((i) => i.instanceId === instanceId);
  if (!inst) return;
  const appDef = catalog.find((a) => a.appId === inst.appId);
  const url = (customUrl && isSafeHttpUrl(customUrl)) ? customUrl : ((appDef && appDef.url) || 'https://www.google.com');
  const id = 'tab-' + Date.now();
  inst.tabs = inst.tabs || [];
  inst.tabs.push({ id, url, title: 'New Tab' });
  inst.activeTabId = id;
  saveStateSoon();
  if (state.activeId === instanceId) switchTo(instanceId);
  else sendUi();
}

function updateAudioForKey(key, wc) {
  if (!mainWindow || mainWindow.isDestroyed() || !wc || wc.isDestroyed()) return;
  try {
    const audible = wc.isCurrentlyAudible();
    if (audioState[key] !== audible) {
      audioState[key] = audible;
      const [instanceId, tabId] = key.split('::');
      mainWindow.webContents.send('tab-audio', { instanceId, tabId, audible });
    }
  } catch {}
}

function sleepInactiveTabs() {
  const sleepMins = (state && state.settings && typeof state.settings.autoSleepMinutes === 'number')
    ? state.settings.autoSleepMinutes
    : 20;
  if (!sleepMins || sleepMins <= 0) return;
  const threshold = sleepMins * 60 * 1000;
  const now = Date.now();
  const { inst: activeInst, tab: activeTab } = getActiveTabAndView();
  const activeKey = (activeInst && activeTab) ? tabKey(activeInst.instanceId, activeTab.id) : null;

  Object.entries(views).forEach(([key, view]) => {
    if (key === activeKey) {
      tabLastUsed[key] = now;
      return;
    }
    const last = tabLastUsed[key] || now;
    if (now - last < threshold) return;
    try {
      if (!view.webContents.isDestroyed() && view.webContents.isCurrentlyAudible()) return;
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.getBrowserView() === view) return;
      if (!view.webContents.isDestroyed()) view.webContents.close();
    } catch {}
    delete views[key];
    delete audioState[key];
    delete tabLastUsed[key];
  });
}

function getActiveTabAndView() {
  const inst = state.instances.find((i) => i.instanceId === state.activeId);
  if (!inst || !inst.tabs || !inst.tabs.length) return {};
  const tab = inst.tabs.find((t) => t.id === inst.activeTabId) || inst.tabs[0];
  return { inst, tab, view: views[tabKey(inst.instanceId, tab.id)] || null };
}

function relayout() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { view } = getActiveTabAndView();
  if (!view || overlayOpen) return;
  view.setBounds(getContentBounds());
  view.setAutoResize({ width: true, height: true });
}

function hideActiveView() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBrowserView(null);
}

function showActiveView() {
  if (overlayOpen) return;
  const { view } = getActiveTabAndView();
  if (view && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBrowserView(view);
    relayout();
  }
}

function pushTabNav(instanceId, tab, wc) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send('tab-nav-update', {
      instanceId,
      tabId: tab.id,
      url: tab.url,
      title: tab.title,
      canGoBack: wc.canGoBack(),
      canGoForward: wc.canGoForward(),
      loading: wc.isLoading(),
    });
  } catch {}
}

function createViewForTab(instance, tab) {
  const key = tabKey(instance.instanceId, tab.id);
  tabLastUsed[key] = Date.now();
  if (views[key]) return views[key];
  const partition = 'persist:' + instance.instanceId;
  const view = new BrowserView({
    webPreferences: {
      partition,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'renderer', 'wallet-preload.js'),
      additionalArguments: ['--mm-instance-id=' + instance.instanceId],
    },
  });
  const wc = view.webContents;
  wc.setUserAgent(CHROME_UA);
  try { wc.setAudioMuted(!!tab.muted); } catch {}
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control) return;
    const k = String(input.key || '').toLowerCase();
    if (k === 'd' && !input.shift && mainWindow) {
      event.preventDefault();
      mainWindow.webContents.send('shortcut', 'bookmark');
    } else if (k === 'b' && input.shift && mainWindow) {
      event.preventDefault();
      mainWindow.webContents.send('shortcut', 'bookmarks-bar');
    }
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (isSafeHttpUrl(url)) wc.loadURL(url);
    return { action: 'deny' };
  });
  applyPrivacyHeaders(partition, wc.session);
  applyPermissionHandlers(partition, wc.session);
  attachBlockerToPartition(partition, view);
  if (instance.proxy && instance.proxy.enabled) applyProxyToInstance(instance);

  const onNav = () => {
    try {
      tab.url = wc.getURL();
      if (instance.tabs[0] === tab) instance.url = tab.url;
      tab.title = wc.getTitle() || tab.title;
      saveStateSoon();
      pushTabNav(instance.instanceId, tab, wc);
    } catch {}
  };
  wc.on('did-navigate', onNav);
  wc.on('did-navigate-in-page', onNav);
  wc.on('page-title-updated', (_e, title) => {
    tab.title = title;
    saveStateSoon();
    pushTabNav(instance.instanceId, tab, wc);
  });
  wc.on('did-start-loading', () => pushTabNav(instance.instanceId, tab, wc));
  wc.on('did-stop-loading', () => pushTabNav(instance.instanceId, tab, wc));
  wc.on('media-started-playing', () => setTimeout(() => updateAudioForKey(key, wc), 150));
  wc.on('media-paused', () => setTimeout(() => updateAudioForKey(key, wc), 150));
  wc.on('destroyed', () => {
    if (audioState[key]) {
      delete audioState[key];
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('tab-audio', { instanceId: instance.instanceId, tabId: tab.id, audible: false });
      }
    }
  });
  wc.on('context-menu', (_e, params) => {
    Menu.buildFromTemplate([
      { label: 'Back', enabled: wc.canGoBack(), click: () => wc.goBack() },
      { label: 'Forward', enabled: wc.canGoForward(), click: () => wc.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { role: 'copy', enabled: !!(params.selectionText && params.editFlags.canCopy) },
      { role: 'paste', enabled: params.editFlags.canPaste },
      { label: 'Copy Link', visible: !!params.linkURL, click: () => clipboard.writeText(params.linkURL) },
      { label: 'Copy URL', click: () => clipboard.writeText(wc.getURL()) },
    ]).popup({ window: mainWindow });
  });
  if (isSafeHttpUrl(tab.url)) wc.loadURL(tab.url);
  views[key] = view;
  return view;
}

function switchTo(instanceId) {
  if (!instanceId || overlayOpen) {
    state.activeId = instanceId || state.activeId;
    saveStateSoon();
    sendUi();
    return;
  }
  const inst = state.instances.find((i) => i.instanceId === instanceId);
  if (!inst) return;
  if (!Array.isArray(inst.tabs) || !inst.tabs.length) {
    inst.tabs = [{ id: 'tab-1', url: inst.url, title: inst.label }];
    inst.activeTabId = 'tab-1';
  }
  if (!inst.activeTabId || !inst.tabs.some((t) => t.id === inst.activeTabId)) inst.activeTabId = inst.tabs[0].id;
  const tab = inst.tabs.find((t) => t.id === inst.activeTabId);
  const view = createViewForTab(inst, tab);
  tabLastUsed[tabKey(inst.instanceId, tab.id)] = Date.now();
  mainWindow.setBrowserView(view);
  state.activeId = instanceId;
  saveStateSoon();
  relayout();
  setTimeout(relayout, 80);
  setTimeout(relayout, 250);
  pushTabNav(instanceId, tab, view.webContents);
  sendUi();
}

function sendUi() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('ui-state', {
    instances: state.instances,
    folders: state.folders,
    order: state.order,
    activeId: state.activeId,
    catalog,
    version: app.getVersion(),
    overlayOpen,
    settings: state.settings,
    bookmarks: state.bookmarks,
    audio: audioState,
    vpnStatus: vpnRuntimeStatus,
    lockEnabled: !!loadLock().enabled,
  });
}

function uniqueId(appId) {
  const ids = new Set(state.instances.map((i) => i.instanceId));
  let n = 1;
  while (ids.has(appId + '-' + n)) n += 1;
  return appId + '-' + n;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f1115',
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icons', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  ['resize', 'maximize', 'unmaximize', 'restore', 'show'].forEach((ev) => mainWindow.on(ev, () => {
    relayout();
    setTimeout(relayout, 80);
  }));
  mainWindow.webContents.on('did-finish-load', () => {
    const lock = loadLock();
    mainWindow.webContents.send('boot', { needsLock: !!(lock.enabled && lock.hash), version: app.getVersion() });
    sendUi();
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    const lock = loadLock();
    if (lock.enabled && lock.hash) {
      overlayOpen = true;
      hideActiveView();
    } else if (state.activeId) {
      switchTo(state.activeId);
    }
  });
}

function setupIpc() {
  ipcMain.handle('get-ui', () => ({
    instances: state.instances,
    folders: state.folders,
    order: state.order,
    activeId: state.activeId,
    catalog,
    version: app.getVersion(),
    settings: state.settings,
    bookmarks: state.bookmarks,
    audio: audioState,
    vpnStatus: vpnRuntimeStatus,
    lockEnabled: !!loadLock().enabled,
  }));
  ipcMain.on('switch-instance', (_e, id) => { if (typeof id === 'string') switchTo(id); });
  ipcMain.on('set-overlay', (_e, open) => {
    overlayOpen = !!open;
    if (overlayOpen) hideActiveView();
    else showActiveView();
  });
  ipcMain.on('add-instance', (_e, payload) => {
    if (!payload) return;
    const appDef = catalog.find((a) => a.appId === payload.appId);
    let url = payload.url;
    let appId = payload.appId;
    const color = (appDef && appDef.color) || '#7c5cff';
    let name = (appDef && appDef.name) || 'Custom';
    if (payload.custom) {
      if (!isSafeHttpUrl(payload.url)) return;
      appId = 'custom';
      url = payload.url;
      name = payload.label || new URL(payload.url).hostname;
    } else if (!appDef) {
      return;
    } else {
      url = appDef.url;
    }
    const instanceId = uniqueId(appId);
    const label = (payload.label && String(payload.label).trim()) || name;
    const instance = {
      instanceId,
      appId,
      label,
      color,
      url,
      folderId: null,
      tabs: [{ id: 'tab-1', url, title: label }],
      activeTabId: 'tab-1',
    };
    state.instances.push(instance);
    state.order.push(instanceId);
    saveStateSoon();
    overlayOpen = false;
    switchTo(instanceId);
  });

  ipcMain.on('remove-instance', async (_e, instanceId) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    const tabIds = inst && Array.isArray(inst.tabs) ? inst.tabs.map((t) => t.id) : [];
    for (const tabId of tabIds) {
      const key = tabKey(instanceId, tabId);
      const view = views[key];
      if (view) {
        try {
          if (mainWindow.getBrowserView() === view) mainWindow.setBrowserView(null);
          await view.webContents.session.clearStorageData();
        } catch {}
        try { view.webContents.close(); } catch {}
        delete views[key];
        delete audioState[key];
        delete tabLastUsed[key];
      }
    }
    stopWireproxy(instanceId);
    walletManager.delete(instanceId);
    try { fs.rmSync(path.join(userDataPath, 'wallets', instanceId), { recursive: true, force: true }); } catch {}
    state.instances = state.instances.filter((i) => i.instanceId !== instanceId);
    state.order = state.order.filter((id) => id !== instanceId);
    state.folders.forEach((f) => { f.itemIds = (f.itemIds || []).filter((id) => id !== instanceId); });
    if (state.activeId === instanceId) state.activeId = state.instances[0] ? state.instances[0].instanceId : null;
    saveStateSoon();
    if (state.activeId) switchTo(state.activeId);
    else { hideActiveView(); sendUi(); }
  });

  ipcMain.on('new-tab', (_e, arg) => {
    if (typeof arg === 'string') openNewTab(arg);
    else if (arg && arg.instanceId) openNewTab(arg.instanceId, arg.url);
  });

  ipcMain.on('close-tab', (_e, { instanceId, tabId }) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst || !inst.tabs || inst.tabs.length <= 1) return;
    const idx = inst.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const key = tabKey(instanceId, tabId);
    const view = views[key];
    if (view) {
      try {
        if (mainWindow.getBrowserView() === view) mainWindow.setBrowserView(null);
        view.webContents.close();
      } catch {}
      delete views[key];
      delete audioState[key];
      delete tabLastUsed[key];
    }
    inst.tabs.splice(idx, 1);
    if (inst.activeTabId === tabId) inst.activeTabId = inst.tabs[Math.max(0, idx - 1)].id;
    saveStateSoon();
    if (state.activeId === instanceId) switchTo(instanceId);
    else sendUi();
  });

  ipcMain.on('switch-tab', (_e, { instanceId, tabId }) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst || !inst.tabs || !inst.tabs.some((t) => t.id === tabId)) return;
    inst.activeTabId = tabId;
    saveStateSoon();
    if (state.activeId === instanceId) switchTo(instanceId);
    else sendUi();
  });

  ipcMain.on('navigate', (_e, { instanceId, tabId, url }) => {
    const view = views[tabKey(instanceId, tabId)];
    const target = normalizeAddress(url);
    if (!view || !target || !isSafeHttpUrl(target)) return;
    view.webContents.loadURL(target);
  });
  ipcMain.on('nav-back', (_e, { instanceId, tabId }) => {
    const v = views[tabKey(instanceId, tabId)];
    if (v && v.webContents.canGoBack()) v.webContents.goBack();
  });
  ipcMain.on('nav-forward', (_e, { instanceId, tabId }) => {
    const v = views[tabKey(instanceId, tabId)];
    if (v && v.webContents.canGoForward()) v.webContents.goForward();
  });
  ipcMain.on('nav-reload', (_e, { instanceId, tabId }) => {
    const v = views[tabKey(instanceId, tabId)];
    if (v) v.webContents.reload();
  });

  ipcMain.on('rename-instance', (_e, { instanceId, label }) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst || !label) return;
    inst.label = String(label).slice(0, 40);
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('create-folder', (_e, name) => {
    state.folders.push({ id: 'folder-' + Date.now(), name: (name && String(name).slice(0, 40)) || 'Folder', itemIds: [], open: true });
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('rename-folder', (_e, { folderId, name }) => {
    const f = state.folders.find((x) => x.id === folderId);
    if (!f || !name) return;
    f.name = String(name).slice(0, 40);
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('toggle-folder', (_e, folderId) => {
    const f = state.folders.find((x) => x.id === folderId);
    if (!f) return;
    f.open = !f.open;
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('move-to-folder', (_e, { instanceId, folderId }) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst) return;
    state.folders.forEach((f) => { f.itemIds = (f.itemIds || []).filter((id) => id !== instanceId); });
    inst.folderId = folderId || null;
    if (folderId) {
      const f = state.folders.find((x) => x.id === folderId);
      if (f && !f.itemIds.includes(instanceId)) f.itemIds.push(instanceId);
    }
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('stack-items', (_e, { a, b }) => {
    if (!a || !b || a === b) return;
    const ia = state.instances.find((i) => i.instanceId === a);
    const ib = state.instances.find((i) => i.instanceId === b);
    if (!ia || !ib) return;
    let folder = state.folders.find((f) => f.id === ib.folderId);
    if (!folder) {
      folder = { id: 'folder-' + Date.now(), name: 'Folder', itemIds: [b], open: true };
      state.folders.push(folder);
      ib.folderId = folder.id;
    }
    state.folders.forEach((f) => { f.itemIds = (f.itemIds || []).filter((id) => id !== a); });
    ia.folderId = folder.id;
    if (!folder.itemIds.includes(a)) folder.itemIds.push(a);
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('reorder-item', (_e, { draggedId, targetId }) => {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const inst = state.instances.find((i) => i.instanceId === draggedId);
    const targetInst = state.instances.find((i) => i.instanceId === targetId);
    if (!inst || !targetInst) return;
    if (inst.folderId && inst.folderId === targetInst.folderId) {
      const folder = state.folders.find((f) => f.id === inst.folderId);
      if (folder && Array.isArray(folder.itemIds)) {
        folder.itemIds = folder.itemIds.filter((id) => id !== draggedId);
        const fIdx = folder.itemIds.indexOf(targetId);
        if (fIdx === -1) folder.itemIds.push(draggedId);
        else folder.itemIds.splice(fIdx, 0, draggedId);
        saveStateSoon();
        sendUi();
        return;
      }
    }
    state.folders.forEach((f) => { f.itemIds = (f.itemIds || []).filter((id) => id !== draggedId); });
    inst.folderId = null;
    state.order = state.order.filter((id) => id !== draggedId);
    const idx = state.order.indexOf(targetId);
    if (idx === -1) state.order.push(draggedId);
    else state.order.splice(idx, 0, draggedId);
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('move-instance', (_e, { instanceId, direction }) => moveInstance(instanceId, direction));
  ipcMain.handle('update-profile', async (_e, payload) => {
    if (!payload || !payload.instanceId) return { ok: false, error: 'Invalid profile' };
    const inst = state.instances.find((i) => i.instanceId === payload.instanceId);
    if (!inst) return { ok: false, error: 'Profile not found' };
    if (payload.label && String(payload.label).trim()) {
      inst.label = String(payload.label).trim().slice(0, 40);
    }
    if (payload.color && /^#[0-9a-fA-F]{3,8}$/.test(String(payload.color))) {
      inst.color = String(payload.color);
    }
    if (payload.customIcon !== undefined) {
      inst.customIcon = payload.customIcon || null;
    }
    if (payload.proxy !== undefined) {
      const p = payload.proxy;
      if (p && p.protocol === 'wireguard') {
        const wg = p.wireguard || {};
        if (p.enabled && (!wg.privateKey || !wg.publicKey || !wg.endpoint)) {
          return { ok: false, error: 'WireGuard requires PrivateKey, PublicKey, and Endpoint' };
        }
        inst.proxy = {
          enabled: !!p.enabled,
          killSwitch: p.killSwitch !== false,
          protocol: 'wireguard',
          wireguard: {
            privateKey: String(wg.privateKey || '').trim(),
            address: String(wg.address || '10.0.0.2/32').trim(),
            dns: String(wg.dns || '10.255.255.3').trim(),
            mtu: wg.mtu ? Number(wg.mtu) : '',
            publicKey: String(wg.publicKey || '').trim(),
            presharedKey: String(wg.presharedKey || '').trim(),
            endpoint: String(wg.endpoint || '').trim(),
            allowedIps: String(wg.allowedIps || '0.0.0.0/0').trim(),
          },
        };
      } else if (p && p.host && p.port) {
        const port = Number(p.port);
        if (!Number.isInteger(port) || port <= 0 || port > 65535) {
          return { ok: false, error: 'Proxy port must be between 1 and 65535' };
        }
        inst.proxy = {
          enabled: !!p.enabled,
          killSwitch: p.killSwitch !== false,
          protocol: ['socks5', 'https', 'http'].includes(p.protocol) ? p.protocol : 'socks5',
          host: String(p.host).trim().slice(0, 255),
          port,
          username: String(p.username || '').slice(0, 255),
          password: String(p.password || '').slice(0, 255),
        };
      } else {
        inst.proxy = null;
      }
      await applyProxyToInstance(inst);
    }
    saveStateSoon();
    sendUi();
    return { ok: true };
  });
  ipcMain.handle('toggle-profile-vpn', async (_e, instanceId) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst) return { ok: false, error: 'Profile not found' };
    if (!inst.proxy) return { ok: false, needsConfig: true };
    inst.proxy.enabled = !inst.proxy.enabled;
    await applyProxyToInstance(inst);
    saveStateSoon();
    sendUi();
    return { ok: true, enabled: inst.proxy.enabled, status: vpnRuntimeStatus[instanceId] || 'off' };
  });
  ipcMain.handle('test-profile-proxy', async (_e, instanceId) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst) return { ok: false, error: 'Profile not found' };
    await applyProxyToInstance(inst);
    const ses = session.fromPartition('persist:' + instanceId);
    try {
      const res = await ses.fetch('https://ipinfo.io/json', { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      return {
        ok: true,
        ip: data.ip || 'Unknown',
        country: data.country || '',
        city: data.city || '',
        org: data.org || '',
        proxyEnabled: !!(inst.proxy && inst.proxy.enabled),
      };
    } catch (e) {
      try {
        const res2 = await ses.fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(8000) });
        if (!res2.ok) throw new Error('HTTP ' + res2.status);
        const data2 = await res2.json();
        return {
          ok: true,
          ip: data2.ip || 'Unknown',
          country: '',
          city: '',
          org: '',
          proxyEnabled: !!(inst.proxy && inst.proxy.enabled),
        };
      } catch (e2) {
        return { ok: false, error: (e2 && e2.message) || (e && e.message) || 'Connection failed' };
      }
    }
  });
  ipcMain.on('save-settings', (_e, settings) => {
    state.settings = { ...state.settings, ...(settings || {}) };
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('user-activity', () => { lastActivity = Date.now(); });
  ipcMain.on('delete-folder', (_e, folderId) => {
    state.instances.forEach((i) => { if (i.folderId === folderId) i.folderId = null; });
    state.folders = state.folders.filter((x) => x.id !== folderId);
    saveStateSoon();
    sendUi();
  });

  ipcMain.handle('set-password', (_e, { current, next }) => {
    const lock = loadLock();
    if (lock.enabled && lock.hash && hashPassword(current || '', lock.salt) !== lock.hash) {
      return { ok: false, error: 'Current password is incorrect' };
    }
    if (!next || String(next).length < 4) {
      return { ok: false, error: 'Password must be at least 4 characters' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    saveLock({ enabled: true, salt, hash: hashPassword(next, salt) });
    sendUi();
    return { ok: true };
  });
  ipcMain.handle('disable-password', (_e, current) => {
    const lock = loadLock();
    if (!lock.enabled) return { ok: true };
    if (hashPassword(current || '', lock.salt) !== lock.hash) {
      return { ok: false, error: 'Incorrect password' };
    }
    saveLock({ enabled: false, salt: null, hash: null });
    sendUi();
    return { ok: true };
  });
  ipcMain.handle('unlock', (_e, password) => {
    const lock = loadLock();
    if (!lock.enabled) return { ok: true };
    if (hashPassword(password || '', lock.salt) !== lock.hash) return { ok: false };
    overlayOpen = false;
    if (state.activeId) switchTo(state.activeId);
    else sendUi();
    return { ok: true };
  });
  ipcMain.on('lock-now', () => {
    const lock = loadLock();
    if (!lock.enabled) return;
    overlayOpen = true;
    hideActiveView();
    mainWindow.webContents.send('need-lock');
  });

  ipcMain.handle('check-update', async () => {
    try {
      const res = await fetch('https://api.github.com/repos/ghassemikiarash/multi-messenger/releases/latest', {
        headers: { 'User-Agent': 'multi-messenger' },
      });
      if (!res.ok) return { ok: true, current: app.getVersion(), available: false };
      const data = await res.json();
      const latest = String(data.tag_name || '').replace(/^v/, '');
      const current = app.getVersion();
      return {
        ok: true,
        current,
        latest: latest || current,
        available: isNewerVersion(latest, current),
        url: data.html_url,
      };
    } catch {
      return { ok: true, current: app.getVersion(), available: false };
    }
  });
  ipcMain.handle('download-update', async (_e, url) => {
    await shell.openExternal(url || 'https://github.com/ghassemikiarash/multi-messenger/releases/latest');
    return { ok: true };
  });
  ipcMain.handle('apply-update', async () => {
    try {
      const res = await fetch('https://api.github.com/repos/ghassemikiarash/multi-messenger/releases/latest', {
        headers: { 'User-Agent': 'multi-messenger' },
      });
      if (!res.ok) return { ok: false, error: 'Failed to fetch release info' };
      const data = await res.json();
      const asset = (data.assets || []).find((a) => /Setup.*\.exe$/i.test(a.name));
      if (!asset) return { ok: false, error: 'Installer not found in the latest release' };
      const fileRes = await fetch(asset.browser_download_url);
      if (!fileRes.ok) return { ok: false, error: 'Failed to download installer' };
      const buf = Buffer.from(await fileRes.arrayBuffer());
      const tmpPath = path.join(app.getPath('temp'), asset.name);
      fs.writeFileSync(tmpPath, buf);
      spawn(tmpPath, ['/S'], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => app.quit(), 1000);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Update failed' };
    }
  });
  ipcMain.on('open-external', (_e, url) => { if (isSafeHttpUrl(url)) shell.openExternal(url); });

  // ---- Bookmarks ----
  const cleanTitle = (t, url) => {
    const x = String(t || '').trim().slice(0, 80);
    if (x) return x;
    try { return new URL(url).hostname; } catch { return String(url).slice(0, 40); }
  };
  const setBookmarksBar = (v) => {
    state.settings.showBookmarksBar = !!v;
    saveStateSoon();
    relayout();
    setTimeout(relayout, 60);
    sendUi();
  };
  ipcMain.on('toggle-bookmark', (_e, { title, url }) => {
    if (!isSafeHttpUrl(url) || String(url).length > 2000) return;
    const idx = state.bookmarks.findIndex((b) => b.url === url);
    if (idx >= 0) state.bookmarks.splice(idx, 1);
    else state.bookmarks.push({ id: 'bm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5), title: cleanTitle(title, url), url });
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('rename-bookmark', (_e, { id, title }) => {
    const b = state.bookmarks.find((x) => x.id === id);
    if (!b) return;
    b.title = cleanTitle(title, b.url);
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('open-bookmark', (_e, { url, newTab }) => {
    if (!isSafeHttpUrl(url)) return;
    const { inst, view } = getActiveTabAndView();
    if (!inst) return;
    if (newTab || !view) openNewTab(inst.instanceId, url);
    else view.webContents.loadURL(url);
  });
  ipcMain.on('bookmark-menu', (_e, id) => {
    const b = state.bookmarks.find((x) => x.id === id);
    if (!b) return;
    Menu.buildFromTemplate([
      { label: 'Open in new tab', click: () => { if (state.activeId) openNewTab(state.activeId, b.url); } },
      { label: 'Rename', click: () => { if (mainWindow) mainWindow.webContents.send('ask-rename', { type: 'bookmark', id: b.id, value: b.title }); } },
      { type: 'separator' },
      { label: 'Delete bookmark', click: () => { state.bookmarks = state.bookmarks.filter((x) => x.id !== b.id); saveStateSoon(); sendUi(); } },
    ]).popup({ window: mainWindow });
  });
  ipcMain.on('bookmarks-bar-menu', () => {
    Menu.buildFromTemplate([{ label: 'Hide bookmarks bar', click: () => setBookmarksBar(false) }]).popup({ window: mainWindow });
  });
  ipcMain.on('toggle-bookmarks-bar', () => setBookmarksBar(state.settings.showBookmarksBar === false));

  // ---- Per-tab mute ----
  ipcMain.on('toggle-mute', (_e, { instanceId, tabId }) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    const tab = inst && (inst.tabs || []).find((t) => t.id === tabId);
    if (!tab) return;
    tab.muted = !tab.muted;
    const v = views[tabKey(instanceId, tabId)];
    if (v && !v.webContents.isDestroyed()) { try { v.webContents.setAudioMuted(tab.muted); } catch {} }
    saveStateSoon();
    sendUi();
  });

  // ---- Right-side panel (wallet activity) ----
  ipcMain.on('set-right-panel', (_e, px) => {
    rightPanelWidth = Math.max(0, Math.min(Number(px) || 0, 900));
    relayout();
    setTimeout(relayout, 40);
  });
  ipcMain.handle('wallet-get-activity', (_e, instanceId) => getOrCreateWallet(instanceId).getActivity());
  ipcMain.handle('wallet-clear-activity', (_e, instanceId) => { getOrCreateWallet(instanceId).clearActivity(); return true; });

  ipcMain.handle('wallet-request', async (_e, req) => {
    if (!req || !req.instanceId) return { error: { code: -32602, message: 'Invalid profile ID' } };
    try { return { result: await getOrCreateWallet(req.instanceId).handleRequest(req) }; }
    catch (err) { return { error: { code: err.code || -32603, message: err.message || 'Wallet error' } }; }
  });
  ipcMain.on('wallet-confirm-response', (_e, { id, approved }) => resolveConfirm(id, approved));
  ipcMain.handle('wallet-get-state', (_e, instanceId) => getOrCreateWallet(instanceId).getPublicState());
  ipcMain.handle('wallet-import-key', (_e, { instanceId, pk }) => {
    try { return { ok: true, address: getOrCreateWallet(instanceId).importPrivateKey(pk) }; }
    catch { return { ok: false, error: 'Invalid private key' }; }
  });
  ipcMain.handle('wallet-remove', (_e, instanceId) => { getOrCreateWallet(instanceId).removeWallet(); return { ok: true }; });
  ipcMain.handle('wallet-reveal-key', (_e, payload) => {
    const instanceId = typeof payload === 'string' ? payload : (payload && payload.instanceId);
    const password = typeof payload === 'object' && payload ? payload.password : undefined;
    const lock = loadLock();
    if (lock.enabled && lock.hash) {
      if (!password || hashPassword(password, lock.salt) !== lock.hash) {
        return { ok: false, error: 'Incorrect lock password' };
      }
    }
    return { ok: true, key: getOrCreateWallet(instanceId).revealPrivateKey() };
  });
  ipcMain.handle('wallet-set-chain', (_e, { instanceId, chainId }) => { getOrCreateWallet(instanceId).setChain(chainId); return getOrCreateWallet(instanceId).getPublicState(); });
  ipcMain.handle('wallet-set-autosign', (_e, { instanceId, chainId, value }) => { getOrCreateWallet(instanceId).setAutoSign(chainId, value); return getOrCreateWallet(instanceId).getPublicState(); });
  ipcMain.handle('wallet-set-gascap', (_e, { instanceId, gwei }) => { getOrCreateWallet(instanceId).setGasCap(gwei); return getOrCreateWallet(instanceId).getPublicState(); });
  ipcMain.handle('wallet-add-network', (_e, { instanceId, network }) => {
    const w = getOrCreateWallet(instanceId);
    const r = w.addNetwork(network);
    return { ...r, state: w.getPublicState() };
  });
  ipcMain.handle('wallet-remove-network', (_e, { instanceId, chainId }) => {
    const w = getOrCreateWallet(instanceId);
    const r = w.removeNetwork(chainId);
    return { ...r, state: w.getPublicState() };
  });
  ipcMain.handle('wallet-set-network-gas', (_e, { instanceId, chainId, gas }) => {
    const w = getOrCreateWallet(instanceId);
    w.setNetworkGas(chainId, gas);
    return w.getPublicState();
  });
  ipcMain.handle('wallet-is-testnet', (_e, { instanceId, chainId }) => getOrCreateWallet(instanceId).isTestnet(chainId));
}

app.on('login', (event, webContents, _details, authInfo, callback) => {
  if (!authInfo || !authInfo.isProxy || !webContents) return;
  try {
    const ses = webContents.session;
    for (const [partition, creds] of proxyAuthByPartition.entries()) {
      if (session.fromPartition(partition) === ses) {
        event.preventDefault();
        callback(creds.username, creds.password);
        return;
      }
    }
  } catch {}
});

app.whenReady().then(() => {
  userDataPath = app.getPath('userData');
  statePath = path.join(userDataPath, 'state.json');
  lockPath = path.join(userDataPath, 'lock.json');
  state = loadState();
  (state.instances || []).forEach((inst) => {
    if (inst.proxy && inst.proxy.enabled) applyProxyToInstance(inst);
  });
  setupIpc();
  attachNativeMenus(() => ({
    state,
    mainWindow,
    refresh: sendUi,
    saveStateSoon,
    moveInstance,
    toggleProfileVpn: async (instanceId) => {
      const inst = state.instances.find((i) => i.instanceId === instanceId);
      if (!inst || !inst.proxy) return;
      inst.proxy.enabled = !inst.proxy.enabled;
      await applyProxyToInstance(inst);
      saveStateSoon();
      sendUi();
    },
  }));
  createWindow();
  initAdblock();
  setInterval(sleepInactiveTabs, 60 * 1000);

  setInterval(() => {
    const minutes = (state.settings && state.settings.autoLockMinutes) || 0;
    if (!minutes || overlayOpen) return;
    const lock = loadLock();
    if (!lock.enabled || !lock.hash) return;
    if (Date.now() - lastActivity > minutes * 60 * 1000) {
      overlayOpen = true;
      hideActiveView();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('need-lock');
    }
  }, 30 * 1000);

  setTimeout(async () => {
    try {
      const res = await fetch('https://api.github.com/repos/ghassemikiarash/multi-messenger/releases/latest', {
        headers: { 'User-Agent': 'multi-messenger' },
      });
      if (!res.ok) return;
      const data = await res.json();
      const latest = String(data.tag_name || '').replace(/^v/, '');
      const current = app.getVersion();
      if (isNewerVersion(latest, current) && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update-available', { latest, current, url: data.html_url });
      }
    } catch {}
  }, 4000);
});

app.on('before-quit', () => { stopAllWireproxies(); saveStateNow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
