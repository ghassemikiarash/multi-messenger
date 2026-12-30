const $ = (id) => document.getElementById(id);
let ui = { instances: [], folders: [], order: [], catalog: [], version: '', activeId: null, settings: {}, lockEnabled: false };
let selectedAppId = null;
let activeWalletConfirmId = null;

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hideView() { window.api.setOverlay(true); }
function showView() {
  const modalOpen = $('modal') && !$('modal').classList.contains('hidden');
  const drawerOpen = $('drawer') && !$('drawer').classList.contains('hidden');
  const lockOpen = $('lockScreen') && !$('lockScreen').classList.contains('hidden');
  if (!modalOpen && !drawerOpen && !lockOpen) window.api.setOverlay(false);
}

function openModal(html) {
  hideView();
  $('modalBox').innerHTML = html;
  $('modal').classList.remove('hidden');
}
function closeModal() {
  if (activeWalletConfirmId) {
    const id = activeWalletConfirmId;
    activeWalletConfirmId = null;
    window.api.walletConfirmResponse(id, false);
  }
  $('modal').classList.add('hidden');
  showView();
}
if ($('modal')) $('modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };

let drawerKind = null;
function openDrawer(title, html, kind) {
  hideView();
  drawerKind = kind || null;
  $('drawerTitle').textContent = title;
  $('drawerBody').innerHTML = html;
  $('drawer').classList.remove('hidden');
}
function closeDrawer() {
  drawerKind = null;
  $('drawer').classList.add('hidden');
  showView();
}
if ($('drawerClose')) $('drawerClose').onclick = closeDrawer;

function askName(title, value, onOk) {
  openModal('<h3>' + esc(title) + '</h3><input id="nameInp" /><button class="primary" id="nameOk">Save</button><button class="ghost" id="nameNo">Cancel</button>');
  $('nameInp').value = value || '';
  $('nameOk').onclick = () => { const v = $('nameInp').value.trim(); closeModal(); if (v) onOk(v); };
  $('nameNo').onclick = closeModal;
  $('nameInp').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('nameOk').click(); });
  setTimeout(() => $('nameInp').focus(), 50);
}

function bindDrag(el, payload) {
  el.draggable = true;
  el.ondragstart = (e) => e.dataTransfer.setData('text/plain', JSON.stringify(payload));
  el.ondragover = (e) => { e.preventDefault(); el.classList.add('drop-target'); };
  el.ondragleave = () => el.classList.remove('drop-target');
  el.ondrop = (e) => {
    e.preventDefault();
    el.classList.remove('drop-target');
    let data; try { data = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
    if (!data || data.id === payload.id) return;
    if (payload.type === 'folder' && data.type === 'item') window.api.moveToFolder(data.id, payload.id);
    else if (payload.type === 'item' && data.type === 'item') {
      if (e.altKey) window.api.stackItems(data.id, payload.id);
      else window.api.reorderItem(data.id, payload.id);
    }
  };
}

function renderProfileIconHtml(inst) {
  const ci = inst && inst.customIcon;
  if (ci && ci.type === 'image' && ci.dataUrl) {
    return '<img class="custom-icon-img" src="' + esc(ci.dataUrl) + '" alt="" />';
  }
  if (ci && ci.type === 'emoji' && ci.value) {
    return '<span class="custom-icon-emoji">' + esc(ci.value) + '</span>';
  }
  if (ci && ci.type === 'preset' && ci.appId && typeof iconSvg === 'function') {
    return iconSvg(ci.appId);
  }
  return typeof iconSvg === 'function' ? iconSvg(inst.appId) : esc(inst.label[0] || '?');
}

function renderSidebar() {
  const list = $('navList');
  if (!list) return;
  list.innerHTML = '';
  const byId = Object.fromEntries((ui.instances || []).map((i) => [i.instanceId, i]));
  const inFolder = new Set();
  (ui.folders || []).forEach((f) => (f.itemIds || []).forEach((id) => inFolder.add(id)));
  const addBtn = (inst) => {
    const wrap = document.createElement('div');
    wrap.className = 'nav-item-wrap';

    const btn = document.createElement('button');
    btn.className = 'service-btn' + (inst.instanceId === ui.activeId ? ' active' : '');
    btn.style.background = inst.color || '#7c5cff';
    btn.title = inst.label + (inst.proxy && inst.proxy.enabled ? ' (Proxy Active)' : '');
    btn.innerHTML = renderProfileIconHtml(inst);
    if ((inst.tabs || []).some((t) => !t.muted && ui.audio && ui.audio[inst.instanceId + '::' + t.id])) {
      const dot = document.createElement('span'); dot.className = 'audio-dot'; dot.textContent = '\uD83D\uDD0A'; btn.appendChild(dot);
    }
    if (inst.proxy && inst.proxy.enabled) {
      const st = (ui.vpnStatus && ui.vpnStatus[inst.instanceId]) || 'connected';
      const pdot = document.createElement('span');
      pdot.className = 'proxy-dot' + (st === 'blocked' || st === 'error' ? ' blocked' : (st === 'connecting' ? ' connecting' : ''));
      pdot.title = 'VPN: ' + st.toUpperCase();
      btn.appendChild(pdot);
    }
    btn.onclick = () => window.api.switchInstance(inst.instanceId);
    btn.oncontextmenu = (e) => {
      e.preventDefault();
      window.api.accountMenu(inst.instanceId);
    };
    bindDrag(btn, { type: 'item', id: inst.instanceId });
    wrap.appendChild(btn);
    list.appendChild(wrap);
  };
  (ui.folders || []).forEach((f) => {
    const wrap = document.createElement('div');
    wrap.className = 'nav-item-wrap';
    const fb = document.createElement('button');
    fb.className = 'folder-btn';
    fb.textContent = f.open ? 'v' : '>';
    fb.title = f.name;
    fb.onclick = () => window.api.toggleFolder(f.id);
    fb.oncontextmenu = (e) => { e.preventDefault(); window.api.folderMenu(f.id); };
    bindDrag(fb, { type: 'folder', id: f.id });
    wrap.appendChild(fb);
    list.appendChild(wrap);
    if (f.open) (f.itemIds || []).forEach((id) => { if (byId[id]) addBtn(byId[id]); });
  });
  const ordered = (ui.order && ui.order.length) ? ui.order : (ui.instances || []).map((i) => i.instanceId);
  ordered.forEach((id) => { if (byId[id] && !inFolder.has(id)) addBtn(byId[id]); });
}

async function refreshEthGas() {
  const btn = $('btnEthGas');
  const valEl = $('ethGasVal');
  if (!btn || !valEl || !window.api || !window.api.getEthGas) return;
  try {
    const res = await window.api.getEthGas();
    btn.classList.remove('gas-low', 'gas-mid', 'gas-high');
    if (res && res.ok && typeof res.gwei === 'number') {
      const g = res.gwei;
      const txt = g < 10 ? g.toFixed(1) : String(Math.round(g));
      valEl.textContent = txt;
      btn.classList.add(g <= 15 ? 'gas-low' : (g <= 40 ? 'gas-mid' : 'gas-high'));
      btn.title = 'ETH Gas: ' + (g < 1 ? g.toFixed(3) : g.toFixed(2)) + ' Gwei (Click to refresh)';
    } else {
      valEl.textContent = '--';
      btn.title = 'ETH Gas: unavailable (Click to retry)';
    }
  } catch {
    valEl.textContent = '--';
  }
}
if ($('btnEthGas')) {
  $('btnEthGas').onclick = () => {
    if ($('ethGasVal')) $('ethGasVal').textContent = '...';
    refreshEthGas();
  };
  refreshEthGas();
  setInterval(refreshEthGas, 15000);
}

function renderAddDrawer() {
  if (!$('drawer').classList.contains('hidden') && drawerKind === 'add') {
    closeDrawer();
    return;
  }
  selectedAppId = null;
  const apps = (ui.catalog || []).map((a) => '<div class="app-choice" data-id="' + esc(a.appId) + '" style="background:' + esc(a.color) + '">' + (typeof iconSvg === 'function' ? iconSvg(a.appId) : '') + esc(a.name) + '</div>').join('');
  openDrawer('Add Account', '<div class="app-grid">' + apps + '</div><input id="newLabel" placeholder="Display name" /><input id="customUrl" placeholder="https://" dir="ltr" /><button class="primary" id="doAdd">Add</button><button class="ghost" id="doFolder" style="width:100%;margin-top:8px">New Folder</button>', 'add');
  document.querySelectorAll('.app-choice').forEach((el) => {
    el.onclick = () => {
      document.querySelectorAll('.app-choice').forEach((x) => x.classList.remove('selected'));
      el.classList.add('selected');
      selectedAppId = el.dataset.id;
    };
  });
  $('doAdd').onclick = () => {
    const label = $('newLabel').value;
    const url = $('customUrl').value.trim();
    if (url) window.api.addInstance({ custom: true, url, label });
    else if (selectedAppId) window.api.addInstance({ appId: selectedAppId, label });
    closeDrawer();
  };
  $('doFolder').onclick = () => askName('Folder name', '', (n) => window.api.createFolder(n));
}

function renderSettings(tab) {
  tab = tab || 'gen';
  const s = ui.settings || {};
  const gen =
    '<p>Installed version: <b>' + esc(ui.version || '') + '</b></p>' +
    '<label>Sleep inactive tabs</label>' +
    '<select id="autoSleep">' +
    '<option value="0">Never</option>' +
    '<option value="10">10 minutes</option>' +
    '<option value="20">20 minutes</option>' +
    '<option value="60">1 hour</option>' +
    '</select>' +
    '<label style="margin-top:10px;display:flex;align-items:center;gap:8px"><input id="notif" type="checkbox" style="width:auto;margin:0"/> Enable web notifications</label>' +
    '<button class="primary" id="chkUp" style="margin-top:12px">Check for updates</button>' +
    '<p id="upMsg" class="muted"></p>';
  const lock =
    '<h3>Password &amp; Lock</h3>' +
    '<input id="curPass" type="password" placeholder="Current password" />' +
    '<input id="newPass" type="password" placeholder="New password (min 4 chars)" />' +
    '<button class="primary" id="savePass">Save password</button>' +
    '<button class="ghost" id="offPass" style="width:100%;margin-top:8px">Disable lock</button>' +
    '<button class="primary" id="lockNow" style="margin-top:8px">Lock now</button>' +
    '<h3>Auto-lock</h3>' +
    '<select id="autoLock"><option value="0">Off</option><option value="1">1 minute</option><option value="10">10 minutes</option><option value="30">30 minutes</option><option value="60">1 hour</option><option value="360">6 hours</option></select>';
  const help =
    '<p><b>Kiarash Ghassemi</b></p>' +
    '<p><a href="#" id="linkX">X</a> &middot; <a href="#" id="linkGh">GitHub</a></p>' +
    '<div class="donate" id="donate">0x2D95679d9354902018af1C51A60633394aAf094E</div>' +
    '<button class="primary" id="copyDonate">Copy donate address</button>';
  const body = tab === 'lock' ? lock : tab === 'help' ? help : gen;
  openModal('<div class="tabs"><button data-tab="gen">Settings</button><button data-tab="lock">Lock</button><button data-tab="help">About</button></div><div>' + body + '</div><button class="ghost" id="closeSet">Close</button>');
  document.querySelectorAll('.tabs button').forEach((b) => {
    if (b.dataset.tab === tab) b.classList.add('on');
    b.onclick = () => renderSettings(b.dataset.tab);
  });
  $('closeSet').onclick = closeModal;
  if (tab === 'gen') {
    $('autoSleep').value = String(typeof s.autoSleepMinutes === 'number' ? s.autoSleepMinutes : 20);
    $('notif').checked = s.notifications !== false;
    $('autoSleep').onchange = () => window.api.saveSettings({ ...s, autoSleepMinutes: Number($('autoSleep').value) });
    $('notif').onchange = () => window.api.saveSettings({ ...s, notifications: $('notif').checked });
    $('chkUp').onclick = async () => {
      $('upMsg').textContent = 'Checking...';
      const r = await window.api.checkUpdate();
      if (!r || !r.ok || !r.available) {
        $('upMsg').textContent = 'You are on the latest version (' + ((r && r.current) || ui.version) + ')';
      } else {
        $('upMsg').textContent = 'New version ' + r.latest + ' is available!';
        await window.api.downloadUpdate(r.url);
      }
    };
  }
  if (tab === 'lock') {
    $('autoLock').value = String(s.autoLockMinutes || 0);
    $('autoLock').onchange = () => window.api.saveSettings({ ...s, autoLockMinutes: Number($('autoLock').value) });
    $('savePass').onclick = async () => { const r = await window.api.setPassword($('curPass').value, $('newPass').value); alert(r.ok ? 'Password saved' : r.error); };
    $('offPass').onclick = async () => { const r = await window.api.disablePassword($('curPass').value); alert(r.ok ? 'Lock disabled' : r.error); };
    $('lockNow').onclick = () => { closeModal(); window.api.lockNow(); };
  }
  if (tab === 'help') {
    $('linkX').onclick = (e) => { e.preventDefault(); window.api.openExternal('https://x.com/GhassemiKiarash'); };
    $('linkGh').onclick = (e) => { e.preventDefault(); window.api.openExternal('https://github.com/ghassemikiarash'); };
    $('copyDonate').onclick = async () => { await navigator.clipboard.writeText($('donate').textContent.trim()); $('copyDonate').textContent = 'Copied'; };
  }
}

function activeInstance() { return (ui.instances || []).find((i) => i.instanceId === ui.activeId); }
function activeTabOf(inst) { if (!inst || !inst.tabs || !inst.tabs.length) return null; return inst.tabs.find((t) => t.id === inst.activeTabId) || inst.tabs[0]; }

function renderTabStrip() {
  const strip = $('tabStrip');
  if (!strip) return;
  strip.innerHTML = '';
  const inst = activeInstance();
  if (!inst) return;
  (inst.tabs || []).forEach((t) => {
    const chip = document.createElement('div');
    chip.className = 'tab-chip' + (t.id === inst.activeTabId ? ' active' : '');
    const titleEl = document.createElement('span');
    titleEl.className = 't-title';
    titleEl.textContent = t.title || t.url || 'Tab';
    const audible = !!(ui.audio && ui.audio[inst.instanceId + '::' + t.id]);
    if (t.muted || audible) {
      const au = document.createElement('span');
      au.className = 't-audio' + (t.muted ? ' muted' : '');
      au.textContent = t.muted ? '\uD83D\uDD07' : '\uD83D\uDD0A';
      au.title = t.muted ? 'Unmute this tab' : 'Mute this tab';
      au.onclick = (e) => { e.stopPropagation(); window.api.toggleMute(inst.instanceId, t.id); };
      chip.appendChild(au);
    }
    chip.appendChild(titleEl);
    if (inst.tabs.length > 1) {
      const closeEl = document.createElement('span');
      closeEl.className = 't-close';
      closeEl.innerHTML = '&times;';
      closeEl.onclick = (e) => { e.stopPropagation(); window.api.closeTab(inst.instanceId, t.id); };
      chip.appendChild(closeEl);
    }
    chip.onclick = () => window.api.switchTab(inst.instanceId, t.id);
    strip.appendChild(chip);
  });
  const addBtn = document.createElement('button');
  addBtn.className = 'tab-new';
  addBtn.textContent = '+';
  addBtn.title = 'New Tab';
  addBtn.onclick = () => window.api.newTab(inst.instanceId);
  strip.appendChild(addBtn);
}

function renderToolbar() {
  renderTabStrip();
  renderBookmarksBar();
  const inst = activeInstance();
  const tab = activeTabOf(inst);
  if (inst && inst.instanceId !== actBtnFor) { actBtnFor = inst.instanceId; refreshActivityButton(); }
  updateStar();
  if (walletPopupInstanceId && (!inst || inst.instanceId !== walletPopupInstanceId)) closeWalletPopup();
  if (vpnPopupOpen) renderVpnPopup();
  const vpnBtn = $('btnProfileVpn');
  if (vpnBtn && inst) {
    const st = (ui.vpnStatus && ui.vpnStatus[inst.instanceId]) || (inst.proxy && inst.proxy.enabled ? 'connected' : 'off');
    const geo = ui.vpnGeo && ui.vpnGeo[inst.instanceId];
    const err = ui.vpnError && ui.vpnError[inst.instanceId];
    const protoTag = { wireguard: 'WG', v2ray: 'V2RAY', openvpn: 'OVPN', ikev2: 'IKEv2', socks5: 'SOCKS5', https: 'HTTPS', http: 'HTTP' };
    const tag = (inst.proxy && protoTag[inst.proxy.protocol]) || 'VPN';
    vpnBtn.classList.remove('on', 'off', 'connecting', 'blocked', 'error');
    if (st === 'blocked') {
      vpnBtn.classList.add('blocked');
      vpnBtn.textContent = 'VPN: BLOCKED';
      vpnBtn.title = (err || 'Kill Switch active') + '\nLeft-click: Toggle | Right-click: Edit VPN';
    } else if (st === 'error') {
      vpnBtn.classList.add('error');
      vpnBtn.textContent = 'VPN: ERROR';
      vpnBtn.title = (err || 'Connection error') + '\nLeft-click: Toggle | Right-click: Edit VPN';
    } else if (st === 'connecting') {
      vpnBtn.classList.add('connecting');
      vpnBtn.textContent = tag + ': CONNECTING...';
      vpnBtn.title = 'Connecting...\nLeft-click: Cancel/Toggle | Right-click: Edit VPN';
    } else if (inst.proxy && inst.proxy.enabled && st === 'connected') {
      vpnBtn.classList.add('on');
      const cc = geo && geo.countryCode ? ' · ' + geo.countryCode : '';
      vpnBtn.textContent = tag + ': ON' + cc;
      vpnBtn.title = (geo ? ('Connected: ' + geo.ip + ' (' + [geo.city, geo.countryCode].filter(Boolean).join(', ') + ') | TZ: ' + (geo.timezone || '-')) : 'VPN Connected') + '\nLeft-click: Turn OFF | Right-click: Edit VPN';
    } else {
      vpnBtn.classList.add('off');
      vpnBtn.textContent = 'VPN: OFF';
      vpnBtn.title = 'Disconnected\nLeft-click: Turn ON | Right-click: Edit VPN';
    }
  }
  if (!$('addressBar')) return;
  if (!inst || !tab) {
    $('addressBar').value = '';
    $('navBack').disabled = true;
    $('navForward').disabled = true;
    if ($('navReload')) $('navReload').classList.remove('spinning');
    return;
  }
  if (document.activeElement !== $('addressBar')) $('addressBar').value = tab.url || '';
  const live = liveNav[inst.instanceId + '::' + tab.id];
  if ($('navReload')) $('navReload').classList.toggle('spinning', !!(live && live.loading));
}

if ($('navBack')) $('navBack').onclick = () => { const inst = activeInstance(); const tab = activeTabOf(inst); if (inst && tab) window.api.navBack(inst.instanceId, tab.id); };
if ($('navForward')) $('navForward').onclick = () => { const inst = activeInstance(); const tab = activeTabOf(inst); if (inst && tab) window.api.navForward(inst.instanceId, tab.id); };
if ($('navReload')) $('navReload').onclick = () => { const inst = activeInstance(); const tab = activeTabOf(inst); if (inst && tab) window.api.navReload(inst.instanceId, tab.id); };
if ($('addressBar')) $('addressBar').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const inst = activeInstance(); const tab = activeTabOf(inst);
  if (inst && tab) window.api.navigate(inst.instanceId, tab.id, $('addressBar').value);
  $('addressBar').blur();
});

