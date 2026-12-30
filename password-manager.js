const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { safeStorage } = require('electron');

function isSafeHttpOrigin(origin) {
  try {
    const u = new URL(String(origin || ''));
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
  } catch {
    return false;
  }
}

function createPasswordManager(userDataPath) {
  const dir = path.join(userDataPath, 'passwords');
  const metaPath = path.join(dir, 'vault-meta.json');
  const cache = {};
  let derivedKey = null;

  function loadMeta() {
    try {
      const m = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
      return {
        hasPassword: !!(m && m.hasPassword && m.salt && m.verifier),
        salt: (m && m.salt) || '',
        verifier: (m && m.verifier) || '',
        autoFill: !(m && m.autoFill === false),
      };
    } catch {
      return { hasPassword: false, salt: '', verifier: '', autoFill: true };
    }
  }

  function saveMeta(meta) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  }

  function deriveKey(password, saltHex) {
    return crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), 32, { N: 16384, r: 8, p: 1 });
  }

  function computeVerifier(key) {
    return crypto.createHmac('sha256', key).update('mm-vault-verifier-v1').digest('hex');
  }

  function encryptWithKey(plainStr, key) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(plainStr, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      v: 2,
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: enc.toString('hex'),
    });
  }

  function decryptWithKey(rawStr, key) {
    const obj = JSON.parse(rawStr);
    if (!obj || obj.v !== 2) throw new Error('Invalid vault format');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(obj.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(obj.tag, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(obj.data, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  }

  function isLocked() {
    const meta = loadMeta();
    return meta.hasPassword && !derivedKey;
  }

  function getStatus() {
    const meta = loadMeta();
    return {
      hasPassword: meta.hasPassword,
      locked: meta.hasPassword && !derivedKey,
      autoFill: meta.autoFill,
    };
  }

  function filePath(instanceId) {
    const safeId = String(instanceId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(dir, safeId + '.enc');
  }

  function load(instanceId) {
    const meta = loadMeta();
    if (meta.hasPassword && !derivedKey) {
      return { entries: [], neverOrigins: [] };
    }
    if (cache[instanceId]) return cache[instanceId];
    const empty = { entries: [], neverOrigins: [] };
    try {
      const fp = filePath(instanceId);
      if (!fs.existsSync(fp)) {
        cache[instanceId] = empty;
        return empty;
      }
      let jsonStr = '';
      if (meta.hasPassword && derivedKey) {
        jsonStr = decryptWithKey(fs.readFileSync(fp, 'utf-8'), derivedKey);
      } else if (safeStorage.isEncryptionAvailable()) {
        jsonStr = safeStorage.decryptString(fs.readFileSync(fp));
      } else {
        cache[instanceId] = empty;
        return empty;
      }
      const raw = JSON.parse(jsonStr);
      const data = {
        entries: Array.isArray(raw.entries) ? raw.entries.filter((e) => e && isSafeHttpOrigin(e.origin) && typeof e.password === 'string') : [],
        neverOrigins: Array.isArray(raw.neverOrigins) ? raw.neverOrigins.filter((o) => isSafeHttpOrigin(o)) : [],
      };
      cache[instanceId] = data;
      return data;
    } catch {
      return empty;
    }
  }

  function save(instanceId, data) {
    const meta = loadMeta();
    if (meta.hasPassword && !derivedKey) return false;
    cache[instanceId] = data;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const plain = JSON.stringify(data);
      if (meta.hasPassword && derivedKey) {
        fs.writeFileSync(filePath(instanceId), encryptWithKey(plain, derivedKey), 'utf-8');
        return true;
      }
      if (!safeStorage.isEncryptionAvailable()) return false;
      const enc = safeStorage.encryptString(plain);
      fs.writeFileSync(filePath(instanceId), enc);
      return true;
    } catch {
      return false;
    }
  }

  function listProfileFiles() {
    try {
      if (!fs.existsSync(dir)) return [];
      return fs.readdirSync(dir)
        .filter((f) => f.endsWith('.enc'))
        .map((f) => f.slice(0, -4));
    } catch {
      return [];
    }
  }

  function clearCache() {
    Object.keys(cache).forEach((k) => delete cache[k]);
  }

  function lock() {
    if (derivedKey) {
      try { derivedKey.fill(0); } catch {}
      derivedKey = null;
    }
    clearCache();
    return getStatus();
  }

  function unlock(password) {
    const meta = loadMeta();
    if (!meta.hasPassword) return { ok: true, status: getStatus() };
    const candidate = deriveKey(password || '', meta.salt);
    const v = computeVerifier(candidate);
    const ok = crypto.timingSafeEqual(Buffer.from(v, 'hex'), Buffer.from(meta.verifier, 'hex'));
    if (!ok) {
      try { candidate.fill(0); } catch {}
      return { ok: false, error: 'Incorrect vault password' };
    }
    derivedKey = candidate;
    clearCache();
    return { ok: true, status: getStatus() };
  }

  function setVaultPassword(currentPassword, newPassword) {
    const nextPw = String(newPassword || '');
    if (nextPw.length < 4) return { ok: false, error: 'Password must be at least 4 characters' };
    const meta = loadMeta();
    if (meta.hasPassword) {
      const check = unlock(currentPassword);
      if (!check.ok) return check;
    }
    // Load all existing profile data before rotating encryption
    const ids = listProfileFiles();
    const snapshot = {};
    for (const id of ids) snapshot[id] = load(id);

    const newSalt = crypto.randomBytes(16).toString('hex');
    const newKey = deriveKey(nextPw, newSalt);
    const newVerifier = computeVerifier(newKey);
    const nextMeta = { ...meta, hasPassword: true, salt: newSalt, verifier: newVerifier };
    for (const id of ids) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(filePath(id) + '.tmp', encryptWithKey(JSON.stringify(snapshot[id]), newKey), 'utf-8');
    }
    saveMeta(nextMeta);
    for (const id of ids) {
      fs.renameSync(filePath(id) + '.tmp', filePath(id));
    }
    if (derivedKey) { try { derivedKey.fill(0); } catch {} }
    derivedKey = newKey;
    clearCache();
    return { ok: true, status: getStatus() };
  }

  function removeVaultPassword(currentPassword) {
    const meta = loadMeta();
    if (!meta.hasPassword) return { ok: true, status: getStatus() };
    const check = unlock(currentPassword);
    if (!check.ok) return check;
    if (!safeStorage.isEncryptionAvailable()) {
      return { ok: false, error: 'System secure encryption is unavailable' };
    }
    const ids = listProfileFiles();
    const snapshot = {};
    for (const id of ids) snapshot[id] = load(id);

    const nextMeta = { hasPassword: false, salt: '', verifier: '', autoFill: meta.autoFill };
    for (const id of ids) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(filePath(id) + '.tmp', safeStorage.encryptString(JSON.stringify(snapshot[id])));
    }
    saveMeta(nextMeta);
    for (const id of ids) {
      fs.renameSync(filePath(id) + '.tmp', filePath(id));
    }
    if (derivedKey) { try { derivedKey.fill(0); } catch {} }
    derivedKey = null;
    clearCache();
    return { ok: true, status: getStatus() };
  }

  function setAutoFill(enabled) {
    const meta = loadMeta();
    meta.autoFill = !!enabled;
    saveMeta(meta);
    return getStatus();
  }

  function getForOrigin(instanceId, origin) {
    const meta = loadMeta();
    if (meta.hasPassword && !derivedKey) return [];
    if (!meta.autoFill) return [];
    if (!isSafeHttpOrigin(origin)) return [];
    const data = load(instanceId);
    return data.entries
      .filter((e) => e.origin === origin)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((e) => ({ username: e.username || '', password: e.password }));
  }

  function hasExact(instanceId, origin, username, password) {
    if (isLocked()) return false;
    const data = load(instanceId);
    const u = String(username || '').trim();
    return data.entries.some((e) => e.origin === origin && (e.username || '') === u && e.password === password);
  }

  function hasUsername(instanceId, origin, username) {
    if (isLocked()) return false;
    const data = load(instanceId);
    const u = String(username || '').trim();
    return data.entries.some((e) => e.origin === origin && (e.username || '') === u);
  }

  function isNeverOrigin(instanceId, origin) {
    if (isLocked()) return false;
    return load(instanceId).neverOrigins.includes(origin);
  }

  function addNeverOrigin(instanceId, origin) {
    if (isLocked() || !isSafeHttpOrigin(origin)) return;
    const data = load(instanceId);
    if (!data.neverOrigins.includes(origin)) {
      data.neverOrigins.push(origin);
      save(instanceId, data);
    }
  }

  function saveCredential(instanceId, origin, username, password) {
    if (isLocked()) return { ok: false, error: 'Password vault is locked' };
    if (!isSafeHttpOrigin(origin)) return { ok: false, error: 'Invalid URL / origin (must start with https:// or http://)' };
    const pw = String(password || '');
    if (!pw) return { ok: false, error: 'Password is required' };
    const u = String(username || '').trim().slice(0, 200);
    const data = load(instanceId);
    data.neverOrigins = data.neverOrigins.filter((o) => o !== origin);
    const idx = data.entries.findIndex((e) => e.origin === origin && (e.username || '') === u);
    const entry = { origin, username: u, password: pw, updatedAt: Date.now() };
    if (idx >= 0) data.entries[idx] = entry;
    else data.entries.push(entry);
    const ok = save(instanceId, data);
    return ok ? { ok: true } : { ok: false, error: 'Failed to encrypt password' };
  }

  function deleteCredential(instanceId, origin, username) {
    if (isLocked()) return { ok: false, error: 'Password vault is locked' };
    const data = load(instanceId);
    const u = String(username || '').trim();
    data.entries = data.entries.filter((e) => !(e.origin === origin && (e.username || '') === u));
    save(instanceId, data);
    return { ok: true };
  }

  function listAll(instanceId) {
    if (isLocked()) return [];
    const data = load(instanceId);
    return data.entries
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function removeProfile(instanceId) {
    delete cache[instanceId];
    try { fs.unlinkSync(filePath(instanceId)); } catch {}
  }

  return {
    getStatus,
    isLocked,
    lock,
    unlock,
    setVaultPassword,
    removeVaultPassword,
    setAutoFill,
    getForOrigin,
    hasExact,
    hasUsername,
    isNeverOrigin,
    addNeverOrigin,
    saveCredential,
    deleteCredential,
    listAll,
    removeProfile,
  };
}

module.exports = { createPasswordManager };
