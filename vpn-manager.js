const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, execFile } = require('child_process');

const COUNTRY_LOCALE_MAP = {
  US: { locale: 'en-US', languages: ['en-US', 'en'], acceptLanguage: 'en-US,en;q=0.9' },
  GB: { locale: 'en-GB', languages: ['en-GB', 'en'], acceptLanguage: 'en-GB,en;q=0.9' },
  CA: { locale: 'en-CA', languages: ['en-CA', 'en-US', 'fr-CA'], acceptLanguage: 'en-CA,en-US;q=0.9,fr-CA;q=0.7' },
  AU: { locale: 'en-AU', languages: ['en-AU', 'en'], acceptLanguage: 'en-AU,en;q=0.9' },
  IE: { locale: 'en-IE', languages: ['en-IE', 'en'], acceptLanguage: 'en-IE,en;q=0.9' },
  DE: { locale: 'de-DE', languages: ['de-DE', 'de', 'en-US', 'en'], acceptLanguage: 'de-DE,de;q=0.9,en-US;q=0.7,en;q=0.6' },
  AT: { locale: 'de-AT', languages: ['de-AT', 'de', 'en-US'], acceptLanguage: 'de-AT,de;q=0.9,en-US;q=0.7' },
  CH: { locale: 'de-CH', languages: ['de-CH', 'fr-CH', 'en-US'], acceptLanguage: 'de-CH,de;q=0.9,fr-CH;q=0.7,en-US;q=0.6' },
  NL: { locale: 'nl-NL', languages: ['nl-NL', 'nl', 'en-US', 'en'], acceptLanguage: 'nl-NL,nl;q=0.9,en-US;q=0.7,en;q=0.6' },
  BE: { locale: 'nl-BE', languages: ['nl-BE', 'fr-BE', 'en-US'], acceptLanguage: 'nl-BE,nl;q=0.9,fr-BE;q=0.8,en-US;q=0.6' },
  FR: { locale: 'fr-FR', languages: ['fr-FR', 'fr', 'en-US', 'en'], acceptLanguage: 'fr-FR,fr;q=0.9,en-US;q=0.7,en;q=0.6' },
  ES: { locale: 'es-ES', languages: ['es-ES', 'es', 'en-US'], acceptLanguage: 'es-ES,es;q=0.9,en-US;q=0.7' },
  IT: { locale: 'it-IT', languages: ['it-IT', 'it', 'en-US'], acceptLanguage: 'it-IT,it;q=0.9,en-US;q=0.7' },
  PT: { locale: 'pt-PT', languages: ['pt-PT', 'pt', 'en-US'], acceptLanguage: 'pt-PT,pt;q=0.9,en-US;q=0.7' },
  BR: { locale: 'pt-BR', languages: ['pt-BR', 'pt', 'en-US'], acceptLanguage: 'pt-BR,pt;q=0.9,en-US;q=0.7' },
  SE: { locale: 'sv-SE', languages: ['sv-SE', 'sv', 'en-US'], acceptLanguage: 'sv-SE,sv;q=0.9,en-US;q=0.7' },
  NO: { locale: 'nb-NO', languages: ['nb-NO', 'no', 'en-US'], acceptLanguage: 'nb-NO,no;q=0.9,en-US;q=0.7' },
  FI: { locale: 'fi-FI', languages: ['fi-FI', 'fi', 'en-US'], acceptLanguage: 'fi-FI,fi;q=0.9,en-US;q=0.7' },
  DK: { locale: 'da-DK', languages: ['da-DK', 'da', 'en-US'], acceptLanguage: 'da-DK,da;q=0.9,en-US;q=0.7' },
  PL: { locale: 'pl-PL', languages: ['pl-PL', 'pl', 'en-US'], acceptLanguage: 'pl-PL,pl;q=0.9,en-US;q=0.7' },
  CZ: { locale: 'cs-CZ', languages: ['cs-CZ', 'cs', 'en-US'], acceptLanguage: 'cs-CZ,cs;q=0.9,en-US;q=0.7' },
  RO: { locale: 'ro-RO', languages: ['ro-RO', 'ro', 'en-US'], acceptLanguage: 'ro-RO,ro;q=0.9,en-US;q=0.7' },
  TR: { locale: 'tr-TR', languages: ['tr-TR', 'tr', 'en-US'], acceptLanguage: 'tr-TR,tr;q=0.9,en-US;q=0.7' },
  AE: { locale: 'ar-AE', languages: ['ar-AE', 'ar', 'en-US'], acceptLanguage: 'ar-AE,ar;q=0.9,en-US;q=0.7' },
  RU: { locale: 'ru-RU', languages: ['ru-RU', 'ru', 'en-US'], acceptLanguage: 'ru-RU,ru;q=0.9,en-US;q=0.7' },
  UA: { locale: 'uk-UA', languages: ['uk-UA', 'uk', 'en-US'], acceptLanguage: 'uk-UA,uk;q=0.9,en-US;q=0.7' },
  JP: { locale: 'ja-JP', languages: ['ja-JP', 'ja', 'en-US'], acceptLanguage: 'ja-JP,ja;q=0.9,en-US;q=0.7' },
  KR: { locale: 'ko-KR', languages: ['ko-KR', 'ko', 'en-US'], acceptLanguage: 'ko-KR,ko;q=0.9,en-US;q=0.7' },
  SG: { locale: 'en-SG', languages: ['en-SG', 'en-US', 'zh-SG'], acceptLanguage: 'en-SG,en-US;q=0.9,zh-SG;q=0.6' },
  HK: { locale: 'zh-HK', languages: ['zh-HK', 'en-HK', 'en-US'], acceptLanguage: 'zh-HK,zh;q=0.9,en-HK;q=0.8' },
  TW: { locale: 'zh-TW', languages: ['zh-TW', 'en-US'], acceptLanguage: 'zh-TW,zh;q=0.9,en-US;q=0.7' },
  IN: { locale: 'en-IN', languages: ['en-IN', 'hi-IN', 'en'], acceptLanguage: 'en-IN,hi-IN;q=0.8,en;q=0.7' },
};