if (window.api.onTabNavUpdate) window.api.onTabNavUpdate((data) => {
  liveNav[data.instanceId + '::' + data.tabId] = { url: data.url, title: data.title, loading: !!data.loading };
  updateStar();
  const inst = activeInstance();
  if (!inst || inst.instanceId !== data.instanceId) return;
  if (inst.activeTabId === data.tabId) {
    $('navBack').disabled = !data.canGoBack;
    $('navForward').disabled = !data.canGoForward;
    if ($('navReload')) $('navReload').classList.toggle('spinning', !!data.loading);
    if (document.activeElement !== $('addressBar')) $('addressBar').value = data.url || '';
  }
  renderTabStrip();
});

let walletPopupInstanceId = null;
let popupMode = null;
function closeWalletPopup() {
  const el = $('walletPopup');
  if (el && !el.classList.contains('hidden')) {
    el.classList.add('hidden');
    el.innerHTML = '';
    if (!vpnPopupOpen && $('activityPanel') && $('activityPanel').classList.contains('hidden')) {
      window.api.setRightPanel(0);
    }
  }
  walletPopupInstanceId = null;
  popupMode = null;
}

function renderPasswordsPopupBody(inst, status, list, filterText) {
  const popup = $('walletPopup');
  const st = status || { hasPassword: false, locked: false, autoFill: true };
  if (st.locked) {
    popup.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px"><h4 style="margin:0">Password Vault Locked</h4><button id="pwCloseBtn" class="wnet-mini-btn" title="Close">\u2715</button></div>' +
      '<p class="muted" style="font-size:11px;margin-top:0">' + esc(inst.label || '') + '</p>' +
      '<p class="muted" style="font-size:11.5px">Saved passwords are encrypted and auto-fill is disabled until you unlock the vault.</p>' +
      '<label>Vault Password</label>' +
      '<input id="pwUnlockInput" type="password" placeholder="Enter vault password" />' +
      '<p id="pwUnlockErr" class="error" style="margin:2px 0;font-size:11px"></p>' +
      '<button class="primary" id="pwUnlockBtn" style="margin-top:6px">Unlock</button>';
    if ($('pwCloseBtn')) $('pwCloseBtn').onclick = () => closeWalletPopup();
    const doUnlock = async () => {
      const r = await window.api.pwUnlock(inst.instanceId, $('pwUnlockInput').value);
      if (!r.ok) { $('pwUnlockErr').textContent = r.error || 'Incorrect password'; return; }
      renderPasswordsPopupBody(inst, r.status, r.list, '');
    };
    if ($('pwUnlockBtn')) $('pwUnlockBtn').onclick = doUnlock;
    if ($('pwUnlockInput')) {
      $('pwUnlockInput').focus();
      $('pwUnlockInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') doUnlock(); });
    }
    return;
  }

  const q = String(filterText || '').trim().toLowerCase();
  const filtered = (list || []).filter((e) =>
    !q || String(e.origin || '').toLowerCase().includes(q) || String(e.username || '').toLowerCase().includes(q)
  );
  const rows = filtered.length ? filtered.map((e, idx) =>
    '<div class="wnet-card" style="padding:7px 8px">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<div style="min-width:0;flex:1">' +
          '<div style="font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(e.origin) + '</div>' +
          '<div class="muted" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(e.username || '(no username)') + '</div>' +
        '</div>' +
        '<div class="wnet-actions">' +
          '<button class="wnet-mini-btn pwCopyUser" data-idx="' + idx + '" title="Copy username">User</button>' +
          '<button class="wnet-mini-btn pwCopyPass" data-idx="' + idx + '" title="Copy password">Pass</button>' +
          '<button class="wnet-mini-btn pwToggleShow" data-idx="' + idx + '" title="Show/Hide">&#128065;</button>' +
          '<button class="wnet-mini-btn danger pwDel" data-idx="' + idx + '" title="Delete">\u2715</button>' +
        '</div>' +
      '</div>' +
      '<div class="pwReveal hidden" data-idx="' + idx + '" style="margin-top:4px;font-size:11px;word-break:break-all;background:#0f1115;padding:4px 6px;border-radius:4px"><code>' + esc(e.password) + '</code></div>' +
    '</div>'
  ).join('') : '<p class="muted" style="font-size:11.5px">No saved passwords for this profile yet.</p>';

  popup.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">' +
      '<h4 style="margin:0">Saved Passwords</h4>' +
      '<div style="display:flex;gap:4px">' +
        (st.hasPassword ? '<button id="pwLockNowBtn" class="wnet-mini-btn" title="Lock Vault">Lock</button>' : '') +
        '<button id="pwCloseBtn" class="wnet-mini-btn" title="Close">\u2715</button>' +
      '</div>' +
    '</div>' +
    '<p class="muted" style="font-size:11px;margin-top:0;margin-bottom:6px">Profile: ' + esc(inst.label || '') + '</p>' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:8px;padding:6px 8px;background:#141720;border-radius:6px;border:1px solid var(--line)">' +
      '<label style="display:flex;align-items:center;gap:6px;font-size:11px;margin:0;cursor:pointer"><input id="pwAutoFillChk" type="checkbox" ' + (st.autoFill ? 'checked' : '') + ' style="width:auto;margin:0" /> Auto-fill on sites</label>' +
      '<button class="wnet-mini-btn" id="pwToggleSec">' + (st.hasPassword ? 'Password: ON' : 'Set Password') + '</button>' +
    '</div>' +
    '<div id="pwSecForm" class="wadd-net-form hidden" style="margin-bottom:8px">' +
      (st.hasPassword ? '<input id="pwCurPass" type="password" placeholder="Current Vault Password" />' : '') +
      '<input id="pwNewVaultPass" type="password" placeholder="' + (st.hasPassword ? 'New Vault Password (min 4 chars)' : 'Vault Password (min 4 chars)') + '" />' +
      '<p id="pwSecErr" class="error" style="margin:2px 0;font-size:11px"></p>' +
      '<div style="display:flex;gap:6px">' +
        '<button class="primary" id="pwSaveVaultPass" style="flex:1">' + (st.hasPassword ? 'Change Password' : 'Protect with Password') + '</button>' +
        (st.hasPassword ? '<button class="ghost danger" id="pwRemoveVaultPass">Remove</button>' : '') +
      '</div>' +
    '</div>' +
    '<div style="display:flex;gap:6px;margin-bottom:8px">' +
      '<input id="pwSearch" placeholder="Search site or username..." value="' + esc(filterText || '') + '" style="flex:1;margin:0" />' +
      '<button class="wnet-mini-btn" id="pwToggleAdd" style="padding:0 10px">+ Add</button>' +
    '</div>' +
    '<div id="pwAddForm" class="wadd-net-form hidden" style="margin-bottom:8px">' +
      '<input id="pwNewOrigin" placeholder="Site URL (https://...)" dir="ltr" />' +
      '<input id="pwNewUser" placeholder="Username / Email" dir="ltr" />' +
      '<input id="pwNewPass" type="password" placeholder="Password" dir="ltr" />' +
      '<p id="pwAddErr" class="error" style="margin:2px 0;font-size:11px"></p>' +
      '<button class="primary" id="pwSaveNew">Save</button>' +
    '</div>' +
    '<div id="pwList" style="max-height:280px;overflow:auto">' + rows + '</div>';

  if ($('pwCloseBtn')) $('pwCloseBtn').onclick = () => closeWalletPopup();
  if ($('pwLockNowBtn')) {
    $('pwLockNowBtn').onclick = async () => {
      const nextSt = await window.api.pwLock();
      renderPasswordsPopupBody(inst, nextSt, [], '');
    };
  }
  if ($('pwAutoFillChk')) {
    $('pwAutoFillChk').onchange = async () => {
      const nextSt = await window.api.pwSetAutoFill($('pwAutoFillChk').checked);
      st.autoFill = nextSt.autoFill;
    };
  }
  if ($('pwToggleSec')) $('pwToggleSec').onclick = () => $('pwSecForm').classList.toggle('hidden');
  if ($('pwSaveVaultPass')) {
    $('pwSaveVaultPass').onclick = async () => {
      const cur = $('pwCurPass') ? $('pwCurPass').value : '';
      const nxt = $('pwNewVaultPass').value;
      const r = await window.api.pwSetPassword(inst.instanceId, cur, nxt);
      if (!r.ok) { $('pwSecErr').textContent = r.error || 'Failed'; return; }
      renderPasswordsPopupBody(inst, r.status, r.list, $('pwSearch') ? $('pwSearch').value : '');
    };
  }
  if ($('pwRemoveVaultPass')) {
    $('pwRemoveVaultPass').onclick = async () => {
      const cur = $('pwCurPass') ? $('pwCurPass').value : '';
      const r = await window.api.pwRemovePassword(inst.instanceId, cur);
      if (!r.ok) { $('pwSecErr').textContent = r.error || 'Incorrect current password'; return; }
      renderPasswordsPopupBody(inst, r.status, r.list, $('pwSearch') ? $('pwSearch').value : '');
    };
  }
  if ($('pwSearch')) {
    $('pwSearch').oninput = () => {
      const val = $('pwSearch').value;
      renderPasswordsPopupBody(inst, st, list, val);
      const s = $('pwSearch');
      if (s) { s.focus(); s.setSelectionRange(val.length, val.length); }
    };
  }
  if ($('pwToggleAdd')) $('pwToggleAdd').onclick = () => $('pwAddForm').classList.toggle('hidden');
  if ($('pwSaveNew')) {
    $('pwSaveNew').onclick = async () => {
      const r = await window.api.pwUpsert(inst.instanceId, $('pwNewOrigin').value, $('pwNewUser').value, $('pwNewPass').value);
      if (!r.ok) { $('pwAddErr').textContent = r.error || 'Failed to save'; return; }
      renderPasswordsPopupBody(inst, r.status || st, r.list, $('pwSearch') ? $('pwSearch').value : '');
    };
  }
  popup.querySelectorAll('.pwCopyUser').forEach((btn) => {
    btn.onclick = async () => {
      const item = filtered[Number(btn.dataset.idx)];
      if (!item) return;
      try { await navigator.clipboard.writeText(item.username || ''); btn.textContent = 'OK'; setTimeout(() => { btn.textContent = 'User'; }, 1000); } catch {}
    };
  });
  popup.querySelectorAll('.pwCopyPass').forEach((btn) => {
    btn.onclick = async () => {
      const item = filtered[Number(btn.dataset.idx)];
      if (!item) return;
      try { await navigator.clipboard.writeText(item.password || ''); btn.textContent = 'OK'; setTimeout(() => { btn.textContent = 'Pass'; }, 1000); } catch {}
    };
  });
  popup.querySelectorAll('.pwToggleShow').forEach((btn) => {
    btn.onclick = () => {
      const box = popup.querySelector('.pwReveal[data-idx="' + btn.dataset.idx + '"]');
      if (box) box.classList.toggle('hidden');
    };
  });
  popup.querySelectorAll('.pwDel').forEach((btn) => {
    btn.onclick = async () => {
      const item = filtered[Number(btn.dataset.idx)];
      if (!item) return;
      const r = await window.api.pwDelete(inst.instanceId, item.origin, item.username);
      renderPasswordsPopupBody(inst, r.status || st, r.list, $('pwSearch') ? $('pwSearch').value : '');
    };
  });
}

async function togglePasswordsPopup() {
  const popup = $('walletPopup');
  if (!popup) return;
  if (!popup.classList.contains('hidden') && popupMode === 'passwords') { closeWalletPopup(); return; }
  popupMode = 'passwords';
  const inst = activeInstance();
  if (!inst) return;
  if ($('activityPanel') && !$('activityPanel').classList.contains('hidden')) {
    $('activityPanel').classList.add('hidden');
  }
  if (vpnPopupOpen) closeVpnPopup();
  walletPopupInstanceId = inst.instanceId;
  const res = await window.api.pwList(inst.instanceId);
  renderPasswordsPopupBody(inst, res.status, res.list, '');
  popup.classList.remove('hidden');
  window.api.setRightPanel(340);
}

function renderCookiesPopupBody(inst, list, filterText) {
  const popup = $('walletPopup');
  const q = String(filterText || '').trim().toLowerCase();
  const filtered = (list || []).filter((c) => !q || c.domain.toLowerCase().includes(q));
  const rows = filtered.length ? filtered.map((c) =>
    '<div class="wnet-card" style="padding:7px 8px">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<div style="min-width:0;flex:1">' +
          '<div style="font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(c.domain) + '</div>' +
          '<div class="muted" style="font-size:10.5px">' + esc(c.count) + ' cookie' + (c.count === 1 ? '' : 's') + '</div>' +
        '</div>' +
        '<button class="wnet-mini-btn danger ckDel" data-domain="' + esc(c.domain) + '" title="Delete site cookies">Delete</button>' +
      '</div>' +
    '</div>'
  ).join('') : '<p class="muted" style="font-size:11.5px">No cookies stored for this profile.</p>';

  popup.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">' +
      '<h4 style="margin:0">Site Cookies</h4>' +
      '<button id="ckCloseBtn" class="wnet-mini-btn" title="Close">\u2715</button>' +
    '</div>' +
    '<p class="muted" style="font-size:11px;margin-top:0;margin-bottom:6px">Profile: ' + esc(inst.label || '') + '</p>' +
    '<div style="display:flex;gap:6px;margin-bottom:8px">' +
      '<input id="ckSearch" placeholder="Search site domain..." value="' + esc(filterText || '') + '" style="flex:1;margin:0" />' +
      '<button class="wnet-mini-btn danger" id="ckClearAll" style="padding:0 10px">Clear All</button>' +
    '</div>' +
    '<div id="ckList" style="max-height:330px;overflow:auto">' + rows + '</div>';

  if ($('ckCloseBtn')) $('ckCloseBtn').onclick = () => closeWalletPopup();
  if ($('ckSearch')) {
    $('ckSearch').oninput = () => {
      const val = $('ckSearch').value;
      renderCookiesPopupBody(inst, list, val);
      const s = $('ckSearch');
      if (s) { s.focus(); s.setSelectionRange(val.length, val.length); }
    };
  }
  if ($('ckClearAll')) {
    $('ckClearAll').onclick = async () => {
      if (!confirm('Clear all cookies for this profile?')) return;
      const next = await window.api.cookiesClearAll(inst.instanceId);
      renderCookiesPopupBody(inst, next, '');
    };
  }
  popup.querySelectorAll('.ckDel').forEach((btn) => {
    btn.onclick = async () => {
      const dom = btn.dataset.domain;
      const next = await window.api.cookiesDeleteDomain(inst.instanceId, dom);
      renderCookiesPopupBody(inst, next, $('ckSearch') ? $('ckSearch').value : '');
    };
  });
}

async function toggleCookiesPopup() {
  const popup = $('walletPopup');
  if (!popup) return;
  if (!popup.classList.contains('hidden') && popupMode === 'cookies') { closeWalletPopup(); return; }
  popupMode = 'cookies';
  const inst = activeInstance();
  if (!inst) return;
  if ($('activityPanel') && !$('activityPanel').classList.contains('hidden')) {
    $('activityPanel').classList.add('hidden');
  }
  if (vpnPopupOpen) closeVpnPopup();
  walletPopupInstanceId = inst.instanceId;
  const list = await window.api.cookiesList(inst.instanceId);
  renderCookiesPopupBody(inst, list, '');
  popup.classList.remove('hidden');
  window.api.setRightPanel(340);
}

