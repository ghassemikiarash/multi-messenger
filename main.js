const { app, BrowserWindow, BrowserView, ipcMain, Menu, clipboard, shell, session, dialog, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');
const net = require('net');
const attachNativeMenus = require('./native-menus');
const { createWallet, resolveConfirm } = require('./wallet');
const vpn = require('./vpn-manager');
const fpMgr = require('./fingerprint-manager');
const { createPasswordManager } = require('./password-manager');

const walletManager = new Map(); // instanceId -> wallet instance, fully isolated per profile
const popupInstanceMap = new WeakMap(); // child popup webContents -> instanceId
let ElectronBlocker = null;
try { ElectronBlocker = require('@ghostery/adblocker-electron').ElectronBlocker; } catch { ElectronBlocker = null; }

// Privacy: stop WebRTC and HTTP/3 QUIC from leaking the real local/public IP behind a VPN/proxy
app.commandLine.appendSwitch('webrtc-ip-handling-policy', 'disable_non_proxied_udp');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
app.commandLine.appendSwitch('enable-features', 'WebRtcHideLocalIpsWithMdns');
app.commandLine.appendSwitch('disable-quic');

const SIDEBAR_WIDTH = 78;
const TOOLBAR_HEIGHT = 78;
const BOOKMARKS_BAR_HEIGHT = 34;
let rightPanelWidth = 0;
let audioState = {};
const tabLastUsed = {};
const catalog = require('./catalog.json');
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
app.userAgentFallback = CHROME_UA;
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
const vpnProcs = new Map(); // instanceId -> { type, proc, port, files: [] }
const applyingProxyLocks = new Map(); // instanceId -> Promise
const killSwitchTripped = new Set(); // partition strings actively blocked by Kill Switch
const vpnRuntimeStatus = {}; // instanceId -> 'off' | 'connecting' | 'connected' | 'blocked' | 'error'
const vpnRuntimeError = {}; // instanceId -> string
const vpnGeoByInstance = {}; // instanceId -> { ip, countryCode, country, city, lat, lon, timezone, locale, languages, acceptLanguage, isp, latencyMs }
let pendingBlockerViews = [];

function stopVpnTunnel(instanceId) {
  const entry = vpnProcs.get(instanceId);
  if (entry) {
    vpnProcs.delete(instanceId);
    try { if (entry.proc && !entry.proc.killed) entry.proc.kill(); } catch {}
    if (Array.isArray(entry.files)) {
      entry.files.forEach((f) => { try { if (f && fs.existsSync(f)) fs.unlinkSync(f); } catch {} });
    }
    if (entry.type === 'ikev2') {
      vpn.disconnectIkev2(instanceId).catch(() => {});
    }
  }
}

function stopAllVpnTunnels() {
  for (const id of Array.from(vpnProcs.keys())) stopVpnTunnel(id);
}

async function applySpoofToWebContents(instanceId, wc) {
  if (!wc || wc.isDestroyed()) return;
  const inst = state && state.instances ? state.instances.find((i) => i.instanceId === instanceId) : null;
  const fp = inst && inst.fingerprint && inst.fingerprint.enabled ? inst.fingerprint : null;

  try {
    if (typeof wc.setWebRTCIPHandlingPolicy === 'function') {
      const webrtcMode = fp && fp.scripts ? fp.scripts.webrtc : 'masked';
      wc.setWebRTCIPHandlingPolicy(webrtcMode === 'enabled' ? 'default' : 'disable_non_proxied_udp');
    }
  } catch {}

  const targetUa = (fp && fp.browser && (fp.browser.headersUa || fp.browser.jsUa)) || CHROME_UA;
  try { wc.setUserAgent(targetUa); } catch {}
  try { wc.session.setUserAgent(targetUa); } catch {}

  // Never attach wc.debugger (CDP) to browsing tabs: anti-bot systems (Cloudflare Turnstile,
  // Google reCAPTCHA) detect attached CDP debuggers and hang/fail verification.
  // Timezone, locale, geolocation, and Client Hints are spoofed via preload + onBeforeSendHeaders.
  try {
    if (wc.debugger && wc.debugger.isAttached()) wc.debugger.detach();
  } catch {}
}

async function applySpoofToInstanceViews(instanceId) {
  const inst = state && state.instances ? state.instances.find((i) => i.instanceId === instanceId) : null;
  if (!inst || !Array.isArray(inst.tabs)) return;
  for (const tab of inst.tabs) {
    const view = views[tabKey(instanceId, tab.id)];
    if (view && !view.webContents.isDestroyed()) {
      await applySpoofToWebContents(instanceId, view.webContents);
    }
  }
}

async function fetchIpGeoViaSession(ses) {
  const t0 = Date.now();
  try {
    const res = await ses.fetch('https://ipwho.is/', { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const d = await res.json();
      if (d && d.ip && d.success !== false) {
        const loc = vpn.getLocaleForCountry(d.country_code);
        return {
          ip: d.ip,
          countryCode: d.country_code || '',
          country: d.country || '',
          city: d.city || '',
          lat: typeof d.latitude === 'number' ? d.latitude : null,
          lon: typeof d.longitude === 'number' ? d.longitude : null,
          timezone: (d.timezone && d.timezone.id) || '',
          isp: (d.connection && d.connection.isp) || '',
          locale: loc.locale,
          languages: loc.languages,
          acceptLanguage: loc.acceptLanguage,
          latencyMs: Date.now() - t0,
        };
      }
    }
  } catch {}

  try {
    const res2 = await ses.fetch('https://ipinfo.io/json', { signal: AbortSignal.timeout(8000) });
    if (res2.ok) {
      const d2 = await res2.json();
      const [latStr, lonStr] = String(d2.loc || '').split(',');
      const lat = latStr ? Number(latStr) : null;
      const lon = lonStr ? Number(lonStr) : null;
      const loc = vpn.getLocaleForCountry(d2.country);
      return {
        ip: d2.ip || 'Unknown',
        countryCode: d2.country || '',
        country: d2.country || '',
        city: d2.city || '',
        lat: Number.isFinite(lat) ? lat : null,
        lon: Number.isFinite(lon) ? lon : null,
        timezone: d2.timezone || '',
        isp: d2.org || '',
        locale: loc.locale,
        languages: loc.languages,
        acceptLanguage: loc.acceptLanguage,
        latencyMs: Date.now() - t0,
      };
    }
  } catch {}

  try {
    const res3 = await ses.fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(6000) });
    if (res3.ok) {
      const d3 = await res3.json();
      return {
        ip: d3.ip || 'Unknown',
        countryCode: '',
        country: '',
        city: '',
        lat: null,
        lon: null,
        timezone: '',
        isp: '',
        locale: 'en-US',
        languages: ['en-US', 'en'],
        acceptLanguage: 'en-US,en;q=0.9',
        latencyMs: Date.now() - t0,
      };
    }
  } catch {}

  try {
    const res4 = await ses.fetch('https://1.1.1.1/cdn-cgi/trace', { signal: AbortSignal.timeout(6000) });
    if (res4.ok) {
      const txt = await res4.text();
      const ipM = txt.match(/^ip=(.+)$/m);
      const locM = txt.match(/^loc=(.+)$/m);
      if (ipM && ipM[1]) {
        const cc = locM ? locM[1].trim() : '';
        const loc = vpn.getLocaleForCountry(cc);
        return {
          ip: ipM[1].trim(),
          countryCode: cc,
          country: cc,
          city: '',
          lat: null,
          lon: null,
          timezone: '',
          isp: 'Cloudflare',
          locale: loc.locale,
          languages: loc.languages,
          acceptLanguage: loc.acceptLanguage,
          latencyMs: Date.now() - t0,
        };
      }
    }
  } catch {}
  return null;
}

async function syncGeoSpoofForInstance(inst) {
  if (!inst || !inst.instanceId) return null;
  const ses = session.fromPartition('persist:' + inst.instanceId);
  const geo = await fetchIpGeoViaSession(ses);
  if (geo) {
    vpnGeoByInstance[inst.instanceId] = geo;
    await applySpoofToInstanceViews(inst.instanceId);
    sendUi();
  }
  return geo;
}

async function engageKillSwitch(ses, instanceId, reason) {
  const partition = 'persist:' + instanceId;
  killSwitchTripped.add(partition);
  try {
    await ses.closeAllConnections().catch(() => {});
    await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:1', proxyBypassRules: '' });
  } catch {}
  vpnRuntimeStatus[instanceId] = 'blocked';
  vpnRuntimeError[instanceId] = reason || 'Kill Switch active: all traffic blocked';
  sendUi();
}

async function preLockKillSwitch(ses, instanceId, p) {
  const partition = 'persist:' + instanceId;
  if (p && p.killSwitch !== false) {
    killSwitchTripped.add(partition);
    try {
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:1', proxyBypassRules: '' });
    } catch {}
  }
  vpnRuntimeStatus[instanceId] = 'connecting';
  vpnRuntimeError[instanceId] = '';
  sendUi();
}

async function applyProxyToInstance(inst) {
  if (!inst || !inst.instanceId) return;
  const prev = applyingProxyLocks.get(inst.instanceId) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => applyProxyToInstanceInner(inst));
  applyingProxyLocks.set(inst.instanceId, run);
  try {
    return await run;
  } finally {
    if (applyingProxyLocks.get(inst.instanceId) === run) {
      applyingProxyLocks.delete(inst.instanceId);
    }
  }
}