function getLocaleForCountry(countryCode) {
  const cc = String(countryCode || '').trim().toUpperCase();
  return COUNTRY_LOCALE_MAP[cc] || { locale: 'en-US', languages: ['en-US', 'en'], acceptLanguage: 'en-US,en;q=0.9' };
}

function getBinPath(filename) {
  const resPath = path.join(process.resourcesPath || '', 'bin', filename);
  if (fs.existsSync(resPath)) return resPath;
  const devPath = path.join(__dirname, 'bin', filename);
  if (fs.existsSync(devPath)) return devPath;
  return null;
}

function getOpenVpnPath() {
  const bundled = getBinPath('openvpn.exe');
  if (bundled) return bundled;
  const candidates = [
    'C:\\Program Files\\OpenVPN\\bin\\openvpn.exe',
    'C:\\Program Files (x86)\\OpenVPN\\bin\\openvpn.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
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

function probeTcpPort(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => done(true));
    sock.on('timeout', () => done(false));
    sock.on('error', () => done(false));
  });
}

async function waitForPort(port, maxMs = 4000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if (await probeTcpPort(port, 400)) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

function buildWireproxyIni(wg, localPort) {
  // Filter to IPv4 addresses/routes so wireproxy gVisor never stalls on unrouted IPv6
  const rawAddrs = String(wg.address || '10.0.0.2/32').split(',').map((s) => s.trim()).filter(Boolean);
  const v4Addrs = rawAddrs.filter((a) => !a.includes(':'));
  const addrLine = v4Addrs.length ? v4Addrs.join(', ') : '10.0.0.2/32';

  const rawAllowed = String(wg.allowedIps || '0.0.0.0/0').split(',').map((s) => s.trim()).filter(Boolean);
  const v4Allowed = rawAllowed.filter((a) => !a.includes(':'));
  const allowedLine = v4Allowed.length ? v4Allowed.join(', ') : '0.0.0.0/0';

  // Windscribe internal DNS (10.255.255.3) often times out in user-space wireproxy; use 1.1.1.1
  const rawDns = String(wg.dns || '').split(',').map((s) => s.trim()).filter((d) => d && !d.includes(':') && !/^10\./.test(d));
  const dnsLine = rawDns.length ? rawDns[0] : '1.1.1.1';

  const mtuVal = wg.mtu && Number(wg.mtu) > 0 ? Number(wg.mtu) : 1360;

  const lines = [
    '[Interface]',
    'PrivateKey = ' + String(wg.privateKey || '').trim(),
    'Address = ' + addrLine,
    'DNS = ' + dnsLine,
    'MTU = ' + mtuVal,
    '',
    '[Peer]',
    'PublicKey = ' + String(wg.publicKey || '').trim(),
  ];
  if (wg.presharedKey && String(wg.presharedKey).trim()) {
    lines.push('PresharedKey = ' + String(wg.presharedKey).trim());
  }
  lines.push(
    'Endpoint = ' + String(wg.endpoint || '').trim(),
    'AllowedIPs = ' + allowedLine,
    'PersistentKeepalive = 25',
    '',
    '[Socks5]',
    'BindAddress = 127.0.0.1:' + localPort,
    ''
  );
  return lines.join('\n');
}

function decodeBase64Flexible(str) {
  let s = String(str || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64').toString('utf-8');
}

function buildStreamSettingsFromParams(params, defaultSni) {
  const netType = (params.get('type') || 'tcp').toLowerCase();
  const security = (params.get('security') || 'none').toLowerCase();
  const sni = params.get('sni') || params.get('peer') || defaultSni || '';
  const fp = params.get('fp') || 'chrome';
  const alpnRaw = params.get('alpn') || '';
  const stream = { network: netType, security };

  if (security === 'tls') {
    stream.tlsSettings = {
      serverName: sni,
      fingerprint: fp,
      allowInsecure: params.get('allowInsecure') === '1' || params.get('insecure') === '1',
    };
    if (alpnRaw) stream.tlsSettings.alpn = alpnRaw.split(',').map((x) => x.trim()).filter(Boolean);
  } else if (security === 'reality') {
    stream.realitySettings = {
      serverName: sni,
      fingerprint: fp,
      publicKey: params.get('pbk') || '',
      shortId: params.get('sid') || '',
      spiderX: params.get('spx') || '/',
    };
  }

  if (netType === 'tcp' && (params.get('headerType') || '').toLowerCase() === 'http') {
    const hostHdr = params.get('host') || '';
    const pathHdr = params.get('path') || '/';
    stream.tcpSettings = {
      header: {
        type: 'http',
        request: {
          version: '1.1',
          method: 'GET',
          path: [pathHdr],
          headers: hostHdr ? { Host: hostHdr.split(',').map((s) => s.trim()).filter(Boolean) } : {},
        },
      },
    };
  } else if (netType === 'ws') {
    stream.wsSettings = {
      path: params.get('path') || '/',
      headers: params.get('host') ? { Host: params.get('host') } : {},
    };
  } else if (netType === 'grpc') {
    stream.grpcSettings = {
      serviceName: params.get('serviceName') || '',
      multiMode: params.get('mode') === 'multi',
    };
  } else if (netType === 'httpupgrade') {
    stream.httpupgradeSettings = {
      path: params.get('path') || '/',
      host: params.get('host') || '',
    };
  } else if (netType === 'xhttp' || netType === 'splithttp') {
    stream.network = 'xhttp';
    stream.xhttpSettings = {
      path: params.get('path') || '/',
      host: params.get('host') || '',
      mode: params.get('mode') || 'auto',
    };
  }
  return stream;
}

/**
 * Parse a vless://, vmess://, trojan://, ss:// URI or raw Xray JSON config
 * into a complete Xray config object bound to 127.0.0.1:<localPort>.
 */
function buildXrayConfig(v2rayInput, localPort, customDns) {
  const raw = String(v2rayInput || '').trim();
  if (!raw) throw new Error('Empty V2Ray / Xray config');

  const dnsServer = String(customDns || '1.1.1.1').trim() || '1.1.1.1';
  const baseInbound = {
    tag: 'socks-in',
    listen: '127.0.0.1',
    port: localPort,
    protocol: 'socks',
    settings: { auth: 'noauth', udp: true },
    sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'] },
  };

  if (raw.startsWith('{')) {
    const parsed = JSON.parse(raw);
    const outbounds = Array.isArray(parsed.outbounds) ? parsed.outbounds : [];
    if (!outbounds.length) throw new Error('Xray JSON must contain outbounds');
    return {
      log: { loglevel: 'warning' },
      dns: parsed.dns || { servers: [dnsServer, '8.8.8.8'] },
      inbounds: [baseInbound],
      outbounds,
      routing: parsed.routing || { domainStrategy: 'AsIs' },
    };
  }

  let outbound = null;
  if (raw.startsWith('vless://')) {
    const u = new URL(raw);
    const params = u.searchParams;
    const flow = params.get('flow') || '';
    outbound = {
      tag: 'proxy',
      protocol: 'vless',
      settings: {
        vnext: [{
          address: u.hostname,
          port: Number(u.port) || 443,
          users: [{
            id: decodeURIComponent(u.username),
            encryption: params.get('encryption') || 'none',
            ...(flow ? { flow } : {}),
          }],
        }],
      },
      streamSettings: buildStreamSettingsFromParams(params, u.hostname),
    };
  } else if (raw.startsWith('trojan://')) {
    const u = new URL(raw);
    const params = u.searchParams;
    if (!params.get('security')) params.set('security', 'tls');
    outbound = {
      tag: 'proxy',
      protocol: 'trojan',
      settings: {
        servers: [{
          address: u.hostname,
          port: Number(u.port) || 443,
          password: decodeURIComponent(u.username),
        }],
      },
      streamSettings: buildStreamSettingsFromParams(params, u.hostname),
    };
  } else if (raw.startsWith('vmess://')) {
    const jsonStr = decodeBase64Flexible(raw.slice('vmess://'.length));
    const v = JSON.parse(jsonStr);
    const params = new URLSearchParams();
    params.set('type', v.net || 'tcp');
    params.set('security', v.tls === 'tls' ? 'tls' : 'none');
    if (v.sni || v.host) params.set('sni', v.sni || v.host);
    if (v.host) params.set('host', v.host);
    if (v.path) params.set('path', v.path);
    if (v.fp) params.set('fp', v.fp);
    if (v.alpn) params.set('alpn', v.alpn);
    outbound = {
      tag: 'proxy',
      protocol: 'vmess',
      settings: {
        vnext: [{
          address: v.add,
          port: Number(v.port) || 443,
          users: [{
            id: v.id,
            alterId: Number(v.aid) || 0,
            security: v.scy || 'auto',
          }],
        }],
      },
      streamSettings: buildStreamSettingsFromParams(params, v.sni || v.host || v.add),
    };
  } else if (raw.startsWith('ss://')) {
    const body = raw.slice('ss://'.length).split('#')[0];
    let method, password, host, port;
    if (body.includes('@')) {
      const [credPart, hostPart] = body.split('@');
      const decodedCred = credPart.includes(':') ? credPart : decodeBase64Flexible(credPart);
      const sep = decodedCred.indexOf(':');
      method = decodedCred.slice(0, sep);
      password = decodedCred.slice(sep + 1);
      const hp = hostPart.split('?')[0];
      const lastColon = hp.lastIndexOf(':');
      host = hp.slice(0, lastColon).replace(/^\[|\]$/g, '');
      port = Number(hp.slice(lastColon + 1));
    } else {
      const decoded = decodeBase64Flexible(body.split('?')[0]);
      const atIdx = decoded.lastIndexOf('@');
      const cred = decoded.slice(0, atIdx);
      const hp = decoded.slice(atIdx + 1);
      const sep = cred.indexOf(':');
      method = cred.slice(0, sep);
      password = cred.slice(sep + 1);
      const lastColon = hp.lastIndexOf(':');
      host = hp.slice(0, lastColon);
      port = Number(hp.slice(lastColon + 1));
    }
    if (!host || !port || !method) throw new Error('Invalid Shadowsocks (ss://) URI');
    outbound = {
      tag: 'proxy',
      protocol: 'shadowsocks',
      settings: {
        servers: [{ address: host, port, method, password }],
      },
    };
  } else {
    throw new Error('Unsupported V2Ray URI. Use vless://, vmess://, trojan://, ss://, or Xray JSON.');
  }

  return {
    log: { loglevel: 'warning' },
    dns: {
      servers: [{ address: dnsServer, port: 53 }, '8.8.8.8'],
    },
    inbounds: [baseInbound],
    outbounds: [outbound, { tag: 'direct', protocol: 'freedom' }],
    routing: {
      domainStrategy: 'AsIs',
      rules: [{ type: 'field', inboundTag: ['socks-in'], outboundTag: 'proxy' }],
    },
  };
}

function execFileAsync(cmd, args, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || stdout || err.message || '').trim()));
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function ikev2ConnName(instanceId) {
  return 'MultiMessenger_' + String(instanceId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

async function connectIkev2(instanceId, ike) {
  const name = ikev2ConnName(instanceId);
  const server = String(ike.server || '').trim();
  const username = String(ike.username || '').trim();
  const password = String(ike.password || '');
  if (!server || !username || !password) throw new Error('IKEv2 requires Server, Username, and Password');

  const safeName = name.replace(/'/g, "''");
  const safeServer = server.replace(/'/g, "''");
  const splitFlag = ike.splitTunnel ? '$true' : '$false';
  const psScript = [
    `$ErrorActionPreference = 'Stop';`,
    `$existing = Get-VpnConnection -Name '${safeName}' -ErrorAction SilentlyContinue;`,
    `if ($existing) { Remove-VpnConnection -Name '${safeName}' -Force -PassThru:$false };`,
    `Add-VpnConnection -Name '${safeName}' -ServerAddress '${safeServer}' -TunnelType Ikev2 -EncryptionLevel Required -AuthenticationMethod Eap -SplitTunneling:${splitFlag} -Force;`,
  ].join(' ');
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], 20000);
  await execFileAsync('rasdial.exe', [name, username, password], 25000);
  return name;
}

async function disconnectIkev2(instanceId) {
  const name = ikev2ConnName(instanceId);
  const safeName = name.replace(/'/g, "''");
  await execFileAsync('rasdial.exe', [name, '/disconnect'], 8000).catch(() => {});
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Remove-VpnConnection -Name '${safeName}' -Force -ErrorAction SilentlyContinue`], 8000).catch(() => {});
}

async function isIkev2Connected(instanceId) {
  const name = ikev2ConnName(instanceId);
  try {
    const { stdout } = await execFileAsync('rasdial.exe', [], 5000);
    return stdout.includes(name);
  } catch {
    return false;
  }
}

module.exports = {
  getLocaleForCountry,
  getBinPath,
  getOpenVpnPath,
  findFreePort,
  probeTcpPort,
  waitForPort,
  buildWireproxyIni,
  buildXrayConfig,
  connectIkev2,
  disconnectIkev2,
  isIkev2Connected,
};