let expandedGasChainId = null;
let editingNetworkChainId = null;
let showAddNetworkForm = false;

function renderWalletPopupBody(inst, st) {
  const popup = $('walletPopup');
  let body;
  const hdr = '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px"><h4 style="margin:0">Profile Wallet</h4><button id="wpCloseBtn" class="wnet-mini-btn" title="Close">\u2715</button></div>';
  if (!st.address) {
    body =
      hdr +
      '<p class="muted" style="font-size:11px;margin-top:0">' + esc(inst.label || '') + '</p>' +
      '<label>Private Key</label>' +
      '<input id="wpPk" type="password" placeholder="0x..." />' +
      '<button class="primary" id="wpImport">Import Key</button>' +
      '<p id="wpErr" class="error"></p>' +
      '<p class="muted" style="font-size:11px">Encrypted and stored locally for this profile only. Never shared with other profiles.</p>';
  } else {
    const gasByChain = st.gasByChain || {};
    const chainOpts = st.networks.map((n) =>
      '<option value="' + esc(n.chainId) + '"' + (n.chainId === st.chainId ? ' selected' : '') + '>' + esc(n.name) + ' (' + esc(n.symbol) + ')</option>'
    ).join('');
    const netRows = st.networks.map((n) => {
      const on = !!st.autoSign[n.chainId];
      const g = gasByChain[n.chainId] || {};
      const hasGas = g.gasCapGwei != null || g.maxFeeGwei != null || g.priorityFeeGwei != null || g.gasLimit != null;
      const isExpanded = expandedGasChainId === n.chainId;
      const isEditing = editingNetworkChainId === n.chainId;
      return '<div class="wnet-card">' +
        '<div class="wnet-row">' +
          '<span>' + esc(n.name) + (n.testnet ? ' <i>(Testnet)</i>' : '') + '</span>' +
          '<div class="wnet-actions">' +
            '<button class="wnet-mini-btn wpNetEdit" data-chain="' + esc(n.chainId) + '" title="Edit network">&#9998;</button>' +
            '<button class="wnet-mini-btn wpGasToggle" data-chain="' + esc(n.chainId) + '" title="Gas settings">' + (hasGas ? '\u2699*' : '\u2699') + '</button>' +
            '<button class="wnet-mini-btn danger wpNetDel" data-chain="' + esc(n.chainId) + '" title="Remove network">\u2715</button>' +
            '<label class="switch"><input type="checkbox" data-chain="' + esc(n.chainId) + '" class="wpAutoSign" ' + (on ? 'checked' : '') + ' /><span class="slider"></span></label>' +
          '</div>' +
        '</div>' +
        (isEditing ? (
          '<div class="wnet-gas-form wpNetEditForm" data-chain="' + esc(n.chainId) + '">' +
            '<label style="font-size:10.5px">Network Name</label>' +
            '<input class="enName" value="' + esc(n.name || '') + '" placeholder="Network Name" />' +
            '<label style="font-size:10.5px">RPC URL</label>' +
            '<input class="enRpc" value="' + esc(n.rpc || '') + '" placeholder="https://..." dir="ltr" />' +
            '<div class="wnet-gas-grid">' +
              '<div><label>Chain ID</label><input class="enChainId" type="number" min="1" value="' + esc(n.chainId) + '" /></div>' +
              '<div><label>Symbol</label><input class="enSymbol" value="' + esc(n.symbol || '') + '" /></div>' +
            '</div>' +
            '<label style="font-size:10.5px;margin-top:4px">Explorer URL</label>' +
            '<input class="enExplorer" value="' + esc(n.explorer || '') + '" placeholder="https://... (optional)" dir="ltr" />' +
            '<label style="display:flex;align-items:center;gap:6px;font-size:11.5px;margin:4px 0 6px"><input class="enTestnet" type="checkbox" ' + (n.testnet ? 'checked' : '') + ' style="width:auto;margin:0" /> Testnet</label>' +
            '<p class="error enErr" style="margin:2px 0;font-size:11px"></p>' +
            '<div style="display:flex;gap:6px;margin-top:4px">' +
              '<button class="primary wpSaveNetEdit" data-chain="' + esc(n.chainId) + '" style="flex:1;padding:6px">Save Network</button>' +
              '<button class="ghost wpCancelNetEdit" style="padding:6px 10px">Cancel</button>' +
            '</div>' +
          '</div>'
        ) : '') +
        (isExpanded ? (
          '<div class="wnet-gas-form" data-chain="' + esc(n.chainId) + '">' +
            '<div class="wnet-gas-grid">' +
              '<div><label>Gas Cap (gwei)</label><input class="ngCap" type="number" min="0" step="0.1" placeholder="Default" value="' + esc(g.gasCapGwei != null ? g.gasCapGwei : '') + '" /></div>' +
              '<div><label>Max Fee (gwei)</label><input class="ngMax" type="number" min="0" step="0.1" placeholder="Auto" value="' + esc(g.maxFeeGwei != null ? g.maxFeeGwei : '') + '" /></div>' +
              '<div><label>Priority Fee (gwei)</label><input class="ngTip" type="number" min="0" step="0.1" placeholder="Auto" value="' + esc(g.priorityFeeGwei != null ? g.priorityFeeGwei : '') + '" /></div>' +
              '<div><label>Gas Limit</label><input class="ngLimit" type="number" min="0" step="1000" placeholder="Auto" value="' + esc(g.gasLimit != null ? g.gasLimit : '') + '" /></div>' +
            '</div>' +
            '<button class="primary wpSaveNetGas" data-chain="' + esc(n.chainId) + '" style="margin-top:6px;padding:6px">Save Gas Settings</button>' +
          '</div>'
        ) : '') +
      '</div>';
    }).join('');
    body =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px"><h4 style="margin:0">Profile Wallet</h4><button id="wpCloseBtn" class="wnet-mini-btn" title="Close">\u2715</button></div>' +
      '<p class="muted" style="font-size:11px;margin-top:0">' + esc(inst.label || '') + '</p>' +
      '<div style="display:flex;align-items:center;gap:6px;margin-bottom:10px">' +
        '<code class="addr" style="flex:1;margin:0;overflow:hidden;text-overflow:ellipsis">' + esc(st.address) + '</code>' +
        '<button class="wnet-mini-btn" id="wpCopyAddr" title="Copy address" style="flex-shrink:0;padding:4px 8px">Copy</button>' +
      '</div>' +
      '<label style="font-size:11px">Active Network</label>' +
      '<select id="wpActiveChain">' + chainOpts + '</select>' +
      '<label style="font-size:11px">Default Gas Cap (gwei)</label>' +
      '<input id="wpGasCap" type="number" min="0" placeholder="No cap" value="' + esc(st.gasCapGwei || '') + '" />' +
      '<div style="display:flex;align-items:center;justify-content:space-between;margin:6px 0 4px">' +
        '<span class="muted" style="font-size:11px">Networks (Gas, Remove, Auto-sign):</span>' +
        '<button class="wnet-mini-btn" id="wpToggleAddNet">' + (showAddNetworkForm ? 'Close' : '+ Add Network') + '</button>' +
      '</div>' +
      (showAddNetworkForm ? (
        '<div class="wadd-net-form">' +
          '<input id="wnName" placeholder="Network Name (e.g. Avalanche)" />' +
          '<input id="wnRpc" placeholder="RPC URL (https://...)" dir="ltr" />' +
          '<div class="wnet-gas-grid">' +
            '<div><input id="wnChainId" type="number" min="1" placeholder="Chain ID (e.g. 43114)" /></div>' +
            '<div><input id="wnSymbol" placeholder="Symbol (e.g. AVAX)" /></div>' +
          '</div>' +
          '<input id="wnExplorer" placeholder="Explorer URL (optional)" dir="ltr" style="margin-top:6px" />' +
          '<label style="display:flex;align-items:center;gap:6px;font-size:11.5px;margin:2px 0 6px"><input id="wnTestnet" type="checkbox" style="width:auto;margin:0" /> Testnet</label>' +
          '<p id="wnErr" class="error" style="margin:2px 0;font-size:11px"></p>' +
          '<button class="primary" id="wnSaveNet">Save Network</button>' +
        '</div>'
      ) : '') +
      '<div id="wpNets" style="margin:4px 0 10px">' + netRows + '</div>' +
      '<button class="ghost danger" id="wpRemove">Remove Profile Wallet</button>';
  }
  popup.innerHTML = body;
  if ($('wpCloseBtn')) $('wpCloseBtn').onclick = () => closeWalletPopup();
  if (!st.address) {
    $('wpImport').onclick = async () => {
      const r = await window.api.walletImportKey(inst.instanceId, $('wpPk').value);
      if (r.ok) { const st2 = await window.api.walletGetState(inst.instanceId); renderWalletPopupBody(inst, st2); }
      else $('wpErr').textContent = r.error;
    };
  } else {
    if ($('wpCopyAddr')) {
      $('wpCopyAddr').onclick = async () => {
        try {
          await navigator.clipboard.writeText(st.address);
          $('wpCopyAddr').textContent = 'Copied!';
          setTimeout(() => { if ($('wpCopyAddr')) $('wpCopyAddr').textContent = 'Copy'; }, 1200);
        } catch {}
      };
    }
    $('wpActiveChain').onchange = async () => {
      const st2 = await window.api.walletSetChain(inst.instanceId, Number($('wpActiveChain').value));
      renderWalletPopupBody(inst, st2);
    };
    $('wpGasCap').onchange = () => window.api.walletSetGasCap(inst.instanceId, $('wpGasCap').value ? Number($('wpGasCap').value) : null);
    $('wpToggleAddNet').onclick = () => {
      showAddNetworkForm = !showAddNetworkForm;
      renderWalletPopupBody(inst, st);
    };
    if ($('wnSaveNet')) {
      $('wnSaveNet').onclick = async () => {
        const res = await window.api.walletAddNetwork(inst.instanceId, {
          name: $('wnName').value,
          rpc: $('wnRpc').value,
          chainId: Number($('wnChainId').value),
          symbol: $('wnSymbol').value,
          explorer: $('wnExplorer').value,
          testnet: $('wnTestnet').checked,
        });
        if (!res.ok) { $('wnErr').textContent = res.error || 'Failed to add network'; return; }
        showAddNetworkForm = false;
        renderWalletPopupBody(inst, res.state);
      };
    }
    popup.querySelectorAll('.wpNetEdit').forEach((btn) => {
      btn.onclick = () => {
        const cid = Number(btn.dataset.chain);
        editingNetworkChainId = editingNetworkChainId === cid ? null : cid;
        if (editingNetworkChainId === cid) expandedGasChainId = null;
        renderWalletPopupBody(inst, st);
      };
    });
    popup.querySelectorAll('.wpCancelNetEdit').forEach((btn) => {
      btn.onclick = () => {
        editingNetworkChainId = null;
        renderWalletPopupBody(inst, st);
      };
    });
    popup.querySelectorAll('.wpSaveNetEdit').forEach((btn) => {
      btn.onclick = async () => {
        const oldCid = Number(btn.dataset.chain);
        const form = btn.closest('.wpNetEditForm');
        const res = await window.api.walletUpdateNetwork(inst.instanceId, oldCid, {
          name: form.querySelector('.enName').value,
          rpc: form.querySelector('.enRpc').value,
          chainId: Number(form.querySelector('.enChainId').value),
          symbol: form.querySelector('.enSymbol').value,
          explorer: form.querySelector('.enExplorer').value,
          testnet: form.querySelector('.enTestnet').checked,
        });
        if (!res.ok) { form.querySelector('.enErr').textContent = res.error || 'Failed to update network'; return; }
        editingNetworkChainId = null;
        renderWalletPopupBody(inst, res.state);
      };
    });
    popup.querySelectorAll('.wpGasToggle').forEach((btn) => {
      btn.onclick = () => {
        const cid = Number(btn.dataset.chain);
        expandedGasChainId = expandedGasChainId === cid ? null : cid;
        if (expandedGasChainId === cid) editingNetworkChainId = null;
        renderWalletPopupBody(inst, st);
      };
    });
    popup.querySelectorAll('.wpSaveNetGas').forEach((btn) => {
      btn.onclick = async () => {
        const cid = Number(btn.dataset.chain);
        const form = btn.closest('.wnet-gas-form');
        const st2 = await window.api.walletSetNetworkGas(inst.instanceId, cid, {
          gasCapGwei: form.querySelector('.ngCap').value,
          maxFeeGwei: form.querySelector('.ngMax').value,
          priorityFeeGwei: form.querySelector('.ngTip').value,
          gasLimit: form.querySelector('.ngLimit').value,
        });
        expandedGasChainId = null;
        renderWalletPopupBody(inst, st2);
      };
    });
    popup.querySelectorAll('.wpNetDel').forEach((btn) => {
      btn.onclick = async () => {
        const cid = Number(btn.dataset.chain);
        const res = await window.api.walletRemoveNetwork(inst.instanceId, cid);
        if (!res.ok) { alert(res.error || 'Cannot remove network'); return; }
        if (expandedGasChainId === cid) expandedGasChainId = null;
        renderWalletPopupBody(inst, res.state);
      };
    });
    popup.querySelectorAll('.wpAutoSign').forEach((chk) => {
      chk.onchange = async () => {
        const chainId = Number(chk.dataset.chain);
        if (chk.checked) {
          const isTestnet = await window.api.walletIsTestnet(inst.instanceId, chainId);
          if (!isTestnet) {
            const ok = confirm('This is a real mainnet. Enabling auto-sign will skip confirmation dialogs for transactions on this network for this profile. Are you sure?');
            if (!ok) { chk.checked = false; return; }
          }
        }
        await window.api.walletSetAutoSign(inst.instanceId, chainId, chk.checked);
        refreshActivityButton();
      };
    });
    $('wpRemove').onclick = async () => {
      if (confirm('Remove wallet from this profile? If you have not backed up your private key, it cannot be recovered.')) {
        await window.api.walletRemove(inst.instanceId);
        const st2 = await window.api.walletGetState(inst.instanceId);
        renderWalletPopupBody(inst, st2);
      }
    };
  }
}

async function toggleWalletPopup() {
  const popup = $('walletPopup');
  if (!popup) return;
  if (popup.classList.contains('hidden')) { /* open */ }
  else if (popupMode === 'wallet') { closeWalletPopup(); return; }
  popupMode = 'wallet';
  const inst = activeInstance();
  if (!inst) return;
  if ($('activityPanel') && !$('activityPanel').classList.contains('hidden')) {
    $('activityPanel').classList.add('hidden');
    if ($('btnWalletActivity')) $('btnWalletActivity').classList.remove('open');
  }
  const st = await window.api.walletGetState(inst.instanceId);
  renderWalletPopupBody(inst, st);
  walletPopupInstanceId = inst.instanceId;
  popup.classList.remove('hidden');
  window.api.setRightPanel(350);
}

if ($('walletPopup')) {
  $('walletPopup').addEventListener('click', (e) => e.stopPropagation());
}

document.addEventListener('click', (e) => {
  const popup = $('walletPopup');
  if (popup && !popup.classList.contains('hidden')) {
    if (!e.composedPath().includes(popup) && e.target.id !== 'btnWalletProfile' && e.target.id !== 'btnPasswords' && e.target.id !== 'btnCookies') closeWalletPopup();
  }
  const vp = $('vpnPopup');
  if (vp && !vp.classList.contains('hidden')) {
    if (!e.composedPath().includes(vp) && e.target.id !== 'btnProfileVpn') closeVpnPopup();
  }
});

let vpnPopupOpen = false;
function closeVpnPopup() {
  const vp = $('vpnPopup');
  if (vp) vp.classList.add('hidden');
  vpnPopupOpen = false;
  if (!walletPopupInstanceId && !actOpen) window.api.setRightPanel(0);
}
function formatRawVpnConfig(p) {
  if (!p) return '';
  const proto = String(p.protocol || 'wireguard').toLowerCase();
  if (proto === 'wireguard' && p.wireguard) {
    const wg = p.wireguard;
    const lines = [
      '[Interface]',
      'PrivateKey = ' + (wg.privateKey || ''),
      'Address = ' + (wg.address || '10.0.0.2/32'),
    ];
    if (wg.dns) lines.push('DNS = ' + wg.dns);
    lines.push('', '[Peer]', 'PublicKey = ' + (wg.publicKey || ''), 'AllowedIPs = ' + (wg.allowedIps || '0.0.0.0/0, ::/0'), 'Endpoint = ' + (wg.endpoint || ''));
    if (wg.presharedKey) lines.push('PresharedKey = ' + wg.presharedKey);
    return lines.join('\n');
  }
  if (proto === 'v2ray' && p.v2ray) return String(p.v2ray.config || '');
  if (proto === 'openvpn' && p.openvpn) return String(p.openvpn.config || '');
  if (proto === 'ikev2' && p.ikev2) return [p.ikev2.server, p.ikev2.username, p.ikev2.password].filter(Boolean).join(' | ');
  if (p.host && p.port) {
    const auth = p.username ? (p.username + ':' + (p.password || '') + '@') : '';
    return proto + '://' + auth + p.host + ':' + p.port;
  }
  return '';
}