async function applyProxyToInstanceInner(inst) {
  if (!inst || !inst.instanceId) return;
  const partition = 'persist:' + inst.instanceId;
  const ses = session.fromPartition(partition);
  const p = inst.proxy;
  stopVpnTunnel(inst.instanceId);
  try {
    if (!p || !p.enabled) {
      killSwitchTripped.delete(partition);
      proxyAuthByPartition.delete(partition);
      delete vpnGeoByInstance[inst.instanceId];
      vpnRuntimeError[inst.instanceId] = '';
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({ mode: 'direct' });
      vpnRuntimeStatus[inst.instanceId] = 'off';
      await applySpoofToInstanceViews(inst.instanceId);
      sendUi();
      return;
    }

    vpnRuntimeStatus[inst.instanceId] = 'connecting';
    vpnRuntimeError[inst.instanceId] = '';
    sendUi();
    await preLockKillSwitch(ses, inst.instanceId, p);

    const handleTunnelFailure = async (errMsg) => {
      if (p.killSwitch !== false) {
        await engageKillSwitch(ses, inst.instanceId, errMsg);
      } else {
        killSwitchTripped.delete(partition);
        vpnRuntimeStatus[inst.instanceId] = 'error';
        vpnRuntimeError[inst.instanceId] = errMsg || 'VPN connection failed';
        sendUi();
      }
    };

    if (p.protocol === 'wireguard') {
      const wg = p.wireguard || {};
      const wpBin = vpn.getBinPath('wireproxy.exe');
      if (!wpBin || !wg.privateKey || !wg.publicKey || !wg.endpoint) {
        return handleTunnelFailure('WireGuard requires PrivateKey, PublicKey, and Endpoint');
      }
      const localPort = await vpn.findFreePort();
      const confPath = path.join(userDataPath, 'wg-' + inst.instanceId + '.conf');
      fs.writeFileSync(confPath, vpn.buildWireproxyIni(wg, localPort), 'utf-8');
      const proc = spawn(wpBin, ['-c', confPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      vpnProcs.set(inst.instanceId, { type: 'wireguard', proc, port: localPort, files: [confPath] });

      let wgErr = '';
      const onWgLog = (d) => {
        const s = String(d || '');
        if (/error|failed|fatal|invalid|refused|denied/i.test(s)) {
          wgErr = (wgErr + '\n' + s.trim()).slice(-300);
        }
      };
      if (proc.stdout) proc.stdout.on('data', onWgLog);
      if (proc.stderr) proc.stderr.on('data', onWgLog);
      proc.on('exit', () => {
        const cur = vpnProcs.get(inst.instanceId);
        if (cur && cur.proc === proc) {
          vpnProcs.delete(inst.instanceId);
          const latest = state.instances.find((x) => x.instanceId === inst.instanceId);
          if (latest && latest.proxy && latest.proxy.enabled && latest.proxy.killSwitch !== false) {
            engageKillSwitch(ses, inst.instanceId, wgErr.trim() || 'WireGuard tunnel disconnected');
          } else {
            vpnRuntimeStatus[inst.instanceId] = 'error';
            vpnRuntimeError[inst.instanceId] = wgErr.trim() || 'WireGuard disconnected';
            sendUi();
          }
        }
      });

      const ready = await vpn.waitForPort(localPort, 8000);
      if (!ready || !vpnProcs.has(inst.instanceId)) {
        stopVpnTunnel(inst.instanceId);
        return handleTunnelFailure(wgErr.trim() || 'WireGuard tunnel failed to start');
      }
      killSwitchTripped.delete(partition);
      proxyAuthByPartition.delete(partition);
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:' + localPort, proxyBypassRules: '' });
      const geo = await syncGeoSpoofForInstance(inst);
      if (!geo) {
        stopVpnTunnel(inst.instanceId);
        return handleTunnelFailure(wgErr.trim() || 'WireGuard handshake timed out (endpoint unreachable or blocked)');
      }
      vpnRuntimeStatus[inst.instanceId] = 'connected';
      vpnRuntimeError[inst.instanceId] = '';
      sendUi();
      return;
    }

    if (p.protocol === 'v2ray') {
      const xrayBin = vpn.getBinPath('xray.exe');
      if (!xrayBin || !p.v2ray || !p.v2ray.config) {
        return handleTunnelFailure('V2Ray/Xray requires a valid vless/vmess/trojan/ss URI or JSON');
      }
      const localPort = await vpn.findFreePort();
      const confPath = path.join(userDataPath, 'xray-' + inst.instanceId + '.json');
      const xrayJson = vpn.buildXrayConfig(p.v2ray.config, localPort, p.v2ray.dns);
      fs.writeFileSync(confPath, JSON.stringify(xrayJson, null, 2), 'utf-8');
      const proc = spawn(xrayBin, ['run', '-c', confPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      vpnProcs.set(inst.instanceId, { type: 'v2ray', proc, port: localPort, files: [confPath] });

      let lastErr = '';
      const onXrayLog = (d) => {
        const s = String(d || '').trim();
        if (s) lastErr = (lastErr + '\n' + s).slice(-300);
      };
      if (proc.stdout) proc.stdout.on('data', onXrayLog);
      if (proc.stderr) proc.stderr.on('data', onXrayLog);
      proc.on('exit', () => {
        const cur = vpnProcs.get(inst.instanceId);
        if (cur && cur.proc === proc) {
          vpnProcs.delete(inst.instanceId);
          const latest = state.instances.find((x) => x.instanceId === inst.instanceId);
          if (latest && latest.proxy && latest.proxy.enabled && latest.proxy.killSwitch !== false) {
            engageKillSwitch(ses, inst.instanceId, lastErr || 'Xray tunnel disconnected');
          } else {
            vpnRuntimeStatus[inst.instanceId] = 'error';
            vpnRuntimeError[inst.instanceId] = lastErr || 'Xray disconnected';
            sendUi();
          }
        }
      });

      const ready = await vpn.waitForPort(localPort, 5000);
      if (!ready || !vpnProcs.has(inst.instanceId)) {
        stopVpnTunnel(inst.instanceId);
        return handleTunnelFailure(lastErr || 'Xray tunnel failed to listen');
      }
      killSwitchTripped.delete(partition);
      proxyAuthByPartition.delete(partition);
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:' + localPort, proxyBypassRules: '' });
      const geo = await syncGeoSpoofForInstance(inst);
      if (!geo) {
        stopVpnTunnel(inst.instanceId);
        return handleTunnelFailure(lastErr || 'Xray server did not respond (check config or network)');
      }
      vpnRuntimeStatus[inst.instanceId] = 'connected';
      vpnRuntimeError[inst.instanceId] = '';
      sendUi();
      return;
    }

    if (p.protocol === 'openvpn') {
      const ovpnBin = vpn.getOpenVpnPath();
      const ov = p.openvpn || {};
      if (!ovpnBin) {
        return handleTunnelFailure('OpenVPN client not found. Install OpenVPN GUI or place openvpn.exe in bin/.');
      }
      if (!ov.ovpnConfig || !String(ov.ovpnConfig).trim()) {
        return handleTunnelFailure('OpenVPN requires a .ovpn config');
      }
      const confPath = path.join(userDataPath, 'ovpn-' + inst.instanceId + '.ovpn');
      const authPath = path.join(userDataPath, 'ovpn-auth-' + inst.instanceId + '.txt');
      const files = [confPath];
      let ovpnText = String(ov.ovpnConfig);
      if (ov.username && ov.password) {
        fs.writeFileSync(authPath, String(ov.username) + '\n' + String(ov.password) + '\n', 'utf-8');
        files.push(authPath);
        ovpnText = ovpnText.replace(/^\s*auth-user-pass.*$/gm, '') + '\nauth-user-pass "' + authPath.replace(/\\/g, '\\\\') + '"\n';
      }
      fs.writeFileSync(confPath, ovpnText, 'utf-8');
      const proc = spawn(ovpnBin, ['--config', confPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      vpnProcs.set(inst.instanceId, { type: 'openvpn', proc, port: null, files });

      let connected = false;
      let errBuf = '';
      await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(), 10000);
        const onData = (chunk) => {
          const s = String(chunk || '');
          errBuf = (errBuf + s).slice(-300);
          if (s.includes('Initialization Sequence Completed')) {
            connected = true;
            clearTimeout(timer);
            resolve();
          }
        };
        proc.stdout.on('data', onData);
        proc.stderr.on('data', onData);
        proc.on('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });

      proc.on('exit', () => {
        const cur = vpnProcs.get(inst.instanceId);
        if (cur && cur.proc === proc) {
          vpnProcs.delete(inst.instanceId);
          const latest = state.instances.find((x) => x.instanceId === inst.instanceId);
          if (latest && latest.proxy && latest.proxy.enabled && latest.proxy.killSwitch !== false) {
            engageKillSwitch(ses, inst.instanceId, 'OpenVPN disconnected');
          } else {
            vpnRuntimeStatus[inst.instanceId] = 'error';
            vpnRuntimeError[inst.instanceId] = 'OpenVPN disconnected';
            sendUi();
          }
        }
      });

      if (!connected) {
        stopVpnTunnel(inst.instanceId);
        return handleTunnelFailure(errBuf.trim() || 'OpenVPN failed (may require Admin/Wintun driver)');
      }
      killSwitchTripped.delete(partition);
      proxyAuthByPartition.delete(partition);
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({ mode: 'system' });
      vpnRuntimeStatus[inst.instanceId] = 'connected';
      vpnRuntimeError[inst.instanceId] = '';
      sendUi();
      if (p.autoMatchIp !== false) syncGeoSpoofForInstance(inst).catch(() => {});
      return;
    }

    if (p.protocol === 'ikev2') {
      const ike = p.ikev2 || {};
      await vpn.connectIkev2(inst.instanceId, ike);
      vpnProcs.set(inst.instanceId, { type: 'ikev2', proc: null, port: null, files: [] });
      killSwitchTripped.delete(partition);
      proxyAuthByPartition.delete(partition);
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({ mode: 'system' });
      vpnRuntimeStatus[inst.instanceId] = 'connected';
      vpnRuntimeError[inst.instanceId] = '';
      sendUi();
      if (p.autoMatchIp !== false) syncGeoSpoofForInstance(inst).catch(() => {});
      return;
    }

    if (p.host && p.port) {
      const proto = ['socks5', 'https', 'http'].includes(p.protocol) ? p.protocol : 'socks5';
      const port = Number(p.port);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        return handleTunnelFailure('Invalid proxy port');
      }
      killSwitchTripped.delete(partition);
      proxyAuthByPartition.set(partition, {
        username: String(p.username || ''),
        password: String(p.password || ''),
      });
      await ses.closeAllConnections().catch(() => {});
      await ses.setProxy({
        proxyRules: proto + '://' + String(p.host).trim() + ':' + port,
        proxyBypassRules: '',
      });
      const geo = await syncGeoSpoofForInstance(inst);
      if (!geo) {
        return handleTunnelFailure('Proxy server unreachable or authentication failed');
      }
      vpnRuntimeStatus[inst.instanceId] = 'connected';
      vpnRuntimeError[inst.instanceId] = '';
      sendUi();
    } else {
      return handleTunnelFailure('Missing VPN/Proxy configuration');
    }
  } catch (e) {
    console.error('applyProxyToInstance error:', e && e.message);
    if (p && p.enabled && p.killSwitch !== false) await engageKillSwitch(ses, inst.instanceId, e && e.message);
    else {
      vpnRuntimeStatus[inst.instanceId] = 'error';
      vpnRuntimeError[inst.instanceId] = (e && e.message) || 'Connection error';
      sendUi();
    }
  }
}

function startVpnWatchdog() {
  setInterval(async () => {
    if (!state || !Array.isArray(state.instances)) return;
    for (const inst of state.instances) {
      const p = inst.proxy;
      if (!p || !p.enabled) continue;
      if (applyingProxyLocks.has(inst.instanceId)) continue;
      const st = vpnRuntimeStatus[inst.instanceId];
      if (st === 'connecting') continue;
      const ses = session.fromPartition('persist:' + inst.instanceId);
      let healthy = true;

      if (p.protocol === 'wireguard' || p.protocol === 'v2ray') {
        const entry = vpnProcs.get(inst.instanceId);
        healthy = !!(entry && entry.proc && !entry.proc.killed && entry.proc.exitCode === null);
      } else if (p.protocol === 'openvpn') {
        const entry = vpnProcs.get(inst.instanceId);
        healthy = !!(entry && entry.proc && !entry.proc.killed && entry.proc.exitCode === null);
      } else if (p.protocol === 'ikev2') {
        healthy = await vpn.isIkev2Connected(inst.instanceId);
      }

      if (!healthy) {
        if (p.killSwitch !== false && st !== 'blocked') {
          await engageKillSwitch(ses, inst.instanceId, 'Tunnel health check failed (Kill Switch active)');
        }
        if (p.autoReconnect) {
          applyProxyToInstance(inst).catch(() => {});
        }
      }
    }
  }, 6000);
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
    const isCaptchaOrAuthUrl = (u) => /:\/\/([^/]*\.)?(challenges\.cloudflare\.com|recaptcha\.net|arkoselabs\.com|funcaptcha\.com|hcaptcha\.com|x\.com|twitter\.com|twimg\.com|accounts\.google\.com|appleid\.apple\.com)\b|google\.com\/recaptcha|gstatic\.com\/recaptcha|\/cdn-cgi\/challenge-platform\//i.test(String(u || ''));
    const origBeforeReq = blocker.onBeforeRequest.bind(blocker);
    blocker.onBeforeRequest = (details, callback) => {
      if (isCaptchaOrAuthUrl(details.url) || isCaptchaOrAuthUrl(details.referrer)) return callback({});
      return origBeforeReq(details, callback);
    };
    const origHeadersRec = blocker.onHeadersReceived.bind(blocker);
    blocker.onHeadersReceived = (details, callback) => {
      if (isCaptchaOrAuthUrl(details.url)) return callback({});
      return origHeadersRec(details, callback);
    };
    const origCosmetic = blocker.onInjectCosmeticFilters.bind(blocker);
    blocker.onInjectCosmeticFilters = async (event, url, msg) => {
      if (isCaptchaOrAuthUrl(url)) return;
      return origCosmetic(event, url, msg);
    };
    const pending = pendingBlockerViews;
    pendingBlockerViews = [];
    pending.forEach(({ partition, view }) => {
      if (!view.webContents.isDestroyed()) attachBlockerToPartition(partition, view);
    });
  } catch (e) {
    console.error('adblock init failed:', e && e.message);
  }
}

function isAdblockDisabledForInstance(instanceId) {
  const inst = state && state.instances ? state.instances.find((i) => i.instanceId === instanceId) : null;
  return !!(inst && inst.fingerprint && inst.fingerprint.scripts && inst.fingerprint.scripts.adblock === 'disabled');
}

function attachBlockerToPartition(partition, view) {
  const instanceId = partition.startsWith('persist:') ? partition.slice('persist:'.length) : partition;
  if (isAdblockDisabledForInstance(instanceId)) return;
  if (blockedPartitions.has(partition)) return;
  if (!blocker) { pendingBlockerViews.push({ partition, view }); return; }
  try {
    blocker.enableBlockingInSession(view.webContents.session);
    blockedPartitions.add(partition);
  } catch {}
}

function syncBlockerForInstance(inst) {
  if (!blocker || !inst) return;
  const partition = 'persist:' + inst.instanceId;
  const ses = session.fromPartition(partition);
  const disabled = isAdblockDisabledForInstance(inst.instanceId);
  try {
    if (disabled && blockedPartitions.has(partition)) {
      blocker.disableBlockingInSession(ses);
      blockedPartitions.delete(partition);
    } else if (!disabled && !blockedPartitions.has(partition)) {
      blocker.enableBlockingInSession(ses);
      blockedPartitions.add(partition);
    }
  } catch {}
}

function applyPrivacyHeaders(partition, ses) {
  if (headerPartitions.has(partition)) return;
  headerPartitions.add(partition);
  const instanceId = partition.startsWith('persist:') ? partition.slice('persist:'.length) : partition;
  try {
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      if (killSwitchTripped.has(partition)) {
        return callback({ cancel: true });
      }
      const inst = state && state.instances ? state.instances.find((i) => i.instanceId === instanceId) : null;
      const fp = inst && inst.fingerprint && inst.fingerprint.enabled ? inst.fingerprint : null;
      Object.keys(details.requestHeaders).forEach((k) => {
        if (/^sec-ch-ua/i.test(k) || k.toLowerCase() === 'user-agent') {
          delete details.requestHeaders[k];
        }
      });
      if (fp && fp.browser && fp.browser.headersUa) {
        details.requestHeaders['User-Agent'] = fp.browser.headersUa;
        const chMeta = fpMgr.getClientHintsMeta(fp);
        if (chMeta) {
          details.requestHeaders['Sec-CH-UA'] = chMeta.secChUa;
          details.requestHeaders['Sec-CH-UA-Platform'] = chMeta.secChUaPlatform;
          details.requestHeaders['Sec-CH-UA-Mobile'] = chMeta.secChUaMobile;
        }
      } else {
        details.requestHeaders['User-Agent'] = CHROME_UA;
        details.requestHeaders['Sec-CH-UA'] = '"Not:A-Brand";v="8", "Chromium";v="156"';
        details.requestHeaders['Sec-CH-UA-Platform'] = '"Windows"';
        details.requestHeaders['Sec-CH-UA-Mobile'] = '?0';
      }
      const geo = vpnGeoByInstance[instanceId];
      if (inst && inst.proxy && inst.proxy.enabled && inst.proxy.autoMatchIp !== false) {
        const customLoc = inst.proxy.customLocale && String(inst.proxy.customLocale).trim();
        const acceptLang = customLoc
          ? `${customLoc},${customLoc.split('-')[0]};q=0.9,en-US;q=0.7,en;q=0.6`
          : (geo && geo.acceptLanguage);
        if (acceptLang) {
          Object.keys(details.requestHeaders).forEach((k) => {
            if (k.toLowerCase() === 'accept-language') delete details.requestHeaders[k];
          });
          details.requestHeaders['Accept-Language'] = acceptLang;
        }
      }
      callback({ requestHeaders: details.requestHeaders });
    });
  } catch {}
}

function applyPermissionHandlers(partition, ses) {
  if (permissionPartitions.has(partition)) return;
  permissionPartitions.add(partition);
  const instanceId = partition.startsWith('persist:') ? partition.slice('persist:'.length) : partition;
  const grantedNotifications = new Set();
  try {
    ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
      if (permission === 'geolocation') {
        const inst = state && state.instances ? state.instances.find((i) => i.instanceId === instanceId) : null;
        const geo = vpnGeoByInstance[instanceId];
        if (inst && inst.proxy && inst.proxy.enabled) {
          return callback(!!(inst.proxy.autoMatchIp !== false && geo && geo.lat != null && geo.lon != null));
        }
        return callback(false);
      }
      if (permission === 'notifications') {
        const allow = state && state.settings ? state.settings.notifications !== false : true;
        if (allow && details && details.requestingUrl) {
          try { grantedNotifications.add(new URL(details.requestingUrl).origin); } catch {}
        }
        return callback(allow);
      }
      if (permission === 'media' || permission === 'clipboard-read' || permission === 'fullscreen') {
        return callback(true);
      }
      callback(false);
    });
    ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
      if (permission === 'geolocation') {
        const inst = state && state.instances ? state.instances.find((i) => i.instanceId === instanceId) : null;
        const geo = vpnGeoByInstance[instanceId];
        if (inst && inst.proxy && inst.proxy.enabled) {
          return !!(inst.proxy.autoMatchIp !== false && geo && geo.lat != null && geo.lon != null);
        }
        return false;
      }
      if (permission === 'notifications') {
        if (state && state.settings && state.settings.notifications === false) return false;
        return !!(requestingOrigin && grantedNotifications.has(requestingOrigin));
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
      bookmarks: [],
    })),
    activeId: catalog[0] ? catalog[0].appId + '-1' : null,
    order: catalog.slice(0, 4).map((d) => d.appId + '-1'),
    settings: { language: 'en', notifications: true, autoLockMinutes: 0, autoSleepMinutes: 20, showBookmarksBar: true },
  };
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf-8'));
    if (!raw || !Array.isArray(raw.instances)) return seedState();
    const legacyBookmarks = Array.isArray(raw.bookmarks) ? raw.bookmarks.filter((b) => b && b.id && typeof b.url === 'string') : [];
    const activeIdRaw = raw.activeId;
    const instances = raw.instances.filter((i) => i && i.instanceId && i.url).map((i, idx) => {
      const bm = Array.isArray(i.bookmarks)
        ? i.bookmarks.filter((b) => b && b.id && typeof b.url === 'string')
        : ((legacyBookmarks.length && ((activeIdRaw && i.instanceId === activeIdRaw) || (!activeIdRaw && idx === 0))) ? legacyBookmarks.map((b) => ({ ...b })) : []);
      const base = { ...i, bookmarks: bm };
      if (!Array.isArray(base.tabs) || !base.tabs.length) {
        return { ...base, tabs: [{ id: 'tab-1', url: base.url, title: base.label }], activeTabId: 'tab-1' };
      }
      if (!base.activeTabId || !base.tabs.some((t) => t.id === base.activeTabId)) base.activeTabId = base.tabs[0].id;
      return base;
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
  const id = 'tab-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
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
      nodeIntegrationInSubFrames: true,
      preload: path.join(__dirname, 'renderer', 'wallet-preload.js'),
      additionalArguments: ['--mm-instance-id=' + instance.instanceId],
    },
  });
  const wc = view.webContents;
  const fpUa = instance.fingerprint && instance.fingerprint.enabled && instance.fingerprint.browser && (instance.fingerprint.browser.headersUa || instance.fingerprint.browser.jsUa);
  const initialUa = fpUa || CHROME_UA;
  wc.setUserAgent(initialUa);
  try { wc.session.setUserAgent(initialUa); } catch {}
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
  wc.setWindowOpenHandler(({ url, features }) => {
    if (!isSafeHttpUrl(url)) return { action: 'deny' };
    const isPopup = !!(features && /(width|height|popup|left|top)/i.test(features)) ||
      /accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|\/oauth|\/auth\/|auth\.privy\.io/i.test(url);
    if (isPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          parent: mainWindow || undefined,
          autoHideMenuBar: true,
          webPreferences: {
            partition,
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            nodeIntegrationInSubFrames: true,
            preload: path.join(__dirname, 'renderer', 'wallet-preload.js'),
            additionalArguments: ['--mm-instance-id=' + instance.instanceId],
          },
        },
      };
    }
    openNewTab(instance.instanceId, url);
    return { action: 'deny' };
  });
  wc.on('did-create-window', (childWin) => {
    try {
      const cwc = childWin.webContents;
      popupInstanceMap.set(cwc, instance.instanceId);
      cwc.setUserAgent(initialUa);
      applySpoofToWebContents(instance.instanceId, cwc);
      cwc.on('will-navigate', (event, navUrl) => {
        if (!isSafeHttpUrl(navUrl)) event.preventDefault();
      });
    } catch {}
  });
  wc.on('will-navigate', (event, url) => {
    if (!isSafeHttpUrl(url)) event.preventDefault();
  });
  applyPrivacyHeaders(partition, wc.session);
  applyPermissionHandlers(partition, wc.session);
  attachBlockerToPartition(partition, view);
  applySpoofToWebContents(instance.instanceId, wc);
  const needsVpnConnect = !!(instance.proxy && instance.proxy.enabled && !applyingProxyLocks.has(instance.instanceId) && !vpnProcs.has(instance.instanceId) && vpnRuntimeStatus[instance.instanceId] !== 'connected');
  const vpnPromise = needsVpnConnect ? applyProxyToInstance(instance) : applyingProxyLocks.get(instance.instanceId);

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
      { role: 'cut', enabled: !!(params.isEditable && params.editFlags.canCut) },
      { role: 'copy', enabled: !!(params.selectionText && params.editFlags.canCopy) },
      { role: 'paste', enabled: params.editFlags.canPaste },
      { role: 'selectAll', enabled: !!(params.editFlags && params.editFlags.canSelectAll) },
      { label: 'Copy Link', visible: !!params.linkURL, click: () => clipboard.writeText(params.linkURL) },
      { label: 'Copy URL', click: () => clipboard.writeText(wc.getURL()) },
    ]).popup({ window: mainWindow });
  });
  if (instance.proxy && instance.proxy.enabled && vpnRuntimeStatus[instance.instanceId] !== 'connected' && vpnPromise) {
    Promise.resolve(vpnPromise).finally(() => {
      if (!wc.isDestroyed() && isSafeHttpUrl(tab.url)) wc.loadURL(tab.url);
    });
  } else if (isSafeHttpUrl(tab.url)) {
    wc.loadURL(tab.url);
  }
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
    audio: audioState,
    vpnStatus: vpnRuntimeStatus,
    vpnError: vpnRuntimeError,
    vpnGeo: vpnGeoByInstance,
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
  mainWindow.webContents.on('context-menu', (_e, params) => {
    const canEdit = params.isEditable;
    const hasSel = !!(params.selectionText && params.selectionText.trim());
    if (!canEdit && !hasSel) return;
    Menu.buildFromTemplate([
      ...(canEdit ? [{ role: 'cut', enabled: !!(params.editFlags && params.editFlags.canCut) }] : []),
      { role: 'copy', enabled: !!(params.editFlags && params.editFlags.canCopy) || hasSel },
      ...(canEdit ? [{ role: 'paste', enabled: !!(params.editFlags && params.editFlags.canPaste) }] : []),
      { type: 'separator' },
      { role: 'selectAll', enabled: !!(params.editFlags && params.editFlags.canSelectAll) },
    ]).popup({ window: mainWindow });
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
    audio: audioState,
    vpnStatus: vpnRuntimeStatus,
    vpnError: vpnRuntimeError,
    vpnGeo: vpnGeoByInstance,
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
      bookmarks: [],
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
        } catch {}
        try { view.webContents.close(); } catch {}
        delete views[key];
        delete audioState[key];
        delete tabLastUsed[key];
      }
    }
    const partition = 'persist:' + instanceId;
    try {
      const ses = session.fromPartition(partition);
      await ses.clearStorageData();
      await ses.clearCache();
    } catch {}
    blockedPartitions.delete(partition);
    headerPartitions.delete(partition);
    permissionPartitions.delete(partition);
    proxyAuthByPartition.delete(partition);
    killSwitchTripped.delete(partition);
    delete vpnGeoByInstance[instanceId];
    delete vpnRuntimeStatus[instanceId];
    delete vpnRuntimeError[instanceId];
    stopVpnTunnel(instanceId);
    walletManager.delete(instanceId);
    try { fs.rmSync(path.join(userDataPath, 'wallets', instanceId), { recursive: true, force: true }); } catch {}
    try { getPwMgr().removeProfile(instanceId); } catch {}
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

  ipcMain.handle('open-url-all-profiles', (_e, payload) => {
    const rawUrl = payload && payload.url;
    const newTab = !payload || payload.newTab !== false;
    const target = normalizeAddress(rawUrl);
    if (!target || !isSafeHttpUrl(target)) {
      return { ok: false, error: 'Please enter a valid http/https URL' };
    }
    const baseTs = Date.now();
    state.instances.forEach((inst, idx) => {
      inst.tabs = Array.isArray(inst.tabs) && inst.tabs.length ? inst.tabs : [{ id: 'tab-1', url: inst.url, title: inst.label }];
      if (newTab) {
        const id = 'tab-' + baseTs + '-' + idx;
        const tab = { id, url: target, title: 'New Tab' };
        inst.tabs.push(tab);
        inst.activeTabId = id;
        createViewForTab(inst, tab);
      } else {
        let tab = inst.tabs.find((t) => t.id === inst.activeTabId) || inst.tabs[0];
        tab.url = target;
        inst.activeTabId = tab.id;
        const existingView = views[tabKey(inst.instanceId, tab.id)];
        if (existingView && !existingView.webContents.isDestroyed()) {
          try { existingView.webContents.loadURL(target); } catch {}
        } else {
          createViewForTab(inst, tab);
        }
      }
    });
    saveStateSoon();
    if (state.activeId) switchTo(state.activeId);
    else sendUi();
    return { ok: true, count: state.instances.length, url: target };
  });

  ipcMain.handle('close-url-all-profiles', (_e, payload) => {
    const rawUrl = payload && payload.url;
    const target = normalizeAddress(rawUrl);
    if (!target || !isSafeHttpUrl(target)) {
      return { ok: false, error: 'Please enter a valid http/https URL' };
    }
    let parsedTarget;
    try { parsedTarget = new URL(target); } catch { return { ok: false, error: 'Invalid URL' }; }
    const normHost = (h) => String(h || '').replace(/^www\./i, '').toLowerCase();
    const targetHost = normHost(parsedTarget.hostname);
    const targetPath = parsedTarget.pathname.replace(/\/+$/, '');
    const targetSearch = parsedTarget.search || '';
    const isRootOnly = !targetPath && !targetSearch;
    const targetFull = parsedTarget.origin.toLowerCase() + targetPath + targetSearch;

    const matchesUrl = (candidate) => {
      if (!candidate || !isSafeHttpUrl(candidate)) return false;
      try {
        const u = new URL(candidate);
        if (normHost(u.hostname) !== targetHost) return false;
        if (isRootOnly) return true;
        const cPath = u.pathname.replace(/\/+$/, '');
        const cFull = u.origin.toLowerCase() + cPath + (u.search || '');
        if (cFull === targetFull) return true;
        if (!targetSearch && (u.origin.toLowerCase() + cPath) === (parsedTarget.origin.toLowerCase() + targetPath)) return true;
        return false;
      } catch {
        return false;
      }
    };

    let closedTabs = 0;
    let affectedProfiles = 0;
    const baseTs = Date.now();

    state.instances.forEach((inst, pIdx) => {
      if (!Array.isArray(inst.tabs) || !inst.tabs.length) return;
      const toClose = [];
      const toKeep = [];
      inst.tabs.forEach((tab) => {
        const key = tabKey(inst.instanceId, tab.id);
        const view = views[key];
        let liveUrl = '';
        if (view && !view.webContents.isDestroyed()) {
          try { liveUrl = view.webContents.getURL(); } catch {}
        }
        if (matchesUrl(liveUrl) || matchesUrl(tab.url)) toClose.push(tab);
        else toKeep.push(tab);
      });
      if (!toClose.length) return;

      affectedProfiles += 1;
      closedTabs += toClose.length;
      toClose.forEach((tab) => {
        const key = tabKey(inst.instanceId, tab.id);
        const view = views[key];
        if (view) {
          try {
            if (mainWindow && mainWindow.getBrowserView() === view) mainWindow.setBrowserView(null);
            view.webContents.close();
          } catch {}
          delete views[key];
          delete audioState[key];
          delete tabLastUsed[key];
        }
      });

      if (toKeep.length) {
        inst.tabs = toKeep;
        if (!toKeep.some((t) => t.id === inst.activeTabId)) {
          inst.activeTabId = toKeep[toKeep.length - 1].id;
        }
      } else {
        const appDef = catalog.find((a) => a.appId === inst.appId);
        const fallback = (appDef && appDef.url && !matchesUrl(appDef.url)) ? appDef.url : 'https://www.google.com';
        const id = 'tab-' + baseTs + '-r' + pIdx;
        inst.tabs = [{ id, url: fallback, title: inst.label || 'New Tab' }];
        inst.activeTabId = id;
      }
    });

    saveStateSoon();
    if (state.activeId) switchTo(state.activeId);
    else sendUi();
    return { ok: true, closedTabs, affectedProfiles };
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
    if (payload.fingerprint !== undefined) {
      inst.fingerprint = payload.fingerprint ? fpMgr.sanitizeFingerprint(payload.fingerprint) : null;
      syncBlockerForInstance(inst);
      await applySpoofToInstanceViews(inst.instanceId);
    }
    if (payload.proxy !== undefined) {
      const p = payload.proxy;
      const baseFlags = {
        enabled: !!(p && p.enabled),
        killSwitch: !(p && p.killSwitch === false),
        autoMatchIp: !(p && p.autoMatchIp === false),
        autoReconnect: !!(p && p.autoReconnect),
        customTimezone: p && p.customTimezone ? String(p.customTimezone).trim() : '',
        customLocale: p && p.customLocale ? String(p.customLocale).trim() : '',
      };
      if (p && p.protocol === 'wireguard') {
        const wg = p.wireguard || {};
        if (p.enabled && (!wg.privateKey || !wg.publicKey || !wg.endpoint)) {
          return { ok: false, error: 'WireGuard requires PrivateKey, PublicKey, and Endpoint' };
        }
        inst.proxy = {
          ...baseFlags,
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
      } else if (p && p.protocol === 'v2ray') {
        const v2 = p.v2ray || {};
        if (p.enabled && (!v2.config || !String(v2.config).trim())) {
          return { ok: false, error: 'V2Ray / Xray requires a vless://, vmess://, trojan://, ss:// link or JSON config' };
        }
        inst.proxy = {
          ...baseFlags,
          protocol: 'v2ray',
          v2ray: {
            config: String(v2.config || '').trim(),
            dns: String(v2.dns || '1.1.1.1').trim(),
          },
        };
      } else if (p && p.protocol === 'openvpn') {
        const ov = p.openvpn || {};
        if (p.enabled && (!ov.ovpnConfig || !String(ov.ovpnConfig).trim())) {
          return { ok: false, error: 'OpenVPN requires a .ovpn configuration' };
        }
        inst.proxy = {
          ...baseFlags,
          protocol: 'openvpn',
          openvpn: {
            ovpnConfig: String(ov.ovpnConfig || ''),
            username: String(ov.username || '').trim(),
            password: String(ov.password || ''),
          },
        };
      } else if (p && p.protocol === 'ikev2') {
        const ike = p.ikev2 || {};
        if (p.enabled && (!ike.server || !ike.username || !ike.password)) {
          return { ok: false, error: 'IKEv2 requires Server, Username, and Password' };
        }
        inst.proxy = {
          ...baseFlags,
          protocol: 'ikev2',
          ikev2: {
            server: String(ike.server || '').trim(),
            username: String(ike.username || '').trim(),
            password: String(ike.password || ''),
            splitTunnel: !!ike.splitTunnel,
          },
        };
      } else if (p && p.host && p.port) {
        const port = Number(p.port);
        if (!Number.isInteger(port) || port <= 0 || port > 65535) {
          return { ok: false, error: 'Proxy port must be between 1 and 65535' };
        }
        inst.proxy = {
          ...baseFlags,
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
  ipcMain.on('get-profile-fingerprint-script', (e, instanceId) => {
    const inst = state && state.instances ? state.instances.find((i) => i.instanceId === instanceId) : null;
    const p = inst && inst.proxy;
    const rawGeo = vpnGeoByInstance[instanceId] || null;
    const shouldSpoofGeo = !!(p && p.enabled && p.autoMatchIp !== false && rawGeo);
    const geo = shouldSpoofGeo ? {
      ...rawGeo,
      timezone: (p.customTimezone && String(p.customTimezone).trim()) || rawGeo.timezone,
      locale: (p.customLocale && String(p.customLocale).trim()) || rawGeo.locale || 'en-US',
    } : null;
    e.returnValue = inst ? fpMgr.buildFingerprintInjectionScript(inst.fingerprint, geo) : '';
  });
  ipcMain.handle('generate-fingerprint', (_e, presetId) => fpMgr.generateRandomFingerprint(presetId));
  ipcMain.handle('get-fingerprint-presets', () => ({
    browserPresets: fpMgr.BROWSER_PRESETS,
    webglProfiles: fpMgr.WEBGL_PROFILES,
    screenProfiles: fpMgr.SCREEN_PROFILES,
    defaults: fpMgr.defaultFingerprint(),
  }));
  ipcMain.handle('toggle-profile-vpn', async (_e, instanceId) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst) return { ok: false, error: 'Profile not found' };
    if (!inst.proxy) return { ok: false, needsConfig: true };
    inst.proxy.enabled = !inst.proxy.enabled;
    await applyProxyToInstance(inst);
    saveStateSoon();
    sendUi();
    const activeView = views[tabKey(inst.instanceId, inst.activeTabId)];
    if (activeView && !activeView.webContents.isDestroyed()) {
      try { activeView.webContents.reload(); } catch {}
    }
    return { ok: true, enabled: inst.proxy.enabled, status: vpnRuntimeStatus[instanceId] || 'off' };
  });
  ipcMain.handle('toggle-profile-fingerprint', async (_e, instanceId) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst) return { ok: false, error: 'Profile not found' };
    if (!inst.fingerprint) {
      inst.fingerprint = fpMgr.defaultFingerprint();
      inst.fingerprint.enabled = true;
    } else {
      inst.fingerprint.enabled = !inst.fingerprint.enabled;
    }
    syncBlockerForInstance(inst);
    await applySpoofToInstanceViews(inst.instanceId);
    const activeView = views[tabKey(inst.instanceId, inst.activeTabId)];
    if (activeView && !activeView.webContents.isDestroyed()) {
      try { activeView.webContents.reload(); } catch {}
    }
    saveStateSoon();
    sendUi();
    return { ok: true, enabled: !!inst.fingerprint.enabled };
  });
  ipcMain.handle('set-all-vpn', async (_e, enabled) => {
    const target = !!enabled;
    let count = 0;
    for (const inst of state.instances) {
      if (!inst.proxy) continue;
      inst.proxy.enabled = target;
      await applyProxyToInstance(inst);
      count++;
    }
    saveStateSoon();
    sendUi();
    return { ok: true, count, enabled: target };
  });
  ipcMain.handle('set-all-fingerprint', async (_e, enabled) => {
    const target = !!enabled;
    let count = 0;
    for (const inst of state.instances) {
      if (!inst.fingerprint) {
        if (!target) continue;
        inst.fingerprint = fpMgr.defaultFingerprint();
      }
      inst.fingerprint.enabled = target;
      syncBlockerForInstance(inst);
      await applySpoofToInstanceViews(inst.instanceId);
      const activeView = views[tabKey(inst.instanceId, inst.activeTabId)];
      if (activeView && !activeView.webContents.isDestroyed()) {
        try { activeView.webContents.reload(); } catch {}
      }
      count++;
    }
    saveStateSoon();
    sendUi();
    return { ok: true, count, enabled: target };
  });
  ipcMain.handle('set-all-muted', async (e, muted) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const target = !!muted;
    let count = 0;
    for (const inst of state.instances) {
      for (const tab of inst.tabs || []) {
        tab.muted = target;
        const v = views[tabKey(inst.instanceId, tab.id)];
        if (v && !v.webContents.isDestroyed()) {
          try { v.webContents.setAudioMuted(target); } catch {}
        }
        count++;
      }
    }
    saveStateSoon();
    sendUi();
    return { ok: true, count, muted: target };
  });
  ipcMain.handle('test-profile-proxy', async (_e, instanceId) => {
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst) return { ok: false, error: 'Profile not found' };
    await applyProxyToInstance(inst);
    if (inst.proxy && inst.proxy.enabled && vpnRuntimeStatus[instanceId] !== 'connected') {
      return { ok: false, error: vpnRuntimeError[instanceId] || 'VPN failed to connect' };
    }
    const geo = await syncGeoSpoofForInstance(inst);
    if (geo) {
      return {
        ok: true,
        ip: geo.ip,
        country: geo.countryCode || geo.country || '',
        city: geo.city || '',
        org: geo.isp || '',
        timezone: geo.timezone || '',
        locale: geo.locale || '',
        latencyMs: geo.latencyMs || 0,
        proxyEnabled: !!(inst.proxy && inst.proxy.enabled),
      };
    }
    return { ok: false, error: vpnRuntimeError[instanceId] || 'Connection failed' };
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
    try { getPwMgr().lock(); } catch {}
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
  ipcMain.on('open-external', (e, url) => {
    if (mainWindow && !mainWindow.isDestroyed() && e.sender === mainWindow.webContents && isSafeHttpUrl(url)) {
      shell.openExternal(url);
    }
  });

  // ---- Bookmarks (isolated per profile) ----
  const getActiveProfileBookmarks = (instanceId) => {
    const targetId = instanceId || state.activeId;
    const inst = state.instances.find((i) => i.instanceId === targetId);
    if (!inst) return null;
    if (!Array.isArray(inst.bookmarks)) inst.bookmarks = [];
    return inst;
  };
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
    const inst = getActiveProfileBookmarks();
    if (!inst) return;
    const idx = inst.bookmarks.findIndex((b) => b.url === url);
    if (idx >= 0) inst.bookmarks.splice(idx, 1);
    else inst.bookmarks.push({ id: 'bm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5), title: cleanTitle(title, url), url });
    saveStateSoon();
    sendUi();
  });
  ipcMain.on('rename-bookmark', (_e, { id, title }) => {
    const inst = getActiveProfileBookmarks();
    if (!inst) return;
    const b = inst.bookmarks.find((x) => x.id === id);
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
    const inst = getActiveProfileBookmarks();
    if (!inst) return;
    const b = inst.bookmarks.find((x) => x.id === id);
    if (!b) return;
    Menu.buildFromTemplate([
      { label: 'Open in new tab', click: () => { if (state.activeId) openNewTab(state.activeId, b.url); } },
      { label: 'Rename', click: () => { if (mainWindow) mainWindow.webContents.send('ask-rename', { type: 'bookmark', id: b.id, value: b.title }); } },
      { type: 'separator' },
      { label: 'Delete bookmark', click: () => { inst.bookmarks = inst.bookmarks.filter((x) => x.id !== b.id); saveStateSoon(); sendUi(); } },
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
  const isMainWindowSender = (e) => !!(mainWindow && !mainWindow.isDestroyed() && e && e.sender === mainWindow.webContents);
  const findInstanceIdByWebContents = (wc) => {
    if (!wc) return null;
    for (const [k, v] of Object.entries(views)) {
      if (v && !v.webContents.isDestroyed() && v.webContents === wc) {
        return k.split('::')[0];
      }
    }
    return popupInstanceMap.get(wc) || null;
  };

  ipcMain.handle('wallet-get-activity', (e, instanceId) => isMainWindowSender(e) ? getOrCreateWallet(instanceId).getActivity() : []);
  ipcMain.handle('wallet-clear-activity', (e, instanceId) => { if (!isMainWindowSender(e)) return false; getOrCreateWallet(instanceId).clearActivity(); return true; });

  ipcMain.handle('wallet-request', async (e, req) => {
    if (!req || !req.method) return { error: { code: -32602, message: 'Invalid request' } };
    if (!e.senderFrame || e.senderFrame !== e.sender.mainFrame) {
      return { error: { code: 4100, message: 'Wallet requests from subframes are not allowed' } };
    }
    const ownerInstanceId = findInstanceIdByWebContents(e.sender);
    if (!ownerInstanceId) return { error: { code: 4100, message: 'Unknown profile context' } };
    let safeOrigin = '';
    try {
      const u = new URL(e.senderFrame.url || e.sender.getURL() || '');
      if (u.protocol === 'https:' || u.protocol === 'http:') safeOrigin = u.origin;
    } catch {}
    if (!safeOrigin) return { error: { code: 4100, message: 'Untrusted origin' } };
    try { return { result: await getOrCreateWallet(ownerInstanceId).handleRequest({ method: req.method, params: req.params, origin: safeOrigin }) }; }
    catch (err) { return { error: { code: err.code || -32603, message: err.message || 'Wallet error' } }; }
  });
  ipcMain.on('wallet-confirm-response', (e, { id, approved }) => { if (isMainWindowSender(e)) resolveConfirm(id, approved); });
  ipcMain.handle('wallet-get-state', (e, instanceId) => isMainWindowSender(e) ? getOrCreateWallet(instanceId).getPublicState() : null);
  ipcMain.handle('wallet-import-key', (e, { instanceId, pk }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    try { return { ok: true, address: getOrCreateWallet(instanceId).importPrivateKey(pk) }; }
    catch { return { ok: false, error: 'Invalid private key' }; }
  });
  ipcMain.handle('wallet-remove', (e, instanceId) => { if (!isMainWindowSender(e)) return { ok: false }; getOrCreateWallet(instanceId).removeWallet(); return { ok: true }; });
  ipcMain.handle('wallet-set-chain', (e, { instanceId, chainId }) => { if (!isMainWindowSender(e)) return null; getOrCreateWallet(instanceId).setChain(chainId); return getOrCreateWallet(instanceId).getPublicState(); });
  ipcMain.handle('wallet-set-autosign', (e, { instanceId, chainId, value }) => { if (!isMainWindowSender(e)) return null; getOrCreateWallet(instanceId).setAutoSign(chainId, value); return getOrCreateWallet(instanceId).getPublicState(); });
  ipcMain.handle('wallet-set-gascap', (e, { instanceId, gwei }) => { if (!isMainWindowSender(e)) return null; getOrCreateWallet(instanceId).setGasCap(gwei); return getOrCreateWallet(instanceId).getPublicState(); });
  ipcMain.handle('wallet-add-network', (e, { instanceId, network }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const w = getOrCreateWallet(instanceId);
    const r = w.addNetwork(network);
    return { ...r, state: w.getPublicState() };
  });
  ipcMain.handle('wallet-update-network', (e, { instanceId, oldChainId, network }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const w = getOrCreateWallet(instanceId);
    const r = w.updateNetwork(oldChainId, network);
    return { ...r, state: w.getPublicState() };
  });
  ipcMain.handle('wallet-remove-network', (e, { instanceId, chainId }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const w = getOrCreateWallet(instanceId);
    const r = w.removeNetwork(chainId);
    return { ...r, state: w.getPublicState() };
  });
  ipcMain.handle('wallet-set-network-gas', (e, { instanceId, chainId, gas }) => {
    if (!isMainWindowSender(e)) return null;
    const w = getOrCreateWallet(instanceId);
    w.setNetworkGas(chainId, gas);
    return w.getPublicState();
  });
  ipcMain.handle('wallet-is-testnet', (e, { instanceId, chainId }) => isMainWindowSender(e) ? getOrCreateWallet(instanceId).isTestnet(chainId) : false);

  // ---- Per-profile encrypted password manager ----
  let pwMgr = null;
  function getPwMgr() {
    if (!pwMgr) pwMgr = createPasswordManager(userDataPath);
    return pwMgr;
  }
  const pendingPwSaves = {};
  ipcMain.handle('pw-get-for-origin', (e) => {
    if (!e.senderFrame || e.senderFrame !== e.sender.mainFrame) return [];
    const ownerInstanceId = findInstanceIdByWebContents(e.sender);
    if (!ownerInstanceId) return [];
    let safeOrigin = '';
    try {
      const u = new URL(e.senderFrame.url || e.sender.getURL() || '');
      if (u.protocol === 'https:' || u.protocol === 'http:') safeOrigin = u.origin;
    } catch {}
    if (!safeOrigin) return [];
    return getPwMgr().getForOrigin(ownerInstanceId, safeOrigin);
  });
  ipcMain.on('pw-capture', (e, payload) => {
    if (!e.senderFrame || e.senderFrame !== e.sender.mainFrame) return;
    const ownerInstanceId = findInstanceIdByWebContents(e.sender);
    if (!ownerInstanceId || !payload) return;
    let safeOrigin = '';
    try {
      const u = new URL(e.senderFrame.url || e.sender.getURL() || '');
      if (u.protocol === 'https:' || u.protocol === 'http:') safeOrigin = u.origin;
    } catch {}
    const password = String(payload.password || '');
    const username = String(payload.username || '').trim().slice(0, 200);
    if (!safeOrigin || !password) return;
    const mgr = getPwMgr();
    if (mgr.isLocked()) return;
    if (mgr.isNeverOrigin(ownerInstanceId, safeOrigin)) return;
    if (mgr.hasExact(ownerInstanceId, safeOrigin, username, password)) return;
    const inst = state.instances.find((i) => i.instanceId === ownerInstanceId);
    const id = 'pw-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    pendingPwSaves[id] = { instanceId: ownerInstanceId, origin: safeOrigin, username, password };
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pw-save-prompt', {
        id,
        instanceId: ownerInstanceId,
        profileLabel: inst ? inst.label : ownerInstanceId,
        origin: safeOrigin,
        username,
        isUpdate: mgr.hasUsername(ownerInstanceId, safeOrigin, username),
      });
    }
  });
  ipcMain.on('pw-save-decision', (e, { id, action }) => {
    if (!isMainWindowSender(e)) return;
    const pending = pendingPwSaves[id];
    delete pendingPwSaves[id];
    if (!pending) return;
    const mgr = getPwMgr();
    if (action === 'save') {
      mgr.saveCredential(pending.instanceId, pending.origin, pending.username, pending.password);
    } else if (action === 'never') {
      mgr.addNeverOrigin(pending.instanceId, pending.origin);
    }
  });
  ipcMain.handle('pw-list', (e, instanceId) => {
    if (!isMainWindowSender(e)) return { status: { hasPassword: false, locked: true, autoFill: false }, list: [] };
    const mgr = getPwMgr();
    return { status: mgr.getStatus(), list: mgr.listAll(instanceId) };
  });
  ipcMain.handle('pw-unlock', (e, { instanceId, password }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const mgr = getPwMgr();
    const r = mgr.unlock(password);
    return { ...r, list: r.ok ? mgr.listAll(instanceId) : [] };
  });
  ipcMain.handle('pw-lock', (e) => {
    if (!isMainWindowSender(e)) return null;
    return getPwMgr().lock();
  });
  ipcMain.handle('pw-set-password', (e, { instanceId, currentPassword, newPassword }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const mgr = getPwMgr();
    const r = mgr.setVaultPassword(currentPassword, newPassword);
    return { ...r, list: r.ok ? mgr.listAll(instanceId) : [] };
  });
  ipcMain.handle('pw-remove-password', (e, { instanceId, currentPassword }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const mgr = getPwMgr();
    const r = mgr.removeVaultPassword(currentPassword);
    return { ...r, list: r.ok ? mgr.listAll(instanceId) : [] };
  });
  ipcMain.handle('pw-set-autofill', (e, enabled) => {
    if (!isMainWindowSender(e)) return null;
    return getPwMgr().setAutoFill(enabled);
  });
  ipcMain.handle('pw-upsert', (e, { instanceId, origin, username, password }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    let safeOrigin = '';
    try {
      const u = new URL(String(origin || '').trim());
      if (u.protocol === 'https:' || u.protocol === 'http:') safeOrigin = u.origin;
    } catch {}
    if (!safeOrigin) return { ok: false, error: 'Enter a valid URL starting with https:// or http://' };
    const mgr = getPwMgr();
    const r = mgr.saveCredential(instanceId, safeOrigin, username, password);
    return { ...r, status: mgr.getStatus(), list: mgr.listAll(instanceId) };
  });
  ipcMain.handle('pw-delete', (e, { instanceId, origin, username }) => {
    if (!isMainWindowSender(e)) return { status: { hasPassword: false, locked: true, autoFill: false }, list: [] };
    const mgr = getPwMgr();
    mgr.deleteCredential(instanceId, origin, username);
    return { status: mgr.getStatus(), list: mgr.listAll(instanceId) };
  });

  // ---- Per-profile Site Cookies Manager ----
  const listCookiesByDomain = async (instanceId) => {
    const ses = session.fromPartition('persist:' + instanceId);
    const all = await ses.cookies.get({});
    const counts = new Map();
    for (const c of all) {
      const dom = String(c.domain || '').replace(/^\./, '').toLowerCase() || 'unknown';
      counts.set(dom, (counts.get(dom) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));
  };
  ipcMain.handle('cookies-list', async (e, instanceId) => {
    if (!isMainWindowSender(e) || !instanceId) return [];
    try { return await listCookiesByDomain(instanceId); } catch { return []; }
  });
  ipcMain.handle('cookies-delete-domain', async (e, { instanceId, domain }) => {
    if (!isMainWindowSender(e) || !instanceId || !domain) return [];
    try {
      const target = String(domain).replace(/^\./, '').toLowerCase();
      const ses = session.fromPartition('persist:' + instanceId);
      const all = await ses.cookies.get({});
      for (const c of all) {
        const d = String(c.domain || '').replace(/^\./, '').toLowerCase();
        if (d === target || d.endsWith('.' + target)) {
          const url = (c.secure ? 'https://' : 'http://') + d + (c.path || '/');
          await ses.cookies.remove(url, c.name).catch(() => {});
        }
      }
      return await listCookiesByDomain(instanceId);
    } catch { return []; }
  });
  ipcMain.handle('cookies-clear-all', async (e, instanceId) => {
    if (!isMainWindowSender(e) || !instanceId) return [];
    try {
      const ses = session.fromPartition('persist:' + instanceId);
      await ses.clearStorageData({ storages: ['cookies'] });
      return [];
    } catch { return []; }
  });

  ipcMain.handle('get-eth-gas', async (e) => {
    if (!isMainWindowSender(e)) return { ok: false };
    const rpcs = [
      'https://ethereum-rpc.publicnode.com',
      'https://eth.llamarpc.com',
      'https://cloudflare-eth.com',
      'https://rpc.ankr.com/eth',
    ];
    for (const url of rpcs) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }),
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) continue;
        const j = await res.json();
        if (j && j.result) {
          const wei = BigInt(j.result);
          const gwei = Number(wei) / 1e9;
          if (Number.isFinite(gwei) && gwei >= 0) {
            return { ok: true, gwei };
          }
        }
      } catch {}
    }
    return { ok: false };
  });

  // ---- Hidden Full Encrypted Backup & Restore (.mmbackup) ----
  const SKIP_PART_DIRS = new Set(['cache', 'code cache', 'gpucache', 'dawngraphitecache', 'dawnwebgpucache', 'grshadercache', 'shadercache', 'cachestorage']);
  const collectPartitionFiles = (baseDir, relBase = '') => {
    const out = [];
    let items = [];
    try { items = fs.readdirSync(baseDir, { withFileTypes: true }); } catch { return out; }
    for (const it of items) {
      const nameLower = it.name.toLowerCase();
      if (it.isDirectory()) {
        if (SKIP_PART_DIRS.has(nameLower)) continue;
        const subRel = relBase ? (relBase + '/' + it.name) : it.name;
        out.push(...collectPartitionFiles(path.join(baseDir, it.name), subRel));
      } else if (it.isFile()) {
        if (nameLower === 'lock' || nameLower.startsWith('singleton') || nameLower.endsWith('.tmp')) continue;
        try {
          const buf = fs.readFileSync(path.join(baseDir, it.name));
          const relPath = relBase ? (relBase + '/' + it.name) : it.name;
          out.push({ relPath, data: buf.toString('base64') });
        } catch {}
      }
    }
    return out;
  };

  ipcMain.handle('backup-export', async (e, password) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const pw = String(password || '');
    if (pw.length < 4) return { ok: false, error: 'Backup password must be at least 4 characters' };
    const mgr = getPwMgr();
    if (mgr.isLocked()) {
      return { ok: false, error: 'Please unlock your Password Vault (key icon) first so saved site passwords can be included.' };
    }
    const dlg = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Encrypted Full Backup',
      defaultPath: 'multi-messenger-backup-' + new Date().toISOString().slice(0, 10) + '.mmbackup',
      filters: [{ name: 'Multi Messenger Backup', extensions: ['mmbackup'] }],
    });
    if (dlg.canceled || !dlg.filePath) return { ok: false, canceled: true };

    try {
      saveStateNow();
      const instances = state.instances || [];
      for (const inst of instances) {
        try { await session.fromPartition('persist:' + inst.instanceId).flushStorageData(); } catch {}
      }

      const wallets = {};
      const passwords = {};
      const partitions = {};

      for (const inst of instances) {
        const id = inst.instanceId;
        // Wallet
        const wDir = path.join(userDataPath, 'wallets', id);
        const wObj = {};
        try { wObj.settings = JSON.parse(fs.readFileSync(path.join(wDir, 'wallet-settings.json'), 'utf-8')); } catch {}
        try { wObj.activity = JSON.parse(fs.readFileSync(path.join(wDir, 'wallet-activity.json'), 'utf-8')); } catch {}
        try {
          const kp = path.join(wDir, 'wallet-key.enc');
          if (fs.existsSync(kp) && safeStorage.isEncryptionAvailable()) {
            wObj.privateKey = safeStorage.decryptString(fs.readFileSync(kp));
          }
        } catch {}
        if (Object.keys(wObj).length) wallets[id] = wObj;

        // Passwords (portable plaintext inside encrypted backup)
        const entries = mgr.listAll(id);
        if (entries.length) passwords[id] = { entries };

        // Chromium Partition (cookies, localStorage, indexedDB, prefs)
        const pDir = path.join(userDataPath, 'Partitions', id);
        if (fs.existsSync(pDir)) {
          partitions[id] = collectPartitionFiles(pDir);
        }
      }

      let lockObj = null;
      try { lockObj = JSON.parse(fs.readFileSync(lockPath, 'utf-8')); } catch {}

      const payload = {
        version: 1,
        createdAt: Date.now(),
        appVersion: app.getVersion(),
        state,
        lock: lockObj,
        wallets,
        passwords,
        partitions,
      };
      const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf-8'));
      const salt = crypto.randomBytes(16);
      const iv = crypto.randomBytes(12);
      const key = crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(gz), cipher.final()]);
      const tag = cipher.getAuthTag();
      try { key.fill(0); } catch {}

      const envelope = {
        magic: 'MMBAK1',
        salt: salt.toString('hex'),
        iv: iv.toString('hex'),
        tag: tag.toString('hex'),
        data: enc.toString('base64'),
      };
      fs.writeFileSync(dlg.filePath, JSON.stringify(envelope), 'utf-8');
      return { ok: true, filePath: dlg.filePath, profileCount: instances.length };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'Backup export failed' };
    }
  });

  ipcMain.handle('backup-import-pick', async (e) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const dlg = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Encrypted Backup',
      filters: [{ name: 'Multi Messenger Backup', extensions: ['mmbackup'] }],
      properties: ['openFile'],
    });
    if (dlg.canceled || !dlg.filePaths || !dlg.filePaths[0]) return { ok: false, canceled: true };
    try {
      const raw = JSON.parse(fs.readFileSync(dlg.filePaths[0], 'utf-8'));
      if (!raw || raw.magic !== 'MMBAK1' || !raw.salt || !raw.iv || !raw.tag || !raw.data) {
        return { ok: false, error: 'Invalid backup file format' };
      }
      return { ok: true, filePath: dlg.filePaths[0] };
    } catch {
      return { ok: false, error: 'Could not read backup file' };
    }
  });

  ipcMain.handle('backup-import-apply', async (e, { filePath, password }) => {
    if (!isMainWindowSender(e)) return { ok: false, error: 'Unauthorized' };
    const pw = String(password || '');
    if (!pw || !filePath) return { ok: false, error: 'Password and backup file are required' };
    let payload;
    try {
      const env = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (!env || env.magic !== 'MMBAK1') return { ok: false, error: 'Invalid backup file' };
      const key = crypto.scryptSync(pw, Buffer.from(env.salt, 'hex'), 32, { N: 16384, r: 8, p: 1 });
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'hex'));
      decipher.setAuthTag(Buffer.from(env.tag, 'hex'));
      const gz = Buffer.concat([decipher.update(Buffer.from(env.data, 'base64')), decipher.final()]);
      try { key.fill(0); } catch {}
      payload = JSON.parse(zlib.gunzipSync(gz).toString('utf-8'));
      if (!payload || !payload.state || !Array.isArray(payload.state.instances)) {
        return { ok: false, error: 'Corrupted backup payload' };
      }
    } catch {
      return { ok: false, error: 'Incorrect backup password or corrupted file' };
    }

    try {
      stopAllVpnTunnels();
      hideActiveView();
      for (const k of Object.keys(views)) {
        try { if (!views[k].webContents.isDestroyed()) views[k].webContents.destroy(); } catch {}
        delete views[k];
      }
      walletManager.clear();

      // Restore state.json & lock.json
      fs.writeFileSync(statePath, JSON.stringify(payload.state, null, 2), 'utf-8');
      if (payload.lock) {
        fs.writeFileSync(lockPath, JSON.stringify(payload.lock, null, 2), 'utf-8');
      }

      // Restore Wallets
      const wallets = payload.wallets || {};
      for (const [id, wObj] of Object.entries(wallets)) {
        const wDir = path.join(userDataPath, 'wallets', id);
        fs.mkdirSync(wDir, { recursive: true });
        if (wObj.settings) fs.writeFileSync(path.join(wDir, 'wallet-settings.json'), JSON.stringify(wObj.settings, null, 2));
        if (wObj.activity) fs.writeFileSync(path.join(wDir, 'wallet-activity.json'), JSON.stringify(wObj.activity));
        if (wObj.privateKey && safeStorage.isEncryptionAvailable()) {
          fs.writeFileSync(path.join(wDir, 'wallet-key.enc'), safeStorage.encryptString(wObj.privateKey));
        }
      }

      // Restore Passwords
      const pwDir = path.join(userDataPath, 'passwords');
      fs.mkdirSync(pwDir, { recursive: true });
      const metaPath = path.join(pwDir, 'vault-meta.json');
      fs.writeFileSync(metaPath, JSON.stringify({ hasPassword: false, salt: '', verifier: '', autoFill: true }, null, 2));
      const passwords = payload.passwords || {};
      for (const [id, pObj] of Object.entries(passwords)) {
        if (pObj && Array.isArray(pObj.entries) && safeStorage.isEncryptionAvailable()) {
          const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '');
          const enc = safeStorage.encryptString(JSON.stringify({ entries: pObj.entries, neverOrigins: [] }));
          fs.writeFileSync(path.join(pwDir, safeId + '.enc'), enc);
        }
      }

      // Restore Partitions (Cookies, LocalStorage, IndexedDB)
      const partitions = payload.partitions || {};
      for (const [id, files] of Object.entries(partitions)) {
        if (!Array.isArray(files)) continue;
        const pRoot = path.join(userDataPath, 'Partitions', id);
        for (const f of files) {
          if (!f || !f.relPath || typeof f.data !== 'string') continue;
          const dest = path.resolve(pRoot, f.relPath);
          if (!dest.startsWith(path.resolve(pRoot))) continue; // prevent path traversal
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          try { fs.writeFileSync(dest, Buffer.from(f.data, 'base64')); } catch {}
        }
      }

      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, 350);
      return { ok: true, profileCount: payload.state.instances.length };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'Restore failed' };
    }
  });
}

app.on('login', (event, webContents, _details, authInfo, callback) => {
  if (!authInfo || !authInfo.isProxy) return;
  try {
    if (webContents) {
      const ses = webContents.session;
      for (const [partition, creds] of proxyAuthByPartition.entries()) {
        if (session.fromPartition(partition) === ses) {
          event.preventDefault();
          callback(creds.username, creds.password);
          return;
        }
      }
    }
    if (state && Array.isArray(state.instances)) {
      const host = String(authInfo.host || '').toLowerCase();
      const port = Number(authInfo.port || 0);
      const match = state.instances.find((i) => i.proxy && i.proxy.enabled && String(i.proxy.host || '').trim().toLowerCase() === host && (!port || Number(i.proxy.port) === port));
      if (match && match.proxy) {
        event.preventDefault();
        callback(String(match.proxy.username || ''), String(match.proxy.password || ''));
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
  startVpnWatchdog();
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

app.on('before-quit', () => { stopAllVpnTunnels(); saveStateNow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