function renderVpnPopup() {
  const vp = $('vpnPopup');
  const inst = activeInstance();
  if (!vp || !inst) return;
  const p = inst.proxy;
  const st = (ui.vpnStatus && ui.vpnStatus[inst.instanceId]) || (p && p.enabled ? 'connected' : 'off');
  const geo = ui.vpnGeo && ui.vpnGeo[inst.instanceId];
  const err = ui.vpnError && ui.vpnError[inst.instanceId];
  const isOn = !!(p && p.enabled);

  const statusColor = st === 'connected' ? '#3ecf8e' : (st === 'connecting' ? '#f5a623' : '#ff5d73');
  const statusLabel = st === 'connected' ? 'CONNECTED' : (st === 'connecting' ? 'CONNECTING...' : (st === 'blocked' ? 'BLOCKED (KILL SWITCH)' : (st === 'error' ? 'ERROR' : 'DISCONNECTED')));

  let infoHtml = '';
  if (p) {
    infoHtml =
      '<div class="vpn-popup-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
          '<span class="muted" style="font-size:11.5px">Protocol</span>' +
          '<b style="text-transform:uppercase;font-size:12px">' + esc(p.protocol || 'wireguard') + '</b>' +
        '</div>' +
        (geo ? (
          '<div style="font-size:12px;line-height:1.5">' +
            '<div><b>IP:</b> ' + esc(geo.ip) + '</div>' +
            '<div><b>Location:</b> ' + esc([geo.city, geo.countryCode].filter(Boolean).join(', ') || '-') + '</div>' +
            '<div><b>Timezone:</b> ' + esc(geo.timezone || '-') + '</div>' +
            '<div><b>Locale:</b> ' + esc(geo.locale || '-') + '</div>' +
            '<div><b>Latency:</b> ' + esc(geo.latencyMs || 0) + ' ms</div>' +
          '</div>'
        ) : (err ? '<div style="color:#ff6b81;font-size:11.5px;word-break:break-word">' + esc(err) + '</div>' : '<div class="muted" style="font-size:11.5px">No active tunnel info yet.</div>')) +
      '</div>';
  } else {
    infoHtml = '<div class="vpn-popup-card"><div class="muted" style="font-size:12px">No VPN configured for this profile yet.</div></div>';
  }

  const fp = inst.fingerprint;
  const fpEnabled = !!(fp && fp.enabled);
  const fpCardHtml =
    '<div class="vpn-popup-card" style="margin-top:10px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
        '<span class="muted" style="font-size:11.5px">Fingerprint</span>' +
        '<b style="font-size:11.5px;color:' + (fpEnabled ? '#3ecf8e' : 'var(--muted)') + '">' + (fpEnabled ? 'ACTIVE' : 'DEFAULT') + '</b>' +
      '</div>' +
      (fpEnabled ? (
        '<div style="font-size:11.5px;line-height:1.45;word-break:break-word">' +
          '<div><b>Browser:</b> ' + esc((fp.browser && fp.browser.engine) || 'Chrome') + ' · ' + esc((fp.browser && fp.browser.platform) || 'Win32') + '</div>' +
          '<div><b>Screen:</b> ' + esc((fp.screen && fp.screen.width) || 1920) + 'x' + esc((fp.screen && fp.screen.height) || 1080) + ' (' + esc((fp.screen && fp.screen.colorDepth) || 24) + '-bit)</div>' +
          '<div><b>Hardware:</b> ' + esc((fp.hardware && fp.hardware.hardwareConcurrency) || 12) + ' cores · ' + esc((fp.hardware && fp.hardware.deviceMemory) || '16') + ' GB</div>' +
          '<div><b>Canvas:</b> ' + esc((fp.canvas && fp.canvas.toDataURL) || '-') + ' [' + esc((fp.canvas && fp.canvas.getImageData) || '-') + ']</div>' +
          '<div><b>WebGL:</b> ' + esc((fp.webgl && fp.webgl.vendor) || '-') + ' (' + esc((fp.webgl && fp.webgl.extensions) || 40) + ' ext)</div>' +
          '<div><b>Audio / Math:</b> ' + esc(String((fp.audio && fp.audio.startRendering) || '-').slice(0, 9)) + ' · ' + esc((fp.math && fp.math.seed) || '-') + '</div>' +
          '<div><b>WebRTC / AdB:</b> ' + esc((fp.scripts && fp.scripts.webrtc) || 'masked') + ' / ' + esc((fp.scripts && fp.scripts.adblock) || 'disabled') + '</div>' +
        '</div>'
      ) : (
        '<div class="muted" style="font-size:11.5px">Using default Chromium fingerprint.</div>'
      )) +
    '</div>';

  vp.innerHTML =
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
      '<h4 style="margin:0;font-size:14px">Profile VPN</h4>' +
      '<button class="wnet-mini-btn" id="vpClose">&times;</button>' +
    '</div>' +
    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">' +
      '<span style="width:9px;height:9px;border-radius:50%;background:' + statusColor + ';display:inline-block"></span>' +
      '<b style="color:' + statusColor + ';font-size:12.5px">' + esc(statusLabel) + '</b>' +
    '</div>' +
    infoHtml +
    (p ? (
      isOn
        ? '<button class="vpn-popup-btn disconnect" id="vpToggleBtn">Turn VPN OFF</button>'
        : '<button class="vpn-popup-btn connect" id="vpToggleBtn">Turn VPN ON</button>'
    ) : '') +
    (p && isOn ? '<button class="vpn-popup-btn ghost" id="vpCheckBtn">Sync IP Fingerprint &amp; Test</button>' : '') +
    (p ? '<button class="vpn-popup-btn ghost" id="vpCopyConfigBtn">Copy Raw VPN Config</button>' : '') +
    '<button class="vpn-popup-btn ghost" id="vpEditBtn">Edit VPN / Protocol Settings</button>' +
    fpCardHtml +
    (fp && fp.enabled
      ? '<button class="vpn-popup-btn disconnect" id="vpToggleFpBtn">Turn Fingerprint OFF</button>'
      : '<button class="vpn-popup-btn connect" id="vpToggleFpBtn">Turn Fingerprint ON</button>') +
    '<button class="vpn-popup-btn ghost" id="vpEditFpBtn">Edit / Generate Fingerprint</button>' +
    '<p id="vpMsg" class="muted" style="font-size:11.5px;margin:8px 0 0"></p>';

  if ($('vpClose')) $('vpClose').onclick = (e) => { e.stopPropagation(); closeVpnPopup(); };
  if ($('vpToggleBtn')) $('vpToggleBtn').onclick = async (e) => {
    e.stopPropagation();
    $('vpToggleBtn').disabled = true;
    $('vpMsg').textContent = isOn ? 'Disconnecting...' : 'Connecting...';
    const res = await window.api.toggleProfileVpn(inst.instanceId);
    if (res && res.needsConfig) {
      closeVpnPopup();
      openProfileModal(inst.instanceId, 'proxy');
      return;
    }
    renderVpnPopup();
  };
  if ($('vpCheckBtn')) $('vpCheckBtn').onclick = async (e) => {
    e.stopPropagation();
    $('vpMsg').textContent = 'Checking IP & syncing TZ/Geo/Locale...';
    const res = await window.api.testProfileProxy(inst.instanceId);
    if (res && res.ok) {
      $('vpMsg').textContent = 'OK: ' + res.ip + ' (' + [res.city, res.country].filter(Boolean).join(', ') + ') · ' + (res.latencyMs || 0) + 'ms';
    } else {
      $('vpMsg').textContent = 'Failed: ' + ((res && res.error) || 'Connection error');
    }
  };
  if ($('vpCopyConfigBtn')) $('vpCopyConfigBtn').onclick = async (e) => {
    e.stopPropagation();
    const raw = formatRawVpnConfig(p);
    if (!raw) return;
    try {
      await navigator.clipboard.writeText(raw);
      $('vpCopyConfigBtn').textContent = 'Copied!';
      setTimeout(() => { if ($('vpCopyConfigBtn')) $('vpCopyConfigBtn').textContent = 'Copy Raw VPN Config'; }, 1200);
    } catch {}
  };
  if ($('vpEditBtn')) $('vpEditBtn').onclick = (e) => {
    e.stopPropagation();
    closeVpnPopup();
    openProfileModal(inst.instanceId, 'proxy');
  };
  if ($('vpEditFpBtn')) $('vpEditFpBtn').onclick = (e) => {
    e.stopPropagation();
    closeVpnPopup();
    openProfileModal(inst.instanceId, 'fingerprint');
  };
  if ($('vpToggleFpBtn')) $('vpToggleFpBtn').onclick = async (e) => {
    e.stopPropagation();
    $('vpToggleFpBtn').disabled = true;
    await window.api.toggleProfileFingerprint(inst.instanceId);
    renderVpnPopup();
  };
}

if ($('vpnPopup')) $('vpnPopup').onclick = (e) => e.stopPropagation();
if ($('btnWalletProfile')) $('btnWalletProfile').onclick = (e) => { e.stopPropagation(); closeVpnPopup(); toggleWalletPopup(); };
if ($('btnPasswords')) $('btnPasswords').onclick = (e) => { e.stopPropagation(); closeVpnPopup(); togglePasswordsPopup(); };
if ($('btnCookies')) $('btnCookies').onclick = (e) => { e.stopPropagation(); closeVpnPopup(); toggleCookiesPopup(); };
if ($('btnProfileVpn')) {
  $('btnProfileVpn').onclick = (e) => {
    e.stopPropagation();
    const vp = $('vpnPopup');
    if (!vp) return;
    if (!vp.classList.contains('hidden')) { closeVpnPopup(); return; }
    closeWalletPopup();
    if (actOpen) closeActivityPanel();
    vpnPopupOpen = true;
    vp.classList.remove('hidden');
    window.api.setRightPanel(320);
    renderVpnPopup();
  };
  $('btnProfileVpn').oncontextmenu = (e) => {
    e.preventDefault();
    closeVpnPopup();
    const inst = activeInstance();
    if (inst) openProfileModal(inst.instanceId, 'proxy');
  };
}

if (window.api.onPwSavePrompt) window.api.onPwSavePrompt((req) => {
  const title = req.isUpdate ? 'Update Saved Password?' : 'Save Password?';
  const body =
    '<h3>' + title + '</h3>' +
    '<p class="muted" style="font-size:11px;margin-top:0">Profile: ' + esc(req.profileLabel || '') + '</p>' +
    '<p>Site: <b>' + esc(req.origin) + '</b></p>' +
    '<p>Username: <b>' + esc(req.username || '(none)') + '</b></p>' +
    '<div style="display:flex;gap:8px;margin-top:12px">' +
      '<button class="primary" id="pwPromptSave" style="flex:1">Save</button>' +
      '<button class="ghost" id="pwPromptNever">Never for this site</button>' +
      '<button class="ghost" id="pwPromptDismiss">Not Now</button>' +
    '</div>';
  openModal(body);
  $('pwPromptSave').onclick = () => { window.api.pwSaveDecision(req.id, 'save'); closeModal(); };
  $('pwPromptNever').onclick = () => { window.api.pwSaveDecision(req.id, 'never'); closeModal(); };
  $('pwPromptDismiss').onclick = () => { window.api.pwSaveDecision(req.id, 'dismiss'); closeModal(); };
});

if (window.api.onWalletConfirmRequest) window.api.onWalletConfirmRequest((req) => {
  const tag = '<p class="muted" style="font-size:11px;margin-top:0">Profile: ' + esc(req.profileLabel || '') + '</p>';
  let body;
  if (req.kind === 'connect') {
    body = '<h3>Wallet Connection Request</h3>' + tag + '<p>Site <b>' + esc(req.origin) + '</b> wants to access this profile\'s wallet address.</p>';
  } else if (req.kind === 'add-chain') {
    body =
      '<h3>Add Network Request</h3>' + tag +
      '<p>Site <b>' + esc(req.origin) + '</b> wants to add and switch to a network:</p>' +
      '<p>Name: <b>' + esc(req.netName) + '</b> (Chain ID: ' + esc(req.chainId) + ')</p>' +
      '<p>Symbol: ' + esc(req.symbol || 'ETH') + '</p>' +
      '<p style="word-break:break-all">RPC: <code>' + esc(req.rpc || '') + '</code></p>';
  } else if (req.kind === 'switch-chain') {
    body =
      '<h3>Switch Network Request</h3>' + tag +
      '<p>Site <b>' + esc(req.origin) + '</b> wants to switch to <b>' + esc(req.netName) + '</b> (Chain ID: ' + esc(req.chainId) + ').</p>';
  } else if (req.kind === 'tx') {
    const hasData = req.data && req.data !== '0x';
    body =
      '<h3>Confirm Transaction</h3>' + tag +
      '<p>From: <b>' + esc(req.origin) + '</b></p>' +
      '<p>Network: ' + esc(req.netName) + '</p>' +
      '<p>To: <code class="addr">' + esc(req.to) + '</code></p>' +
      '<p>Value: ' + esc(req.valueFormatted || ('0 ' + (req.symbol || ''))) + '</p>' +
      (hasData ? '<p style="color:#f5a623">Contract Calldata: <code style="word-break:break-all">' + esc(String(req.data).slice(0, 120)) + (String(req.data).length > 120 ? '...' : '') + '</code></p>' : '') +
      '<p>Current Gas Price: ' + esc(req.gasPriceGwei) + ' gwei' + (req.overCap ? ' <b style="color:#ff6b6b">(Above your configured cap)</b>' : '') + '</p>';
  } else if (req.kind === 'sign') {
    body = '<h3>Confirm Message Signature</h3>' + tag + '<p>From: <b>' + esc(req.origin) + '</b></p><p style="word-break:break-all">' + esc(req.message || '') + '</p>';
  } else {
    const isPermit = /permit|order/i.test(req.primaryType || '');
    body =
      '<h3>Confirm Typed Data Signature</h3>' + tag +
      '<p>Site <b>' + esc(req.origin) + '</b> requests an EIP-712 signature.</p>' +
      (req.domainName ? '<p>Domain: <b>' + esc(req.domainName) + '</b></p>' : '') +
      (req.verifyingContract ? '<p>Contract: <code class="addr">' + esc(req.verifyingContract) + '</code></p>' : '') +
      (req.primaryType ? '<p>Type: <b' + (isPermit ? ' style="color:#f5a623"' : '') + '>' + esc(req.primaryType) + (isPermit ? ' (Token/Order Approval!)' : '') + '</b></p>' : '') +
      (req.messagePreview ? '<pre style="max-height:140px;overflow:auto;background:#0f1115;padding:6px;border-radius:6px;font-size:11px">' + esc(req.messagePreview) + '</pre>' : '');
  }
  activeWalletConfirmId = req.id;
  openModal(body + '<button class="primary" id="waApprove">Approve</button><button class="ghost" id="waReject">Reject</button>');
  $('waApprove').onclick = () => { activeWalletConfirmId = null; window.api.walletConfirmResponse(req.id, true); closeModal(); };
  $('waReject').onclick = () => { activeWalletConfirmId = null; window.api.walletConfirmResponse(req.id, false); closeModal(); };
});

if ($('btnAdd')) $('btnAdd').onclick = renderAddDrawer;
if ($('btnLock')) $('btnLock').onclick = () => {
  if (ui.lockEnabled) window.api.lockNow();
  else renderSettings('lock');
};
function openBackupModal() {
  let pickedFile = null;
  openModal(
    '<h3>Encrypted Full Backup &amp; Restore</h3>' +
    '<p class="muted" style="font-size:11.5px;margin-top:0">Exports all profiles, VPN configs, fingerprints, wallets, saved passwords, and site cookies into a single AES-256-GCM encrypted file.</p>' +
    '<div class="bcast-switch-row" style="flex-direction:column;align-items:stretch;gap:6px">' +
      '<b style="font-size:12.5px">Export Backup</b>' +
      '<input id="bkExpPass" type="password" placeholder="Backup Password (min 4 chars)" />' +
      '<input id="bkExpPass2" type="password" placeholder="Confirm Backup Password" />' +
      '<p id="bkExpErr" class="error" style="margin:0;font-size:11px"></p>' +
      '<button class="primary" id="bkExportBtn">Create Encrypted Backup</button>' +
    '</div>' +
    '<div class="bcast-switch-row" style="flex-direction:column;align-items:stretch;gap:6px">' +
      '<b style="font-size:12.5px">Import Backup</b>' +
      '<button class="ghost" id="bkPickBtn">Select .mmbackup File</button>' +
      '<div id="bkImpStep2" class="hidden">' +
        '<p id="bkFileName" class="muted" style="font-size:11px;margin:2px 0 6px;word-break:break-all"></p>' +
        '<input id="bkImpPass" type="password" placeholder="Enter Backup Password" />' +
        '<p id="bkImpErr" class="error" style="margin:0 0 6px;font-size:11px"></p>' +
        '<button class="primary" id="bkImportBtn">Restore &amp; Restart App</button>' +
      '</div>' +
    '</div>' +
    '<div style="display:flex;justify-content:flex-end;margin-top:6px"><button class="ghost" id="bkCloseBtn">Close</button></div>'
  );
  $('bkCloseBtn').onclick = closeModal;
  $('bkExportBtn').onclick = async () => {
    const p1 = $('bkExpPass').value;
    const p2 = $('bkExpPass2').value;
    if (p1.length < 4) { $('bkExpErr').textContent = 'Password must be at least 4 characters'; return; }
    if (p1 !== p2) { $('bkExpErr').textContent = 'Passwords do not match'; return; }
    $('bkExpErr').textContent = '';
    $('bkExportBtn').disabled = true;
    $('bkExportBtn').textContent = 'Encrypting & Exporting...';
    const res = await window.api.backupExport(p1);
    $('bkExportBtn').disabled = false;
    $('bkExportBtn').textContent = 'Create Encrypted Backup';
    if (!res || res.canceled) return;
    if (!res.ok) { $('bkExpErr').textContent = res.error || 'Export failed'; return; }
    alert('Encrypted backup saved (' + res.profileCount + ' profiles). Keep your password safe!');
  };
  $('bkPickBtn').onclick = async () => {
    const res = await window.api.backupImportPick();
    if (!res || res.canceled) return;
    if (!res.ok) { alert(res.error || 'Invalid backup file'); return; }
    pickedFile = res.filePath;
    $('bkFileName').textContent = pickedFile;
    $('bkImpStep2').classList.remove('hidden');
    $('bkImpPass').focus();
  };
  $('bkImportBtn').onclick = async () => {
    if (!pickedFile) return;
    const pw = $('bkImpPass').value;
    if (!pw) { $('bkImpErr').textContent = 'Enter backup password'; return; }
    $('bkImpErr').textContent = '';
    $('bkImportBtn').disabled = true;
    $('bkImportBtn').textContent = 'Decrypting & Restoring...';
    const res = await window.api.backupImportApply(pickedFile, pw);
    if (!res || !res.ok) {
      $('bkImportBtn').disabled = false;
      $('bkImportBtn').textContent = 'Restore & Restart App';
      $('bkImpErr').textContent = (res && res.error) || 'Restore failed';
    }
  };
}

if ($('btnSettings')) {
  let settingsHoldTimer = null;
  let settingsHoldFired = false;
  const clearHold = () => {
    if (settingsHoldTimer) { clearTimeout(settingsHoldTimer); settingsHoldTimer = null; }
  };
  $('btnSettings').addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    settingsHoldFired = false;
    clearHold();
    settingsHoldTimer = setTimeout(() => {
      settingsHoldTimer = null;
      settingsHoldFired = true;
      openBackupModal();
    }, 7000);
  });
  $('btnSettings').addEventListener('pointerup', clearHold);
  $('btnSettings').addEventListener('pointerleave', clearHold);
  $('btnSettings').addEventListener('pointercancel', clearHold);
  $('btnSettings').onclick = () => {
    if (settingsHoldFired) { settingsHoldFired = false; return; }
    renderSettings('gen');
  };
}

if ($('unlockBtn')) $('unlockBtn').onclick = async () => {
  const r = await window.api.unlock($('unlockInput').value);
  if (r.ok) { $('lockScreen').classList.add('hidden'); $('unlockInput').value = ''; $('unlockErr').textContent = ''; showView(); }
  else $('unlockErr').textContent = 'Incorrect password';
};
if ($('unlockInput')) $('unlockInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && $('unlockBtn')) $('unlockBtn').click();
});

window.api.onBoot((data) => {
  ui.version = data.version;
  if (data.needsLock) { hideView(); $('lockScreen').classList.remove('hidden'); }
});
window.api.onNeedLock(() => { hideView(); $('lockScreen').classList.remove('hidden'); });
if (window.api.onOpenSettings) window.api.onOpenSettings((tab) => renderSettings(tab || 'lock'));
window.api.onUi((data) => { ui = data; renderSidebar(); renderToolbar(); });
window.api.getUi().then((data) => { ui = data; renderSidebar(); renderToolbar(); });

if (window.api.onAskRename) {
  window.api.onAskRename((payload) => {
    if (payload.type === 'bookmark') askName('Rename Bookmark', payload.value, (n) => window.api.renameBookmark(payload.id, n));
    else if (payload.type === 'instance') askName('Rename Account', payload.value, (n) => window.api.renameInstance(payload.id, n));
    else askName('Rename Folder', payload.value, (n) => window.api.renameFolder(payload.id, n));
  });
}

if (window.api.onAskDelete) {
  window.api.onAskDelete((instanceId) => {
    const inst = (ui.instances || []).find((i) => i.instanceId === instanceId);
    const name = inst ? inst.label : 'this account';
    if (confirm('Delete "' + name + '"? Its session, data, and wallet will be permanently removed.')) {
      window.api.removeInstance(instanceId);
    }
  });
}

function openBroadcastUrlModal() {
  const list = ui.instances || [];
  const count = list.length;
  const vpnOn = list.filter((i) => i.proxy && i.proxy.enabled).length;
  const fpOn = list.filter((i) => i.fingerprint && i.fingerprint.enabled).length;
  const totalTabs = list.reduce((n, i) => n + ((i.tabs || []).length), 0);
  const mutedTabs = list.reduce((n, i) => n + (i.tabs || []).filter((t) => t.muted).length, 0);
  const allMuted = totalTabs > 0 && mutedTabs === totalTabs;
  openModal(
    '<h3>Open / Close URL in All Profiles</h3>' +
    '<p class="muted" style="font-size:12px;margin-bottom:10px">Paste a link or domain to open or close it simultaneously across all ' + count + ' profile' + (count === 1 ? '' : 's') + '.</p>' +
    '<input id="bcastUrl" dir="ltr" placeholder="https://example.com" />' +
    '<label style="display:flex;align-items:center;gap:6px;font-size:12px;margin:2px 0 8px;cursor:pointer">' +
      '<input id="bcastNewTab" type="checkbox" checked style="width:auto;margin:0" /> Open in a new tab on each profile' +
    '</label>' +
    '<div style="margin:6px 0 10px">' +
      '<div class="bcast-switch-row">' +
        '<div class="bcast-switch-info">' +
          '<span class="bcast-switch-title">All Profiles VPN</span>' +
          '<span class="bcast-switch-sub">' + vpnOn + ' of ' + count + ' active</span>' +
        '</div>' +
        '<label class="switch"><input type="checkbox" id="bcastToggleVpn" ' + (vpnOn > 0 ? 'checked' : '') + ' /><span class="slider"></span></label>' +
      '</div>' +
      '<div class="bcast-switch-row">' +
        '<div class="bcast-switch-info">' +
          '<span class="bcast-switch-title">All Profiles Fingerprint</span>' +
          '<span class="bcast-switch-sub">' + fpOn + ' of ' + count + ' active</span>' +
        '</div>' +
        '<label class="switch"><input type="checkbox" id="bcastToggleFp" ' + (fpOn > 0 ? 'checked' : '') + ' /><span class="slider"></span></label>' +
      '</div>' +
      '<div class="bcast-switch-row">' +
        '<div class="bcast-switch-info">' +
          '<span class="bcast-switch-title">Mute All Profiles</span>' +
          '<span class="bcast-switch-sub">' + mutedTabs + ' of ' + totalTabs + ' tabs muted</span>' +
        '</div>' +
        '<label class="switch"><input type="checkbox" id="bcastToggleMute" ' + (allMuted ? 'checked' : '') + ' /><span class="slider"></span></label>' +
      '</div>' +
    '</div>' +
    '<p id="bcastErr" class="error"></p>' +
    '<div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">' +
      '<button class="ghost" id="bcastCancel">Cancel</button>' +
      '<button class="ghost danger" id="bcastCloseAll">Close in All Profiles</button>' +
      '<button class="primary" id="bcastGo">Open in All Profiles</button>' +
    '</div>'
  );
  const inp = $('bcastUrl');
  const setBusy = (b) => {
    $('bcastGo').disabled = b;
    $('bcastCloseAll').disabled = b;
    $('bcastToggleVpn').disabled = b;
    $('bcastToggleFp').disabled = b;
    $('bcastToggleMute').disabled = b;
  };
  const submitOpen = async () => {
    const val = inp.value.trim();
    if (!val) { $('bcastErr').textContent = 'Please paste a URL'; return; }
    setBusy(true);
    const res = await window.api.openUrlAllProfiles(val, $('bcastNewTab').checked);
    setBusy(false);
    if (!res || !res.ok) { $('bcastErr').textContent = (res && res.error) || 'Failed to open URL'; return; }
    closeModal();
  };
  const submitClose = async () => {
    const val = inp.value.trim();
    if (!val) { $('bcastErr').textContent = 'Please paste a URL'; return; }
    setBusy(true);
    const res = await window.api.closeUrlAllProfiles(val);
    setBusy(false);
    if (!res || !res.ok) { $('bcastErr').textContent = (res && res.error) || 'Failed to close URL'; return; }
    closeModal();
  };
  $('bcastToggleVpn').onchange = async () => {
    const nextOn = $('bcastToggleVpn').checked;
    setBusy(true);
    const res = await window.api.setAllVpn(nextOn);
    setBusy(false);
    if (!res || !res.ok) { $('bcastErr').textContent = 'Failed to toggle VPN'; $('bcastToggleVpn').checked = !nextOn; return; }
    (ui.instances || []).forEach((i) => { if (i.proxy) i.proxy.enabled = nextOn; });
    openBroadcastUrlModal();
  };
  $('bcastToggleFp').onchange = async () => {
    const nextOn = $('bcastToggleFp').checked;
    setBusy(true);
    const res = await window.api.setAllFingerprint(nextOn);
    setBusy(false);
    if (!res || !res.ok) { $('bcastErr').textContent = 'Failed to toggle Fingerprint'; $('bcastToggleFp').checked = !nextOn; return; }
    (ui.instances || []).forEach((i) => { if (i.fingerprint) i.fingerprint.enabled = nextOn; });
    openBroadcastUrlModal();
  };
  $('bcastToggleMute').onchange = async () => {
    const nextMuted = $('bcastToggleMute').checked;
    setBusy(true);
    const res = await window.api.setAllMuted(nextMuted);
    setBusy(false);
    if (!res || !res.ok) { $('bcastErr').textContent = 'Failed to toggle Mute'; $('bcastToggleMute').checked = !nextMuted; return; }
    (ui.instances || []).forEach((i) => (i.tabs || []).forEach((t) => { t.muted = nextMuted; }));
    openBroadcastUrlModal();
  };
  $('bcastCancel').onclick = closeModal;
  $('bcastGo').onclick = submitOpen;
  $('bcastCloseAll').onclick = submitClose;
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submitOpen(); } };
  setTimeout(() => inp.focus(), 40);
}
if ($('btnBrand')) $('btnBrand').onclick = openBroadcastUrlModal;

function parseWindscribeInput(raw) {
  const txt = String(raw || '').replace(/[\u200B-\u200F\uFEFF]/g, '').replace(/\r\n/g, '\n').trim();
  if (!txt) return null;
  if (/\[Interface\]/i.test(txt) || /PrivateKey\s*[:=]/i.test(txt) || /PublicKey\s*[:=]/i.test(txt)) {
    const getIni = (re) => {
      const m = txt.match(re);
      return m ? m[1].trim() : '';
    };
    return {
      protocol: 'wireguard',
      wireguard: {
        privateKey: getIni(/^\s*PrivateKey\s*[:=]\s*(.+)$/im),
        address: getIni(/^\s*Address\s*[:=]\s*(.+)$/im) || '10.0.0.2/32',
        dns: getIni(/^\s*DNS\s*[:=]\s*(.+)$/im) || '10.255.255.3',
        mtu: getIni(/^\s*MTU\s*[:=]\s*(\d+)$/im),
        publicKey: getIni(/^\s*PublicKey\s*[:=]\s*(.+)$/im),
        presharedKey: getIni(/^\s*PresharedKey\s*[:=]\s*(.+)$/im),
        endpoint: getIni(/^\s*Endpoint\s*[:=]\s*(.+)$/im),
        allowedIps: getIni(/^\s*AllowedIPs\s*[:=]\s*(.+)$/im) || '0.0.0.0/0',
      },
    };
  }
  if (/^(vless|vmess|trojan|ss):\/\//i.test(txt) || (txt.startsWith('{') && txt.includes('outbounds'))) {
    return {
      protocol: 'v2ray',
      v2ray: { config: txt, dns: '1.1.1.1' },
    };
  }
  if (/\bremote\s+\S+/i.test(txt) && (/\bdev\s+tun/i.test(txt) || /\bclient\b/i.test(txt) || /<ca>/i.test(txt))) {
    return {
      protocol: 'openvpn',
      openvpn: { ovpnConfig: txt, username: '', password: '' },
    };
  }
  const urlMatch = txt.match(/^(socks5h?|https?|http):\/\/(?:([^:@\s]+):([^@\s]*)@)?([^:\s/]+):(\d{2,5})/i);
  if (urlMatch) {
    return {
      protocol: urlMatch[1].toLowerCase().startsWith('socks5') ? 'socks5' : urlMatch[1].toLowerCase(),
      username: decodeURIComponent(urlMatch[2] || ''),
      password: decodeURIComponent(urlMatch[3] || ''),
      host: urlMatch[4],
      port: Number(urlMatch[5]),
    };
  }
  const colonParts = txt.split(':');
  if (!/\s/.test(txt) && (colonParts.length === 2 || colonParts.length === 4) && /^\d{2,5}$/.test(colonParts[1])) {
    return {
      protocol: 'socks5',
      host: colonParts[0],
      port: Number(colonParts[1]),
      username: colonParts[2] || '',
      password: colonParts[3] || '',
    };
  }
  const getField = (re) => {
    const m = txt.match(re);
    return m ? m[1].trim() : '';
  };
  const host = getField(/(?:hostname|server|host|address)\s*[:=]\s*([^\s]+)/i);
  const portStr = getField(/(?:port)\s*[:=]\s*(\d{2,5})/i);
  const username = getField(/(?:username|user)\s*[:=]\s*([^\s]+)/i);
  const password = getField(/(?:password|pass)\s*[:=]\s*([^\s]+)/i);
  const protoRaw = getField(/(?:protocol|type)\s*[:=]\s*(socks5|https|http)/i).toLowerCase();
  if (host && portStr) {
    return {
      protocol: protoRaw || 'socks5',
      host,
      port: Number(portStr),
      username,
      password,
    };
  }
  return null;
}

function resizeIconFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const size = 128;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function openProfileModal(instanceId, activeTab) {
  const inst = (ui.instances || []).find((i) => i.instanceId === instanceId);
  if (!inst) return;
  let tab = activeTab || 'general';
  let draftLabel = inst.label || '';
  let draftColor = inst.color || '#7c5cff';
  let draftIcon = inst.customIcon ? { ...inst.customIcon } : null;
  let draftProxy = inst.proxy
    ? {
        ...inst.proxy,
        wireguard: inst.proxy.wireguard ? { ...inst.proxy.wireguard } : {},
        v2ray: inst.proxy.v2ray ? { ...inst.proxy.v2ray } : {},
        openvpn: inst.proxy.openvpn ? { ...inst.proxy.openvpn } : {},
        ikev2: inst.proxy.ikev2 ? { ...inst.proxy.ikev2 } : {},
      }
    : {
        enabled: false,
        killSwitch: true,
        autoMatchIp: true,
        autoReconnect: true,
        protocol: 'wireguard',
        host: '',
        port: '',
        username: '',
        password: '',
        wireguard: {},
        v2ray: {},
        openvpn: {},
        ikev2: {},
      };

  const defaultFpDraft = () => ({
    enabled: false,
    preset: 'chrome-131-win',
    canvas: { toDataURL: 'e1561ec7', getImageData: '0, 127, 255' },
    webgl: {
      vendor: 'Google Inc. (NVIDIA)',
      renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      extensions: 40,
    },
    audio: { startRendering: '35.749972093850374' },
    fonts: { measureText: '48 / 101' },
    browser: {
      headersUa: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      jsUa: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      engine: 'Chrome',
      platform: 'Win32',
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
    math: { seed: 'b7d84261' },
    scripts: { webrtc: 'masked', adblock: 'disabled' },
  });

  const mergeFpDraft = (src) => {
    const def = defaultFpDraft();
    if (!src) return def;
    return {
      ...def,
      ...src,
      canvas: { ...def.canvas, ...(src.canvas || {}) },
      webgl: { ...def.webgl, ...(src.webgl || {}) },
      audio: { ...def.audio, ...(src.audio || {}) },
      fonts: { ...def.fonts, ...(src.fonts || {}) },
      browser: { ...def.browser, ...(src.browser || {}) },
      screen: { ...def.screen, ...(src.screen || {}) },
      hardware: { ...def.hardware, ...(src.hardware || {}) },
      math: { ...def.math, ...(src.math || {}) },
      scripts: { ...def.scripts, ...(src.scripts || {}) },
    };
  };

  let draftFp = mergeFpDraft(inst.fingerprint);
  let draftStatusBanner = '';
  const presetIds = Object.keys(typeof ICONS === 'object' ? ICONS : {});

  const renderBody = () => {
    const iconType = draftIcon ? draftIcon.type : 'default';
    const presetHtml = presetIds.map((pid) => {
      const sel = iconType === 'preset' && draftIcon.appId === pid ? ' selected' : '';
      return '<button type="button" class="icon-preset-btn' + sel + '" data-pid="' + esc(pid) + '">' + iconSvg(pid) + '</button>';
    }).join('');

    const generalHtml =
      '<label style="font-size:12px">Profile Name</label>' +
      '<input id="pmLabel" value="' + esc(draftLabel) + '" />' +
      '<label style="font-size:12px">Badge Color</label>' +
      '<input id="pmColor" type="color" value="' + esc(draftColor) + '" style="height:40px;padding:4px" />' +
      '<label style="font-size:12px">Profile Icon</label>' +
      '<select id="pmIconType">' +
        '<option value="default"' + (iconType === 'default' ? ' selected' : '') + '>Default App Icon</option>' +
        '<option value="image"' + (iconType === 'image' ? ' selected' : '') + '>Custom Image (Upload)</option>' +
        '<option value="emoji"' + (iconType === 'emoji' ? ' selected' : '') + '>Emoji / Short Text</option>' +
        '<option value="preset"' + (iconType === 'preset' ? ' selected' : '') + '>Preset Icon</option>' +
      '</select>' +
      (iconType === 'image' ? (
        '<input id="pmIconFile" type="file" accept="image/*" style="padding:8px" />' +
        (draftIcon && draftIcon.dataUrl ? '<div style="margin:6px 0"><img src="' + esc(draftIcon.dataUrl) + '" style="width:46px;height:46px;border-radius:14px;object-fit:cover" /></div>' : '')
      ) : '') +
      (iconType === 'emoji' ? (
        '<input id="pmIconEmoji" maxlength="4" placeholder="e.g. \uD83D\uDE80 or A1" value="' + esc((draftIcon && draftIcon.value) || '') + '" />'
      ) : '') +
      (iconType === 'preset' ? (
        '<div class="icon-preset-grid">' + presetHtml + '</div>'
      ) : '');

    const proto = draftProxy.protocol || 'wireguard';
    const wg = draftProxy.wireguard || {};
    const v2 = draftProxy.v2ray || {};
    const ov = draftProxy.openvpn || {};
    const ike = draftProxy.ikev2 || {};
    const geo = ui.vpnGeo && ui.vpnGeo[instanceId];
    const rtStatus = (ui.vpnStatus && ui.vpnStatus[instanceId]) || 'off';
    const rtErr = ui.vpnError && ui.vpnError[instanceId];

    let protoFieldsHtml = '';
    if (proto === 'wireguard') {
      protoFieldsHtml =
        '<label style="font-size:11px">Interface PrivateKey</label>' +
        '<input id="pmWgPriv" dir="ltr" placeholder="Base64 PrivateKey" value="' + esc(wg.privateKey || '') + '" />' +
        '<label style="font-size:11px">Peer PublicKey</label>' +
        '<input id="pmWgPub" dir="ltr" placeholder="e.g. OP+TrNDSmURBIczsP9tOHC/wDcP4kG81RVfAQvelXgM=" value="' + esc(wg.publicKey || '') + '" />' +
        '<label style="font-size:11px">Peer Endpoint (host:port)</label>' +
        '<input id="pmWgEndpoint" dir="ltr" placeholder="e.g. 1.2.3.4:443 or host.whiskergalaxy.com:65142" value="' + esc(wg.endpoint || '') + '" />' +
        '<div class="wnet-gas-grid">' +
          '<div><label>Interface Address</label><input id="pmWgAddr" dir="ltr" placeholder="10.0.0.2/32" value="' + esc(wg.address || '') + '" /></div>' +
          '<div><label>DNS</label><input id="pmWgDns" dir="ltr" placeholder="10.255.255.3" value="' + esc(wg.dns || '') + '" /></div>' +
        '</div>' +
        '<label style="font-size:11px;margin-top:6px;display:block">PresharedKey (optional)</label>' +
        '<input id="pmWgPsk" dir="ltr" placeholder="Optional PresharedKey" value="' + esc(wg.presharedKey || '') + '" />';
    } else if (proto === 'v2ray') {
      protoFieldsHtml =
        '<label style="font-size:11px">V2Ray / Xray Link or JSON (vless://, vmess://, trojan://, ss://)</label>' +
        '<textarea id="pmV2Config" rows="4" dir="ltr" placeholder="vless://uuid@host:443?security=reality&...">' + esc(v2.config || '') + '</textarea>' +
        '<label style="font-size:11px">Tunnel DNS</label>' +
        '<input id="pmV2Dns" dir="ltr" placeholder="1.1.1.1" value="' + esc(v2.dns || '1.1.1.1') + '" />';
    } else if (proto === 'openvpn') {
      protoFieldsHtml =
        '<div class="leak-badge" style="color:#f5a623;border-color:rgba(245,166,35,.35);background:rgba(245,166,35,.08)">System-level tunnel: uses OpenVPN client (Wintun/TAP) when installed.</div>' +
        '<label style="font-size:11px">OpenVPN (.ovpn) Config</label>' +
        '<textarea id="pmOvpnConfig" rows="4" dir="ltr" placeholder="Paste .ovpn contents or load file above...">' + esc(ov.ovpnConfig || '') + '</textarea>' +
        '<div class="wnet-gas-grid">' +
          '<div><label>Username (optional)</label><input id="pmOvpnUser" dir="ltr" value="' + esc(ov.username || '') + '" /></div>' +
          '<div><label>Password (optional)</label><input id="pmOvpnPass" type="password" dir="ltr" value="' + esc(ov.password || '') + '" /></div>' +
        '</div>';
    } else if (proto === 'ikev2') {
      protoFieldsHtml =
        '<div class="leak-badge" style="color:#f5a623;border-color:rgba(245,166,35,.35);background:rgba(245,166,35,.08)">Windows Native IKEv2: connects via Windows VPN adapter.</div>' +
        '<label style="font-size:11px">IKEv2 Server Address</label>' +
        '<input id="pmIkeServer" dir="ltr" placeholder="e.g. nl-ikev2.windscribe.com" value="' + esc(ike.server || '') + '" />' +
        '<div class="wnet-gas-grid">' +
          '<div><label>Username</label><input id="pmIkeUser" dir="ltr" value="' + esc(ike.username || '') + '" /></div>' +
          '<div><label>Password</label><input id="pmIkePass" type="password" dir="ltr" value="' + esc(ike.password || '') + '" /></div>' +
        '</div>' +
        '<label style="display:flex;align-items:center;gap:8px;margin-top:6px;font-size:11.5px">' +
          '<input id="pmIkeSplit" type="checkbox" style="width:auto;margin:0" ' + (ike.splitTunnel ? 'checked' : '') + ' /> Split Tunneling (route only VPN subnet)' +
        '</label>';
    } else {
      protoFieldsHtml =
        '<div class="wnet-gas-grid">' +
          '<div><label>Host / Server</label><input id="pmProxyHost" dir="ltr" placeholder="socks-nl.windscribe.com" value="' + esc(draftProxy.host || '') + '" /></div>' +
          '<div><label>Port</label><input id="pmProxyPort" type="number" min="1" max="65535" placeholder="1080" value="' + esc(draftProxy.port || '') + '" /></div>' +
        '</div>' +
        '<div class="wnet-gas-grid" style="margin-top:6px">' +
          '<div><label>Username</label><input id="pmProxyUser" dir="ltr" value="' + esc(draftProxy.username || '') + '" /></div>' +
          '<div><label>Password</label><input id="pmProxyPass" type="password" dir="ltr" value="' + esc(draftProxy.password || '') + '" /></div>' +
        '</div>';
    }

    const liveBanner = geo
      ? '<div class="leak-badge">Connected: <b>' + esc(geo.ip) + '</b> (' + esc([geo.city, geo.countryCode].filter(Boolean).join(', ')) + ') · TZ: ' + esc(geo.timezone || '-') + ' · Locale: ' + esc(geo.locale || '-') + ' · ' + esc(geo.latencyMs || 0) + 'ms</div>'
      : (rtErr ? '<div class="leak-badge" style="color:#ff6b81;border-color:rgba(255,93,115,.4);background:rgba(255,93,115,.1)">Status (' + esc(rtStatus.toUpperCase()) + '): ' + esc(rtErr) + '</div>' : '');

    const proxyHtml =
      '<label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px">' +
        '<input id="pmProxyEn" type="checkbox" style="width:auto;margin:0" ' + (draftProxy.enabled ? 'checked' : '') + ' /> Enable VPN / Proxy for this profile' +
      '</label>' +
      '<label style="display:flex;align-items:center;gap:8px;margin-bottom:5px;font-size:12px;color:#8ee8bf">' +
        '<input id="pmKillSwitch" type="checkbox" style="width:auto;margin:0" ' + (draftProxy.killSwitch !== false ? 'checked' : '') + ' /> Ultra Kill Switch (zero-leak socket + DNS + request block)' +
      '</label>' +
      '<label style="display:flex;align-items:center;gap:8px;margin-bottom:5px;font-size:12px;color:#a8d5ff">' +
        '<input id="pmAutoMatch" type="checkbox" style="width:auto;margin:0" ' + (draftProxy.autoMatchIp !== false ? 'checked' : '') + ' /> Auto-Match IP (Timezone, Geo, DNS, Language/Keyboard, WebRTC)' +
      '</label>' +
      '<label style="display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px">' +
        '<input id="pmAutoReconnect" type="checkbox" style="width:auto;margin:0" ' + (draftProxy.autoReconnect ? 'checked' : '') + ' /> Auto-Reconnect if tunnel drops' +
      '</label>' +
      liveBanner +
      '<label style="font-size:11.5px">Quick Import (WireGuard .conf, vless/vmess/trojan/ss, .ovpn, socks5://)</label>' +
      '<textarea id="pmProxyPaste" rows="2" dir="ltr" placeholder="Paste any config or URI and click Parse Config..."></textarea>' +
      '<div style="display:flex;gap:6px;margin-bottom:8px">' +
        '<button type="button" class="ghost" id="pmParseBtn" style="flex:1;border:1px solid var(--line)">Parse Config</button>' +
        '<label class="ghost" style="flex:1;border:1px solid var(--line);text-align:center;padding:8px;border-radius:12px;cursor:pointer;font-size:12.5px">Load File (.conf/.ovpn)<input id="pmWgFile" type="file" accept=".conf,.ovpn,.txt,.json" style="display:none" /></label>' +
      '</div>' +
      '<label style="font-size:11px">Protocol</label>' +
      '<select id="pmProxyProto">' +
        '<option value="wireguard"' + (proto === 'wireguard' ? ' selected' : '') + '>WireGuard (Isolated Per-Profile)</option>' +
        '<option value="v2ray"' + (proto === 'v2ray' ? ' selected' : '') + '>V2Ray / Xray - VLESS, VMess, Trojan, SS (Isolated)</option>' +
        '<option value="socks5"' + (proto === 'socks5' ? ' selected' : '') + '>SOCKS5 Proxy (Isolated)</option>' +
        '<option value="https"' + (proto === 'https' ? ' selected' : '') + '>HTTPS Proxy (Isolated)</option>' +
        '<option value="http"' + (proto === 'http' ? ' selected' : '') + '>HTTP Proxy (Isolated)</option>' +
        '<option value="openvpn"' + (proto === 'openvpn' ? ' selected' : '') + '>OpenVPN (.ovpn - System Tunnel)</option>' +
        '<option value="ikev2"' + (proto === 'ikev2' ? ' selected' : '') + '>IKEv2 (Windows Native Tunnel)</option>' +
      '</select>' +
      protoFieldsHtml +
      '<div class="wnet-gas-grid" style="margin-top:6px">' +
        '<div><label>Timezone Override (blank = auto)</label><input id="pmCustomTz" dir="ltr" placeholder="Auto from VPN IP" value="' + esc(draftProxy.customTimezone || '') + '" /></div>' +
        '<div><label>Locale Override (blank = auto)</label><input id="pmCustomLoc" dir="ltr" placeholder="Auto from VPN IP" value="' + esc(draftProxy.customLocale || '') + '" /></div>' +
      '</div>' +
      '<div style="margin-top:8px;padding:9px 10px;border-radius:10px;border:1px solid var(--line);background:#12151c">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px">' +
          '<div style="font-size:11.5px;font-weight:600;color:#d6deeb">Active Fingerprint ' + (draftFp.enabled ? '<span style="color:#3ecf8e">(Enabled)</span>' : '<span class="muted">(Default)</span>') + '</div>' +
          '<div style="display:flex;gap:4px;flex-shrink:0">' +
            '<button type="button" class="ghost" id="pmProxyFpLinux" style="padding:4px 8px;font-size:10.5px;border:1px solid var(--line);color:#8ee8bf" title="Match Linux network stack to avoid OS mismatch">Match Linux</button>' +
            '<button type="button" class="ghost" id="pmProxyFpGen" style="padding:4px 8px;font-size:10.5px;border:1px solid var(--line)">Generate</button>' +
            '<button type="button" class="ghost" id="pmProxyFpEdit" style="padding:4px 8px;font-size:10.5px;border:1px solid var(--line)">Customize</button>' +
          '</div>' +
        '</div>' +
        '<div style="font-size:10.5px;line-height:1.45;color:var(--muted);display:grid;grid-template-columns:1fr 1fr;gap:3px 10px;word-break:break-word">' +
          '<div><b>Browser:</b> ' + esc((draftFp.browser && draftFp.browser.engine) || 'Chrome') + ' (' + esc((draftFp.browser && draftFp.browser.platform) || 'Win32') + ')</div>' +
          '<div><b>Screen:</b> ' + esc((draftFp.screen && draftFp.screen.width) || 1920) + 'x' + esc((draftFp.screen && draftFp.screen.height) || 1080) + ' (' + esc((draftFp.screen && draftFp.screen.colorDepth) || 24) + '-bit)</div>' +
          '<div><b>Canvas:</b> ' + esc((draftFp.canvas && draftFp.canvas.toDataURL) || '-') + ' [' + esc((draftFp.canvas && draftFp.canvas.getImageData) || '-') + ']</div>' +
          '<div><b>Hardware:</b> ' + esc((draftFp.hardware && draftFp.hardware.hardwareConcurrency) || 12) + ' cores · ' + esc((draftFp.hardware && draftFp.hardware.deviceMemory) || '16') + ' GB</div>' +
          '<div><b>Audio / Math:</b> ' + esc(String((draftFp.audio && draftFp.audio.startRendering) || '-').slice(0, 9)) + ' · ' + esc((draftFp.math && draftFp.math.seed) || '-') + '</div>' +
          '<div><b>WebRTC / AdB:</b> ' + esc((draftFp.scripts && draftFp.scripts.webrtc) || 'masked') + ' / ' + esc((draftFp.scripts && draftFp.scripts.adblock) || 'disabled') + '</div>' +
          '<div style="grid-column:1 / -1"><b>WebGL:</b> ' + esc((draftFp.webgl && draftFp.webgl.vendor) || '-') + ' · ' + esc((draftFp.webgl && draftFp.webgl.renderer) || '-') + ' (' + esc((draftFp.webgl && draftFp.webgl.extensions) || 40) + ' ext)</div>' +
          '<div style="grid-column:1 / -1"><b>User-Agent:</b> ' + esc((draftFp.browser && draftFp.browser.headersUa) || '-') + '</div>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="ghost" id="pmTestIp" style="width:100%;margin-top:10px;border:1px solid var(--line)">Connect, Sync IP Fingerprint &amp; Check Leak</button>' +
      '<p id="pmProxyStatus" class="muted" style="font-size:11.5px;margin:6px 0 0"></p>';

    const fp = draftFp;
    const fpHtml =
      '<label style="display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12.5px;color:#8ee8bf">' +
        '<input id="pmFpEn" type="checkbox" style="width:auto;margin:0" ' + (fp.enabled ? 'checked' : '') + ' /> Enable Custom Fingerprint (isolated per profile)' +
      '</label>' +
      '<div style="display:flex;gap:6px;margin-bottom:8px">' +
        '<select id="pmFpPreset" style="flex:1;margin:0">' +
          '<option value=""' + (!fp.preset ? ' selected' : '') + '>Random Windows Chrome/Edge (156)</option>' +
          '<option value="chrome-156-win"' + (fp.preset === 'chrome-156-win' ? ' selected' : '') + '>Chrome 156 (Windows 11 - Native Engine Match)</option>' +
          '<option value="chrome-156-linux"' + (fp.preset === 'chrome-156-linux' ? ' selected' : '') + '>Chrome 156 (Linux x86_64 - Match VPN Stack)</option>' +
          '<option value="chrome-156-mac"' + (fp.preset === 'chrome-156-mac' ? ' selected' : '') + '>Chrome 156 (macOS)</option>' +
          '<option value="edge-156-win"' + (fp.preset === 'edge-156-win' ? ' selected' : '') + '>Edge 156 (Windows 11)</option>' +
          '<option value="chrome-131-linux"' + (fp.preset === 'chrome-131-linux' ? ' selected' : '') + '>Chrome 131 (Linux x86_64 - Match VPN Stack)</option>' +
          '<option value="chrome-132-linux"' + (fp.preset === 'chrome-132-linux' ? ' selected' : '') + '>Chrome 132 (Linux x86_64 - Match VPN Stack)</option>' +
          '<option value="chrome-131-win"' + (fp.preset === 'chrome-131-win' ? ' selected' : '') + '>Chrome 131 (Windows 11)</option>' +
          '<option value="chrome-132-win"' + (fp.preset === 'chrome-132-win' ? ' selected' : '') + '>Chrome 132 (Windows 11)</option>' +
          '<option value="chrome-133-win"' + (fp.preset === 'chrome-133-win' ? ' selected' : '') + '>Chrome 133 (Windows 11)</option>' +
          '<option value="edge-131-win"' + (fp.preset === 'edge-131-win' ? ' selected' : '') + '>Edge 131 (Windows 11)</option>' +
          '<option value="chrome-131-mac"' + (fp.preset === 'chrome-131-mac' ? ' selected' : '') + '>Chrome 131 (macOS)</option>' +
          '<option value="firefox-133-win"' + (fp.preset === 'firefox-133-win' ? ' selected' : '') + '>Firefox 133 (Windows 11)</option>' +
        '</select>' +
        '<button type="button" class="primary" id="pmFpGenBtn" style="width:auto;margin:0;padding:7px 12px;font-size:12px;white-space:nowrap">Generate Random</button>' +
      '</div>' +
      '<div style="font-size:11px;font-weight:600;color:#a8d5ff;margin:6px 0 3px">Canvas</div>' +
      '<div class="wnet-gas-grid">' +
        '<div><label>toDataURL</label><input id="pmFpCanvasData" dir="ltr" value="' + esc(fp.canvas.toDataURL) + '" /></div>' +
        '<div><label>getImageData</label><input id="pmFpCanvasImg" dir="ltr" value="' + esc(fp.canvas.getImageData) + '" /></div>' +
      '</div>' +
      '<div style="font-size:11px;font-weight:600;color:#a8d5ff;margin:8px 0 3px">WebGL</div>' +
      '<div class="wnet-gas-grid">' +
        '<div><label>vendor</label><input id="pmFpGlVendor" dir="ltr" value="' + esc(fp.webgl.vendor) + '" /></div>' +
        '<div><label>extensions</label><input id="pmFpGlExt" type="number" min="1" max="80" value="' + esc(fp.webgl.extensions) + '" /></div>' +
      '</div>' +
      '<label style="font-size:10.5px;color:var(--muted);margin-top:4px;display:block">renderer</label>' +
      '<input id="pmFpGlRenderer" dir="ltr" style="font-size:11px;padding:6px 8px" value="' + esc(fp.webgl.renderer) + '" />' +
      '<div style="font-size:11px;font-weight:600;color:#a8d5ff;margin:6px 0 3px">Audio &amp; Fonts</div>' +
      '<div class="wnet-gas-grid">' +
        '<div><label>Audio startRendering</label><input id="pmFpAudio" dir="ltr" value="' + esc(fp.audio.startRendering) + '" /></div>' +
        '<div><label>Fonts measureText</label><input id="pmFpFonts" dir="ltr" value="' + esc(fp.fonts.measureText) + '" /></div>' +
      '</div>' +
      '<div style="font-size:11px;font-weight:600;color:#a8d5ff;margin:8px 0 3px">Browser</div>' +
      '<label style="font-size:10.5px;color:var(--muted);display:block">Headers User-Agent</label>' +
      '<input id="pmFpHdrUa" dir="ltr" style="font-size:11px;padding:6px 8px" value="' + esc(fp.browser.headersUa) + '" />' +
      '<label style="font-size:10.5px;color:var(--muted);display:block">JavaScript User-Agent</label>' +
      '<input id="pmFpJsUa" dir="ltr" style="font-size:11px;padding:6px 8px" value="' + esc(fp.browser.jsUa) + '" />' +
      '<div class="wnet-gas-grid">' +
        '<div><label>Browser Engine</label><select id="pmFpEngine" style="margin:0;padding:6px 8px;font-size:11.5px"><option value="Firefox"' + (fp.browser.engine === 'Firefox' ? ' selected' : '') + '>Firefox</option><option value="Chrome"' + (fp.browser.engine === 'Chrome' ? ' selected' : '') + '>Chrome</option><option value="Edge"' + (fp.browser.engine === 'Edge' ? ' selected' : '') + '>Edge</option></select></div>' +
        '<div><label>Platform</label><input id="pmFpPlatform" dir="ltr" value="' + esc(fp.browser.platform) + '" /></div>' +
      '</div>' +
      '<div style="font-size:11px;font-weight:600;color:#a8d5ff;margin:8px 0 3px">Screen &amp; Window</div>' +
      '<div class="wnet-gas-grid">' +
        '<div><label>width</label><input id="pmFpScrW" type="number" value="' + esc(fp.screen.width) + '" /></div>' +
        '<div><label>height</label><input id="pmFpScrH" type="number" value="' + esc(fp.screen.height) + '" /></div>' +
        '<div><label>availWidth</label><input id="pmFpAvailW" type="number" value="' + esc(fp.screen.availWidth) + '" /></div>' +
        '<div><label>availHeight</label><input id="pmFpAvailH" type="number" value="' + esc(fp.screen.availHeight) + '" /></div>' +
        '<div><label>colorDepth</label><input id="pmFpColorD" type="number" value="' + esc(fp.screen.colorDepth) + '" /></div>' +
        '<div><label>pixelDepth</label><input id="pmFpPixelD" type="number" value="' + esc(fp.screen.pixelDepth) + '" /></div>' +
        '<div><label>top / left</label><div style="display:flex;gap:4px"><input id="pmFpTop" type="number" value="' + esc(fp.screen.top) + '" /><input id="pmFpLeft" type="number" value="' + esc(fp.screen.left) + '" /></div></div>' +
        '<div><label>availTop / availLeft</label><div style="display:flex;gap:4px"><input id="pmFpAvailTop" type="number" value="' + esc(fp.screen.availTop) + '" /><input id="pmFpAvailLeft" type="number" value="' + esc(fp.screen.availLeft) + '" /></div></div>' +
        '<div><label>window width</label><input id="pmFpWinW" type="number" value="' + esc(fp.screen.windowWidth) + '" /></div>' +
        '<div><label>window height</label><input id="pmFpWinH" type="number" value="' + esc(fp.screen.windowHeight) + '" /></div>' +
      '</div>' +
      '<div style="font-size:11px;font-weight:600;color:#a8d5ff;margin:8px 0 3px">Hardware</div>' +
      '<div class="wnet-gas-grid">' +
        '<div><label>hardwareConcurrency</label><input id="pmFpCores" type="number" min="1" max="64" value="' + esc(fp.hardware.hardwareConcurrency) + '" /></div>' +
        '<div><label>deviceMemory</label><input id="pmFpMem" dir="ltr" value="' + esc(fp.hardware.deviceMemory) + '" /></div>' +
        '<div><label>maxTouchPoints</label><input id="pmFpTouch" type="number" min="0" max="20" value="' + esc(fp.hardware.maxTouchPoints) + '" /></div>' +
        '<div><label>architecture</label><input id="pmFpArch" dir="ltr" value="' + esc(fp.hardware.architecture) + '" /></div>' +
      '</div>' +
      '<div style="font-size:11px;font-weight:600;color:#a8d5ff;margin:8px 0 3px">Math &amp; Scripts</div>' +
      '<div class="wnet-gas-grid">' +
        '<div><label>Math</label><input id="pmFpMath" dir="ltr" value="' + esc(fp.math.seed) + '" /></div>' +
        '<div><label>WebRTC</label><select id="pmFpWebrtc" style="margin:0;padding:6px 8px;font-size:11.5px"><option value="enabled"' + (fp.scripts.webrtc === 'enabled' ? ' selected' : '') + '>Enabled</option><option value="masked"' + (fp.scripts.webrtc === 'masked' ? ' selected' : '') + '>Masked (No Leak)</option><option value="disabled"' + (fp.scripts.webrtc === 'disabled' ? ' selected' : '') + '>Disabled</option></select></div>' +
        '<div><label>AdBlock</label><select id="pmFpAdblock" style="margin:0;padding:6px 8px;font-size:11.5px"><option value="disabled"' + (fp.scripts.adblock === 'disabled' ? ' selected' : '') + '>Disabled</option><option value="enabled"' + (fp.scripts.adblock === 'enabled' ? ' selected' : '') + '>Enabled</option></select></div>' +
      '</div>';

    openModal(
      '<div class="profile-modal">' +
        '<h3 style="margin-top:0">Edit Profile</h3>' +
        '<div class="profile-tabs">' +
          '<button type="button" id="pmTabGen" class="' + (tab === 'general' ? 'active' : '') + '">Icon &amp; Name</button>' +
          '<button type="button" id="pmTabProxy" class="' + (tab === 'proxy' ? 'active' : '') + '">Windscribe / Proxy</button>' +
          '<button type="button" id="pmTabFp" class="' + (tab === 'fingerprint' ? 'active' : '') + '">Fingerprint</button>' +
        '</div>' +
        (tab === 'general' ? generalHtml : (tab === 'proxy' ? proxyHtml : fpHtml)) +
        (draftStatusBanner ? '<p style="color:#3ecf8e;font-size:12px;margin:6px 0 0">' + esc(draftStatusBanner) + '</p>' : '') +
        '<p id="pmErr" class="error"></p>' +
        '<button class="primary" id="pmSave">Save Changes</button>' +
        '<button class="ghost" id="pmCancel" style="width:100%;margin-top:6px">Cancel</button>' +
      '</div>'
    );

    const syncDraftFromDom = () => {
      if ($('pmLabel')) draftLabel = $('pmLabel').value;
      if ($('pmColor')) draftColor = $('pmColor').value;
      if ($('pmIconEmoji')) draftIcon = { type: 'emoji', value: $('pmIconEmoji').value.trim() };
      if ($('pmProxyEn')) {
        const proto = $('pmProxyProto').value;
        draftProxy = {
          ...draftProxy,
          enabled: $('pmProxyEn').checked,
          killSwitch: $('pmKillSwitch') ? $('pmKillSwitch').checked : true,
          autoMatchIp: $('pmAutoMatch') ? $('pmAutoMatch').checked : true,
          autoReconnect: $('pmAutoReconnect') ? $('pmAutoReconnect').checked : false,
          customTimezone: $('pmCustomTz') ? $('pmCustomTz').value.trim() : '',
          customLocale: $('pmCustomLoc') ? $('pmCustomLoc').value.trim() : '',
          protocol: proto,
        };
        if (proto === 'wireguard') {
          draftProxy.wireguard = {
            ...(draftProxy.wireguard || {}),
            privateKey: $('pmWgPriv') ? $('pmWgPriv').value.trim() : '',
            publicKey: $('pmWgPub') ? $('pmWgPub').value.trim() : '',
            endpoint: $('pmWgEndpoint') ? $('pmWgEndpoint').value.trim() : '',
            address: $('pmWgAddr') ? $('pmWgAddr').value.trim() : '',
            dns: $('pmWgDns') ? $('pmWgDns').value.trim() : '',
            presharedKey: $('pmWgPsk') ? $('pmWgPsk').value.trim() : '',
          };
        } else if (proto === 'v2ray') {
          draftProxy.v2ray = {
            ...(draftProxy.v2ray || {}),
            config: $('pmV2Config') ? $('pmV2Config').value.trim() : '',
            dns: $('pmV2Dns') ? $('pmV2Dns').value.trim() : '1.1.1.1',
          };
        } else if (proto === 'openvpn') {
          draftProxy.openvpn = {
            ...(draftProxy.openvpn || {}),
            ovpnConfig: $('pmOvpnConfig') ? $('pmOvpnConfig').value : '',
            username: $('pmOvpnUser') ? $('pmOvpnUser').value.trim() : '',
            password: $('pmOvpnPass') ? $('pmOvpnPass').value : '',
          };
        } else if (proto === 'ikev2') {
          draftProxy.ikev2 = {
            ...(draftProxy.ikev2 || {}),
            server: $('pmIkeServer') ? $('pmIkeServer').value.trim() : '',
            username: $('pmIkeUser') ? $('pmIkeUser').value.trim() : '',
            password: $('pmIkePass') ? $('pmIkePass').value : '',
            splitTunnel: $('pmIkeSplit') ? $('pmIkeSplit').checked : false,
          };
        } else {
          draftProxy.host = $('pmProxyHost') ? $('pmProxyHost').value.trim() : '';
          draftProxy.port = $('pmProxyPort') ? $('pmProxyPort').value.trim() : '';
          draftProxy.username = $('pmProxyUser') ? $('pmProxyUser').value : '';
          draftProxy.password = $('pmProxyPass') ? $('pmProxyPass').value : '';
        }
      }
      if ($('pmFpEn')) {
        draftFp = {
          enabled: $('pmFpEn').checked,
          preset: $('pmFpPreset') ? $('pmFpPreset').value : draftFp.preset,
          canvas: {
            toDataURL: $('pmFpCanvasData') ? $('pmFpCanvasData').value.trim() : draftFp.canvas.toDataURL,
            getImageData: $('pmFpCanvasImg') ? $('pmFpCanvasImg').value.trim() : draftFp.canvas.getImageData,
          },
          webgl: {
            vendor: $('pmFpGlVendor') ? $('pmFpGlVendor').value.trim() : draftFp.webgl.vendor,
            renderer: $('pmFpGlRenderer') ? $('pmFpGlRenderer').value.trim() : draftFp.webgl.renderer,
            extensions: Number($('pmFpGlExt') ? $('pmFpGlExt').value : draftFp.webgl.extensions) || 31,
          },
          audio: {
            startRendering: $('pmFpAudio') ? $('pmFpAudio').value.trim() : draftFp.audio.startRendering,
          },
          fonts: {
            measureText: $('pmFpFonts') ? $('pmFpFonts').value.trim() : draftFp.fonts.measureText,
          },
          browser: {
            headersUa: $('pmFpHdrUa') ? $('pmFpHdrUa').value.trim() : draftFp.browser.headersUa,
            jsUa: $('pmFpJsUa') ? $('pmFpJsUa').value.trim() : draftFp.browser.jsUa,
            engine: $('pmFpEngine') ? $('pmFpEngine').value : draftFp.browser.engine,
            platform: $('pmFpPlatform') ? $('pmFpPlatform').value.trim() : draftFp.browser.platform,
          },
          screen: {
            width: Number($('pmFpScrW') ? $('pmFpScrW').value : draftFp.screen.width) || 1920,
            height: Number($('pmFpScrH') ? $('pmFpScrH').value : draftFp.screen.height) || 1080,
            availWidth: Number($('pmFpAvailW') ? $('pmFpAvailW').value : draftFp.screen.availWidth) || 1920,
            availHeight: Number($('pmFpAvailH') ? $('pmFpAvailH').value : draftFp.screen.availHeight) || 1032,
            colorDepth: Number($('pmFpColorD') ? $('pmFpColorD').value : draftFp.screen.colorDepth) || 24,
            pixelDepth: Number($('pmFpPixelD') ? $('pmFpPixelD').value : draftFp.screen.pixelDepth) || 24,
            top: Number($('pmFpTop') ? $('pmFpTop').value : 0) || 0,
            left: Number($('pmFpLeft') ? $('pmFpLeft').value : 0) || 0,
            availTop: Number($('pmFpAvailTop') ? $('pmFpAvailTop').value : 0) || 0,
            availLeft: Number($('pmFpAvailLeft') ? $('pmFpAvailLeft').value : 0) || 0,
            windowWidth: Number($('pmFpWinW') ? $('pmFpWinW').value : draftFp.screen.windowWidth) || 1879,
            windowHeight: Number($('pmFpWinH') ? $('pmFpWinH').value : draftFp.screen.windowHeight) || 1032,
          },
          hardware: {
            hardwareConcurrency: Number($('pmFpCores') ? $('pmFpCores').value : draftFp.hardware.hardwareConcurrency) || 6,
            deviceMemory: $('pmFpMem') ? $('pmFpMem').value.trim() : draftFp.hardware.deviceMemory,
            maxTouchPoints: Number($('pmFpTouch') ? $('pmFpTouch').value : 0) || 0,
            architecture: $('pmFpArch') ? $('pmFpArch').value.trim() : draftFp.hardware.architecture,
          },
          math: {
            seed: $('pmFpMath') ? $('pmFpMath').value.trim() : draftFp.math.seed,
          },
          scripts: {
            webrtc: $('pmFpWebrtc') ? $('pmFpWebrtc').value : draftFp.scripts.webrtc,
            adblock: $('pmFpAdblock') ? $('pmFpAdblock').value : draftFp.scripts.adblock,
          },
        };
      }
    };

    $('pmTabGen').onclick = () => { syncDraftFromDom(); tab = 'general'; renderBody(); };
    $('pmTabProxy').onclick = () => { syncDraftFromDom(); tab = 'proxy'; renderBody(); };
    $('pmTabFp').onclick = () => { syncDraftFromDom(); tab = 'fingerprint'; renderBody(); };
    $('pmCancel').onclick = closeModal;

    if (tab === 'general') {
      $('pmIconType').onchange = () => {
        syncDraftFromDom();
        const t = $('pmIconType').value;
        if (t === 'default') draftIcon = null;
        else if (t === 'image') draftIcon = { type: 'image', dataUrl: (draftIcon && draftIcon.dataUrl) || '' };
        else if (t === 'emoji') draftIcon = { type: 'emoji', value: (draftIcon && draftIcon.value) || '\uD83D\uDE80' };
        else if (t === 'preset') draftIcon = { type: 'preset', appId: (draftIcon && draftIcon.appId) || inst.appId || 'custom' };
        renderBody();
      };
      if ($('pmIconFile')) {
        $('pmIconFile').onchange = async (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          try {
            draftIcon = { type: 'image', dataUrl: await resizeIconFileToDataUrl(f) };
            renderBody();
          } catch (err) {
            $('pmErr').textContent = err.message || 'Invalid image';
          }
        };
      }
      document.querySelectorAll('.icon-preset-btn').forEach((btn) => {
        btn.onclick = () => {
          syncDraftFromDom();
          draftIcon = { type: 'preset', appId: btn.dataset.pid };
          renderBody();
        };
      });
    } else if (tab === 'proxy') {
      if ($('pmProxyFpLinux')) {
        $('pmProxyFpLinux').onclick = async () => {
          syncDraftFromDom();
          const gen = await window.api.generateFingerprint('chrome-156-linux');
          if (gen) {
            draftFp = mergeFpDraft(gen);
            draftStatusBanner = 'Linux fingerprint generated (' + draftFp.browser.platform + ' · Canvas ' + draftFp.canvas.toDataURL + '). Click Save Changes.';
            renderBody();
          }
        };
      }
      if ($('pmProxyFpGen')) {
        $('pmProxyFpGen').onclick = async () => {
          syncDraftFromDom();
          const gen = await window.api.generateFingerprint();
          if (gen) {
            draftFp = mergeFpDraft(gen);
            draftStatusBanner = 'Generated new random fingerprint (' + draftFp.browser.engine + ' · Canvas ' + draftFp.canvas.toDataURL + '). Click Save Changes.';
            renderBody();
          }
        };
      }
      if ($('pmProxyFpEdit')) {
        $('pmProxyFpEdit').onclick = () => { syncDraftFromDom(); tab = 'fingerprint'; renderBody(); };
      }
      $('pmProxyProto').onchange = () => {
        syncDraftFromDom();
        draftProxy.protocol = $('pmProxyProto').value;
        renderBody();
      };
      const applyParsedConfig = (rawText) => {
        if (!String(rawText || '').trim()) {
          $('pmErr').textContent = 'Paste a config or link in the Quick Import box first.';
          return false;
        }
        const parsed = parseWindscribeInput(rawText);
        if (!parsed) { $('pmErr').textContent = 'Could not parse config. Check format or enter fields manually.'; return false; }
        draftProxy = { ...draftProxy, enabled: true, killSwitch: true, autoMatchIp: true, ...parsed };
        draftStatusBanner = 'Config parsed (' + String(parsed.protocol || '').toUpperCase() + '). Click Save Changes or Connect below.';
        renderBody();
        return true;
      };
      $('pmParseBtn').onclick = () => applyParsedConfig($('pmProxyPaste').value);
      if ($('pmProxyPaste')) {
        $('pmProxyPaste').addEventListener('paste', () => {
          setTimeout(() => {
            const val = $('pmProxyPaste') && $('pmProxyPaste').value;
            if (val && parseWindscribeInput(val)) applyParsedConfig(val);
          }, 20);
        });
      }
      if ($('pmWgPriv')) {
        $('pmWgPriv').addEventListener('paste', (e) => {
          const clip = (e.clipboardData && e.clipboardData.getData('text')) || '';
          if (/\[Interface\]/i.test(clip) || /PublicKey\s*[:=]/i.test(clip)) {
            e.preventDefault();
            applyParsedConfig(clip);
          }
        });
      }
      if ($('pmWgFile')) {
        $('pmWgFile').onchange = async (e) => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          applyParsedConfig(await f.text());
        };
      }
      $('pmTestIp').onclick = async () => {
        if ($('pmProxyPaste') && $('pmProxyPaste').value.trim()) {
          const parsed = parseWindscribeInput($('pmProxyPaste').value);
          if (parsed) draftProxy = { ...draftProxy, enabled: true, killSwitch: true, autoMatchIp: true, ...parsed };
          else syncDraftFromDom();
        } else {
          syncDraftFromDom();
        }
        if ($('pmProxyEn') && !$('pmProxyEn').checked) {
          $('pmProxyEn').checked = true;
          draftProxy.enabled = true;
        }
        $('pmErr').textContent = '';
        $('pmProxyStatus').textContent = 'Connecting, verifying tunnel, syncing TZ/Geo/Locale...';
        const saveRes = await window.api.updateProfile({ instanceId, proxy: draftProxy });
        if (!saveRes.ok) { $('pmErr').textContent = saveRes.error || 'Invalid proxy'; return; }
        const res = await window.api.testProfileProxy(instanceId);
        if (res.ok) {
          $('pmProxyStatus').textContent = (res.proxyEnabled ? 'VPN IP: ' : 'Direct IP: ') + res.ip + (res.country ? ' (' + [res.city, res.country].filter(Boolean).join(', ') + ')' : '') + (res.timezone ? ' · TZ: ' + res.timezone : '') + (res.locale ? ' · Locale: ' + res.locale : '') + (res.latencyMs ? ' · ' + res.latencyMs + 'ms' : '');
        } else {
          $('pmProxyStatus').textContent = 'Test failed: ' + (res.error || 'Check config/credentials');
        }
      };
    } else if (tab === 'fingerprint') {
      if ($('pmFpGenBtn')) {
        $('pmFpGenBtn').onclick = async () => {
          syncDraftFromDom();
          const preset = $('pmFpPreset') ? $('pmFpPreset').value : '';
          const gen = await window.api.generateFingerprint(preset || undefined);
          if (gen) {
            draftFp = mergeFpDraft(gen);
            draftStatusBanner = 'Random fingerprint generated (' + draftFp.browser.engine + ' · ' + draftFp.screen.width + 'x' + draftFp.screen.height + ').';
            renderBody();
          }
        };
      }
      if ($('pmFpPreset')) {
        $('pmFpPreset').onchange = async () => {
          const preset = $('pmFpPreset').value;
          if (!preset) return;
          const gen = await window.api.generateFingerprint(preset);
          if (gen) {
            draftFp = mergeFpDraft(gen);
            renderBody();
          }
        };
      }
    }

    $('pmSave').onclick = async () => {
      if ($('pmProxyPaste') && $('pmProxyPaste').value.trim()) {
        const parsed = parseWindscribeInput($('pmProxyPaste').value);
        if (parsed) draftProxy = { ...draftProxy, enabled: true, killSwitch: true, autoMatchIp: true, ...parsed };
        else syncDraftFromDom();
      } else {
        syncDraftFromDom();
      }
      const res = await window.api.updateProfile({
        instanceId,
        label: draftLabel,
        color: draftColor,
        customIcon: draftIcon,
        proxy: draftProxy,
        fingerprint: draftFp,
      });
      if (!res.ok) { $('pmErr').textContent = res.error || 'Failed to save profile'; return; }
      closeModal();
    };
  };

  renderBody();
}

if (window.api.onAskEditProfile) {
  window.api.onAskEditProfile((arg) => {
    if (typeof arg === 'string') openProfileModal(arg, 'general');
    else if (arg && arg.instanceId) openProfileModal(arg.instanceId, arg.tab || 'general');
  });
}

function showUpdateToast(data) {
  const bar = document.createElement('div');
  bar.className = 'update-toast';
  bar.innerHTML = '<span>Version ' + esc(data.latest) + ' is available</span><button class="primary" id="updNow">Update</button><button class="ghost" id="updLater">Later</button>';
  document.body.appendChild(bar);
  $('updLater').onclick = () => bar.remove();
  $('updNow').onclick = async () => {
    bar.innerHTML = '<span>Downloading and installing...</span>';
    const r = await window.api.applyUpdate();
    if (!r.ok) {
      bar.innerHTML = '<span>' + esc(r.error || 'Update failed') + '</span><button class="ghost" id="updClose">Close</button>';
      $('updClose').onclick = () => bar.remove();
    }
  };
}
if (window.api.onUpdateAvailable) window.api.onUpdateAvailable(showUpdateToast);

['mousemove', 'keydown', 'click'].forEach((ev) => {
  let last = 0;
  document.addEventListener(ev, () => {
    const now = Date.now();
    if (now - last > 10000) { last = now; window.api.ping(); }
  });
});

/* ======================= Bookmarks ======================= */
const liveNav = {};
let actBtnFor = null;

function currentPage() {
  const inst = activeInstance(); const tab = activeTabOf(inst);
  if (!inst || !tab) return null;
  const l = liveNav[inst.instanceId + '::' + tab.id];
  return { url: (l && l.url) || tab.url, title: (l && l.title) || tab.title };
}
function activeBookmarks() {
  const inst = activeInstance();
  return (inst && Array.isArray(inst.bookmarks)) ? inst.bookmarks : [];
}
function updateStar() {
  const btn = $('btnBookmark'); if (!btn) return;
  const pg = currentPage();
  const marked = !!(pg && activeBookmarks().some((b) => b.url === pg.url));
  btn.innerHTML = marked ? '&#9733;' : '&#9734;';
  btn.classList.toggle('starred', marked);
  btn.title = marked ? 'Remove bookmark (Ctrl+D)' : 'Add bookmark (Ctrl+D)';
}
function toggleCurrentBookmark() {
  const pg = currentPage();
  if (pg && /^https?:\/\//i.test(pg.url || '')) window.api.toggleBookmark(pg.title, pg.url);
}
function bmColor(str) {
  let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return 'hsl(' + h + ',55%,48%)';
}
function renderBookmarksBar() {
  const bar = $('bookmarksBar'); if (!bar) return;
  const show = !(ui.settings && ui.settings.showBookmarksBar === false);
  document.documentElement.style.setProperty('--toolbar-h', (show ? 112 : 78) + 'px');
  bar.classList.toggle('hidden', !show);
  if (!show) return;
  bar.innerHTML = '';
  const list = activeBookmarks();
  if (!list.length) {
    const h = document.createElement('span'); h.className = 'bm-hint';
    h.textContent = 'Click ☆ next to the address bar to bookmark a page (Ctrl+D)';
    bar.appendChild(h);
  }
  list.forEach((b) => {
    const chip = document.createElement('button'); chip.className = 'bm-chip'; chip.title = b.title + '\n' + b.url;
    let host = b.url; try { host = new URL(b.url).hostname.replace(/^www\./, ''); } catch {}
    const dot = document.createElement('span'); dot.className = 'bm-dot'; dot.style.background = bmColor(host);
    dot.textContent = (b.title || host).trim().charAt(0).toUpperCase();
    const name = document.createElement('span'); name.className = 'bm-name'; name.textContent = b.title;
    chip.append(dot, name);
    chip.onclick = (e) => window.api.openBookmark(b.url, e.ctrlKey || e.metaKey);
    chip.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); window.api.openBookmark(b.url, true); } };
    chip.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); window.api.bookmarkMenu(b.id); };
    bar.appendChild(chip);
  });
  bar.oncontextmenu = (e) => { e.preventDefault(); window.api.bookmarksBarMenu(); };
}
if ($('btnBookmark')) $('btnBookmark').onclick = toggleCurrentBookmark;
if (window.api.onShortcut) window.api.onShortcut((name) => {
  if (name === 'bookmark') toggleCurrentBookmark();
  else if (name === 'bookmarks-bar') window.api.toggleBookmarksBar();
});
document.addEventListener('keydown', (e) => {
  if (!e.ctrlKey) return;
  const k = e.key.toLowerCase();
  if (k === 'd' && !e.shiftKey) { e.preventDefault(); toggleCurrentBookmark(); }
  else if (k === 'b' && e.shiftKey) { e.preventDefault(); window.api.toggleBookmarksBar(); }
});

/* ======================= Per-tab audio ======================= */
if (window.api.onTabAudio) window.api.onTabAudio(({ instanceId, tabId, audible }) => {
  ui.audio = ui.audio || {};
  ui.audio[instanceId + '::' + tabId] = audible;
  renderSidebar();
  const inst = activeInstance();
  if (inst && inst.instanceId === instanceId) renderTabStrip();
});

/* ======================= Wallet activity side panel ======================= */
let actOpen = false;
let actList = [];
const ACT_DEFAULT_PCT = 0.2;
const KIND_LABEL = {
  tx: 'Transaction',
  sign: 'Message Sign',
  'sign-typed': 'Typed Data Sign',
  connect: 'Site Connect',
  'switch-chain': 'Switch Network',
  'add-chain': 'Add Network',
  rpc: 'RPC Request',
};
const STATUS_ICON = { ok: '\u2705', error: '\u274C', blocked: '\u26D4', rejected: '\u270B' };

function actPct() { const p = ui.settings && ui.settings.activityPanelPct; return (typeof p === 'number' && p > 0.08 && p < 0.6) ? p : ACT_DEFAULT_PCT; }
function applyActWidth(px) {
  px = Math.max(220, Math.min(px, Math.round(window.innerWidth * 0.6)));
  document.documentElement.style.setProperty('--act-w', px + 'px');
  return px;
}
const shortStr = (a, h, t) => (a && a.length > h + t + 1) ? a.slice(0, h) + '...' + a.slice(-t) : (a || '');
const hostOf = (o) => { try { return new URL(o).host; } catch { return o || ''; } };

function actItemEl(e) {
  const d = document.createElement('div'); d.className = 'act-item ' + (e.status || '');
  const row = document.createElement('div'); row.className = 'act-row';
  const kind = document.createElement('span'); kind.className = 'act-kind';
  kind.textContent = (STATUS_ICON[e.status] || '•') + ' ' + (KIND_LABEL[e.kind] || e.kind);
  if (e.auto) { const b = document.createElement('span'); b.className = 'act-badge'; b.textContent = 'Auto'; kind.appendChild(b); }
  const time = document.createElement('span'); time.className = 'act-time'; time.textContent = new Date(e.ts).toLocaleTimeString('en-GB');
  row.append(kind, time); d.appendChild(row);
  const meta = [];
  if (e.netName) meta.push(e.netName);
  if (e.value) meta.push(e.value);
  if (e.to) meta.push('To ' + shortStr(e.to, 6, 4));
  if (e.gasGwei) meta.push('Gas ' + e.gasGwei + ' gwei');
  if (e.kind === 'rpc' && e.method) meta.push(e.method);
  if (e.origin) meta.push(hostOf(e.origin));
  if (meta.length) { const m = document.createElement('div'); m.className = 'act-meta'; m.textContent = meta.join(' · '); d.appendChild(m); }
  if (e.message) { const m = document.createElement('div'); m.className = 'act-msg'; m.textContent = e.message; d.appendChild(m); }
  if (e.hash) {
    const h = document.createElement('div'); h.className = 'act-hash'; h.textContent = shortStr(e.hash, 12, 8); h.title = 'Click to copy tx hash\n' + e.hash;
    h.onclick = () => { try { navigator.clipboard.writeText(e.hash); h.textContent = 'Copied ✓'; setTimeout(() => { h.textContent = shortStr(e.hash, 12, 8); }, 1200); } catch {} };
    d.appendChild(h);
  }
  return d;
}
function renderActivityList() {
  const list = $('actList'); if (!list) return;
  const f = $('actFilter').value;
  let items = actList.slice().reverse();
  if (f === 'bad') items = items.filter((x) => x.status === 'error' || x.status === 'blocked');
  list.innerHTML = '';
  if (!items.length) {
    const em = document.createElement('div'); em.className = 'act-empty';
    em.textContent = f === 'bad' ? 'No errors recorded' : 'No activity yet.\nTransactions and signatures will appear here live.';
    list.appendChild(em); return;
  }
  items.forEach((e) => list.appendChild(actItemEl(e)));
}
async function loadActivityForActive() {
  const inst = activeInstance(); if (!inst) return;
  $('actProfile').textContent = inst.label || '';
  actList = (await window.api.walletGetActivity(inst.instanceId)) || [];
  renderActivityList();
}
async function openActivityPanel() {
  if (!activeInstance()) return;
  closeWalletPopup();
  actOpen = true;
  $('activityPanel').classList.remove('hidden');
  $('btnWalletActivity').classList.add('open'); $('btnWalletActivity').classList.remove('has-alert');
  window.api.setRightPanel(applyActWidth(Math.round(window.innerWidth * actPct())));
  await loadActivityForActive();
}
function closeActivityPanel() {
  if (!actOpen) return;
  actOpen = false;
  $('activityPanel').classList.add('hidden');
  $('btnWalletActivity').classList.remove('open');
  if (!$('walletPopup') || $('walletPopup').classList.contains('hidden')) {
    window.api.setRightPanel(0);
  }
}
async function refreshActivityButton() {
  const btn = $('btnWalletActivity'); if (!btn) return;
  const inst = activeInstance();
  if (!inst) { btn.classList.add('hidden'); closeActivityPanel(); return; }
  const st = await window.api.walletGetState(inst.instanceId);
  const cur = activeInstance();
  if (!cur || cur.instanceId !== inst.instanceId) return;
  const any = !!st.address && Object.values(st.autoSign || {}).some(Boolean);
  btn.classList.toggle('hidden', !any);
  if (!any) { btn.classList.remove('has-alert'); closeActivityPanel(); }
  else if (actOpen) loadActivityForActive();
}
if ($('btnWalletActivity')) $('btnWalletActivity').onclick = () => (actOpen ? closeActivityPanel() : openActivityPanel());
if ($('actClose')) $('actClose').onclick = closeActivityPanel;
if ($('actFilter')) $('actFilter').onchange = renderActivityList;
if ($('actClear')) $('actClear').onclick = async () => {
  const inst = activeInstance(); if (!inst) return;
  if (confirm('Clear activity log for this profile?')) { await window.api.walletClearActivity(inst.instanceId); actList = []; renderActivityList(); }
};
if (window.api.onWalletActivity) window.api.onWalletActivity(({ instanceId, entry }) => {
  const inst = activeInstance();
  if (!inst || inst.instanceId !== instanceId) return;
  if (actOpen) { actList.push(entry); if (actList.length > 200) actList.shift(); renderActivityList(); }
  else if (entry.status === 'error' || entry.status === 'blocked') { const b = $('btnWalletActivity'); if (b) b.classList.add('has-alert'); }
});
window.addEventListener('resize', () => { if (actOpen) window.api.setRightPanel(applyActWidth(Math.round(window.innerWidth * actPct()))); });

if ($('actResizer')) {
  const rz = $('actResizer');
  rz.addEventListener('mousedown', (e) => {
    e.preventDefault(); rz.classList.add('drag'); hideView();
    const move = (ev) => applyActWidth(window.innerWidth - ev.clientX);
    const up = () => {
      document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
      rz.classList.remove('drag');
      const px = parseInt(getComputedStyle($('activityPanel')).width, 10) || Math.round(window.innerWidth * ACT_DEFAULT_PCT);
      window.api.setRightPanel(px);
      window.api.saveSettings({ activityPanelPct: px / window.innerWidth });
      showView();
    };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  });
  rz.addEventListener('dblclick', () => {
    window.api.saveSettings({ activityPanelPct: ACT_DEFAULT_PCT });
    window.api.setRightPanel(applyActWidth(Math.round(window.innerWidth * ACT_DEFAULT_PCT)));
  });
}
