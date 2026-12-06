const path = require('path');
const fs = require('fs');
const { safeStorage } = require('electron');
const { ethers } = require('ethers');

const BUILTIN_NETWORKS = [
  // Mainnets
  { chainId: 1, name: 'Ethereum', rpc: 'https://eth.llamarpc.com', symbol: 'ETH', testnet: false, explorer: 'https://etherscan.io' },
  { chainId: 56, name: 'BNB Smart Chain', rpc: 'https://bsc-dataseed.binance.org', symbol: 'BNB', testnet: false, explorer: 'https://bscscan.com' },
  { chainId: 137, name: 'Polygon', rpc: 'https://polygon-rpc.com', symbol: 'POL', testnet: false, explorer: 'https://polygonscan.com' },
  { chainId: 42161, name: 'Arbitrum One', rpc: 'https://arb1.arbitrum.io/rpc', symbol: 'ETH', testnet: false, explorer: 'https://arbiscan.io' },
  { chainId: 10, name: 'Optimism', rpc: 'https://mainnet.optimism.io', symbol: 'ETH', testnet: false, explorer: 'https://optimistic.etherscan.io' },
  { chainId: 8453, name: 'Base', rpc: 'https://mainnet.base.org', symbol: 'ETH', testnet: false, explorer: 'https://basescan.org' },
  { chainId: 43114, name: 'Avalanche C-Chain', rpc: 'https://api.avax.network/ext/bc/C/rpc', symbol: 'AVAX', testnet: false, explorer: 'https://snowtrace.io' },
  { chainId: 59144, name: 'Linea', rpc: 'https://rpc.linea.build', symbol: 'ETH', testnet: false, explorer: 'https://lineascan.build' },
  { chainId: 534352, name: 'Scroll', rpc: 'https://rpc.scroll.io', symbol: 'ETH', testnet: false, explorer: 'https://scrollscan.com' },
  { chainId: 324, name: 'zkSync Era', rpc: 'https://mainnet.era.zksync.io', symbol: 'ETH', testnet: false, explorer: 'https://explorer.zksync.io' },
  { chainId: 81457, name: 'Blast', rpc: 'https://rpc.blast.io', symbol: 'ETH', testnet: false, explorer: 'https://blastscan.io' },
  { chainId: 5000, name: 'Mantle', rpc: 'https://rpc.mantle.xyz', symbol: 'MNT', testnet: false, explorer: 'https://mantlescan.xyz' },
  { chainId: 146, name: 'Sonic', rpc: 'https://rpc.soniclabs.com', symbol: 'S', testnet: false, explorer: 'https://sonicscan.org' },
  { chainId: 250, name: 'Fantom Opera', rpc: 'https://rpcapi.fantom.network', symbol: 'FTM', testnet: false, explorer: 'https://ftmscan.com' },
  { chainId: 100, name: 'Gnosis', rpc: 'https://rpc.gnosischain.com', symbol: 'xDAI', testnet: false, explorer: 'https://gnosisscan.io' },
  { chainId: 80094, name: 'Berachain', rpc: 'https://rpc.berachain.com', symbol: 'BERA', testnet: false, explorer: 'https://berascan.com' },
  { chainId: 57073, name: 'Ink', rpc: 'https://rpc-gel.inkonchain.com', symbol: 'ETH', testnet: false, explorer: 'https://explorer.inkonchain.com' },
  { chainId: 2741, name: 'Abstract', rpc: 'https://api.mainnet.abs.xyz', symbol: 'ETH', testnet: false, explorer: 'https://abscan.org' },
  { chainId: 143, name: 'Monad', rpc: 'https://rpc.monad.xyz', symbol: 'MON', testnet: false, explorer: 'https://monadvision.com' },
  { chainId: 130, name: 'Unichain', rpc: 'https://mainnet.unichain.org', symbol: 'ETH', testnet: false, explorer: 'https://uniscan.xyz' },
  // Testnets
  { chainId: 11155111, name: 'Sepolia (Testnet)', rpc: 'https://ethereum-sepolia-rpc.publicnode.com', symbol: 'ETH', testnet: true, explorer: 'https://sepolia.etherscan.io' },
  { chainId: 17000, name: 'Holesky (Testnet)', rpc: 'https://ethereum-holesky-rpc.publicnode.com', symbol: 'ETH', testnet: true, explorer: 'https://holesky.etherscan.io' },
  { chainId: 560048, name: 'Hoodi (Testnet)', rpc: 'https://ethereum-hoodi-rpc.publicnode.com', symbol: 'ETH', testnet: true, explorer: 'https://hoodi.etherscan.io' },
  { chainId: 97, name: 'BSC Testnet (Testnet)', rpc: 'https://data-seed-prebsc-1-s1.binance.org:8545', symbol: 'tBNB', testnet: true, explorer: 'https://testnet.bscscan.com' },
  { chainId: 80002, name: 'Polygon Amoy (Testnet)', rpc: 'https://rpc-amoy.polygon.technology', symbol: 'POL', testnet: true, explorer: 'https://amoy.polygonscan.com' },
  { chainId: 421614, name: 'Arbitrum Sepolia (Testnet)', rpc: 'https://sepolia-rollup.arbitrum.io/rpc', symbol: 'ETH', testnet: true, explorer: 'https://sepolia.arbiscan.io' },
  { chainId: 11155420, name: 'Optimism Sepolia (Testnet)', rpc: 'https://sepolia.optimism.io', symbol: 'ETH', testnet: true, explorer: 'https://sepolia-optimism.etherscan.io' },
  { chainId: 84532, name: 'Base Sepolia (Testnet)', rpc: 'https://sepolia.base.org', symbol: 'ETH', testnet: true, explorer: 'https://sepolia.basescan.org' },
  { chainId: 43113, name: 'Avalanche Fuji (Testnet)', rpc: 'https://api.avax-test.network/ext/bc/C/rpc', symbol: 'AVAX', testnet: true, explorer: 'https://testnet.snowtrace.io' },
  { chainId: 59141, name: 'Linea Sepolia (Testnet)', rpc: 'https://rpc.sepolia.linea.build', symbol: 'ETH', testnet: true, explorer: 'https://sepolia.lineascan.build' },
  { chainId: 534351, name: 'Scroll Sepolia (Testnet)', rpc: 'https://sepolia-rpc.scroll.io', symbol: 'ETH', testnet: true, explorer: 'https://sepolia.scrollscan.com' },
  { chainId: 300, name: 'zkSync Sepolia (Testnet)', rpc: 'https://sepolia.era.zksync.dev', symbol: 'ETH', testnet: true, explorer: 'https://sepolia.explorer.zksync.io' },
  { chainId: 763373, name: 'Ink Sepolia (Testnet)', rpc: 'https://rpc-gel-sepolia.inkonchain.com', symbol: 'ETH', testnet: true, explorer: 'https://explorer-sepolia.inkonchain.com' },
  { chainId: 10143, name: 'Monad Testnet (Testnet)', rpc: 'https://testnet-rpc.monad.xyz', symbol: 'MON', testnet: true, explorer: 'https://testnet.monadvision.com' },
  { chainId: 11124, name: 'Abstract Testnet (Testnet)', rpc: 'https://api.testnet.abs.xyz', symbol: 'ETH', testnet: true, explorer: 'https://sepolia.abscan.org' },
  { chainId: 1301, name: 'Unichain Sepolia (Testnet)', rpc: 'https://sepolia.unichain.org', symbol: 'ETH', testnet: true, explorer: 'https://sepolia.uniscan.xyz' },
  { chainId: 6342, name: 'MegaETH Testnet (Testnet)', rpc: 'https://carrot.megaeth.com/rpc', symbol: 'ETH', testnet: true, explorer: 'https://www.megaexplorer.xyz' },
];

function providerError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function isSafeRpcUrl(url) {
  try {
    const u = new URL(String(url || ''));
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch {
    return false;
  }
}

function isSafeHttpOrigin(origin) {
  try {
    const u = new URL(String(origin || ''));
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
  } catch {
    return false;
  }
}

const pendingConfirms = {};
function resolveConfirm(id, approved) {
  if (pendingConfirms[id]) {
    pendingConfirms[id](approved);
    delete pendingConfirms[id];
  }
}

function createWallet({ instanceId, getLabel, userDataPath, getMainWindow, broadcastToPages }) {
  const settingsPath = path.join(userDataPath, 'wallet-settings.json');
  const keyPath = path.join(userDataPath, 'wallet-key.enc');
  let signer = null;
  let settings = {
    chainId: 1,
    networks: [],
    hiddenNetworks: [],
    autoSign: {},
    gasCapGwei: null,
    gasByChain: {},
    approvedOrigins: [],
  };
  const providersCache = {};

  function loadSettings() {
    try {
      const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      settings = {
        chainId: raw.chainId || 1,
        networks: Array.isArray(raw.networks) ? raw.networks : [],
        hiddenNetworks: Array.isArray(raw.hiddenNetworks) ? raw.hiddenNetworks.map(Number).filter(Number.isFinite) : [],
        autoSign: raw.autoSign && typeof raw.autoSign === 'object' ? raw.autoSign : {},
        gasCapGwei: typeof raw.gasCapGwei === 'number' ? raw.gasCapGwei : null,
        gasByChain: raw.gasByChain && typeof raw.gasByChain === 'object' ? raw.gasByChain : {},
        approvedOrigins: Array.isArray(raw.approvedOrigins) ? raw.approvedOrigins : [],
      };
    } catch { /* keep defaults */ }
  }
  function saveSettings() {
    try { fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2)); } catch {}
  }

  function loadKey() {
    try {
      if (!fs.existsSync(keyPath) || !safeStorage.isEncryptionAvailable()) return null;
      const enc = fs.readFileSync(keyPath);
      const pk = safeStorage.decryptString(enc);
      signer = new ethers.Wallet(pk);
      return signer.address;
    } catch { return null; }
  }

  function allNetworks() {
    const customIds = new Set(settings.networks.map((n) => n.chainId));
    const builtins = BUILTIN_NETWORKS.filter(
      (n) => !settings.hiddenNetworks.includes(n.chainId) && !customIds.has(n.chainId)
    );
    return builtins.concat(settings.networks);
  }
  function getNetwork(chainId) { return allNetworks().find((n) => n.chainId === chainId); }

  function addNetwork(input) {
    const chainId = Number(input && input.chainId);
    const name = String((input && input.name) || '').trim().slice(0, 60);
    const rpc = String((input && input.rpc) || '').trim();
    const symbol = String((input && input.symbol) || 'ETH').trim().slice(0, 12) || 'ETH';
    const explorer = isSafeRpcUrl(input && input.explorer) ? String(input.explorer).trim() : '';
    const testnet = !!(input && input.testnet);
    if (!Number.isInteger(chainId) || chainId <= 0) return { ok: false, error: 'Invalid Chain ID' };
    if (!name) return { ok: false, error: 'Network name is required' };
    if (!isSafeRpcUrl(rpc)) return { ok: false, error: 'Valid HTTP/HTTPS RPC URL is required' };
    settings.hiddenNetworks = settings.hiddenNetworks.filter((id) => id !== chainId);
    const netObj = { chainId, name, rpc, symbol, testnet, explorer };
    const idx = settings.networks.findIndex((n) => n.chainId === chainId);
    if (idx >= 0) settings.networks[idx] = netObj;
    else settings.networks.push(netObj);
    delete providersCache[chainId];
    saveSettings();
    return { ok: true };
  }

  function updateNetwork(oldChainId, input) {
    const prevId = Number(oldChainId);
    const newChainId = Number(input && input.chainId);
    const name = String((input && input.name) || '').trim().slice(0, 60);
    const rpc = String((input && input.rpc) || '').trim();
    const symbol = String((input && input.symbol) || 'ETH').trim().slice(0, 12) || 'ETH';
    const explorerRaw = String((input && input.explorer) || '').trim();
    if (explorerRaw && !isSafeRpcUrl(explorerRaw)) return { ok: false, error: 'Invalid Explorer URL' };
    const explorer = explorerRaw ? explorerRaw : '';
    const testnet = !!(input && input.testnet);
    if (!Number.isInteger(newChainId) || newChainId <= 0) return { ok: false, error: 'Invalid Chain ID' };
    if (!name) return { ok: false, error: 'Network name is required' };
    if (!isSafeRpcUrl(rpc)) return { ok: false, error: 'Valid HTTP/HTTPS RPC URL is required' };
    if (prevId !== newChainId && getNetwork(newChainId)) {
      return { ok: false, error: 'Another network already uses Chain ID ' + newChainId };
    }
    if (Number.isInteger(prevId) && prevId > 0 && prevId !== newChainId) {
      settings.networks = settings.networks.filter((n) => n.chainId !== prevId);
      if (BUILTIN_NETWORKS.some((n) => n.chainId === prevId) && !settings.hiddenNetworks.includes(prevId)) {
        settings.hiddenNetworks.push(prevId);
      }
      if (settings.autoSign[prevId] !== undefined) {
        settings.autoSign[newChainId] = settings.autoSign[prevId];
        delete settings.autoSign[prevId];
      }
      if (settings.gasByChain[prevId] !== undefined) {
        settings.gasByChain[newChainId] = settings.gasByChain[prevId];
        delete settings.gasByChain[prevId];
      }
      delete providersCache[prevId];
      if (settings.chainId === prevId) {
        settings.chainId = newChainId;
        broadcastToPages('chainChanged', '0x' + newChainId.toString(16));
      }
    }
    settings.hiddenNetworks = settings.hiddenNetworks.filter((id) => id !== newChainId);
    const netObj = { chainId: newChainId, name, rpc, symbol, testnet, explorer };
    const idx = settings.networks.findIndex((n) => n.chainId === newChainId);
    if (idx >= 0) settings.networks[idx] = netObj;
    else settings.networks.push(netObj);
    delete providersCache[newChainId];
    saveSettings();
    return { ok: true };
  }

  function removeNetwork(chainId) {
    const cid = Number(chainId);
    const currentList = allNetworks();
    if (currentList.length <= 1) return { ok: false, error: 'Cannot remove the last network' };
    settings.networks = settings.networks.filter((n) => n.chainId !== cid);
    if (BUILTIN_NETWORKS.some((n) => n.chainId === cid) && !settings.hiddenNetworks.includes(cid)) {
      settings.hiddenNetworks.push(cid);
    }
    delete settings.autoSign[cid];
    delete settings.gasByChain[cid];
    delete providersCache[cid];
    if (settings.chainId === cid) {
      const remaining = allNetworks();
      if (remaining.length) {
        settings.chainId = remaining[0].chainId;
        broadcastToPages('chainChanged', '0x' + settings.chainId.toString(16));
      }
    }
    saveSettings();
    return { ok: true };
  }

  function setNetworkGas(chainId, gasConfig) {
    const cid = Number(chainId);
    if (!Number.isInteger(cid) || cid <= 0) return;
    const cleanNum = (v) => {
      if (v === '' || v === null || v === undefined) return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const next = {
      gasCapGwei: cleanNum(gasConfig && gasConfig.gasCapGwei),
      maxFeeGwei: cleanNum(gasConfig && gasConfig.maxFeeGwei),
      priorityFeeGwei: cleanNum(gasConfig && gasConfig.priorityFeeGwei),
      gasLimit: cleanNum(gasConfig && gasConfig.gasLimit),
    };
    if (next.gasCapGwei === null && next.maxFeeGwei === null && next.priorityFeeGwei === null && next.gasLimit === null) {
      delete settings.gasByChain[cid];
    } else {
      settings.gasByChain[cid] = next;
    }
    saveSettings();
  }
  function getProvider(chainId) {
    if (providersCache[chainId]) return providersCache[chainId];
    const net = getNetwork(chainId);
    if (!net) throw providerError(4902, 'Unknown network');
    const p = new ethers.JsonRpcProvider(net.rpc, chainId);
    providersCache[chainId] = p;
    return p;
  }

  function importPrivateKey(pk) {
    const clean = String(pk || '').trim();
    const w = new ethers.Wallet(clean);
    if (!safeStorage.isEncryptionAvailable()) throw new Error('System secure encryption is unavailable; cannot save key');
    const enc = safeStorage.encryptString(clean);
    fs.writeFileSync(keyPath, enc);
    signer = w;
    broadcastToPages('accountsChanged', [w.address]);
    return w.address;
  }

  function removeWallet() {
    try { fs.unlinkSync(keyPath); } catch {}
    signer = null;
    settings.approvedOrigins = [];
    saveSettings();
    broadcastToPages('accountsChanged', []);
  }

  function openConfirm(payload) {
    return new Promise((resolve) => {
      const id = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      pendingConfirms[id] = resolve;
      const mw = getMainWindow();
      if (mw && !mw.isDestroyed()) {
        mw.webContents.send('wallet-confirm-request', {
          id,
          instanceId,
          profileLabel: getLabel ? getLabel() : instanceId,
          ...payload,
        });
      } else {
        delete pendingConfirms[id];
        resolve(false);
      }
    });
  }

  const activityPath = path.join(userDataPath, 'wallet-activity.json');
  let activity = [];
  try {
    const a = JSON.parse(fs.readFileSync(activityPath, 'utf-8'));
    if (Array.isArray(a)) activity = a.slice(-200);
  } catch {}
  const trunc = (m) => String(m || '').slice(0, 300);

  function logActivity(entry) {
    const e = { id: Date.now() + '-' + Math.random().toString(36).slice(2, 6), ts: Date.now(), ...entry };
    activity.push(e);
    if (activity.length > 200) activity = activity.slice(-200);
    try { fs.writeFileSync(activityPath, JSON.stringify(activity)); } catch {}
    const mw = getMainWindow();
    if (mw && !mw.isDestroyed()) mw.webContents.send('wallet-activity', { instanceId, entry: e });
    return e;
  }

  function failLog(err, entry) {
    logActivity({
      status: err.code === 4001 ? 'rejected' : (err.blocked ? 'blocked' : 'error'),
      ...entry,
      message: trunc(err.shortMessage || err.message),
    });
    err._logged = true;
    return err;
  }

  const KIND = {
    eth_requestAccounts: 'connect',
    wallet_switchEthereumChain: 'switch-chain',
    wallet_addEthereumChain: 'add-chain',
    eth_sendTransaction: 'tx',
    personal_sign: 'sign',
    eth_signTypedData_v4: 'sign-typed',
  };
  const fmtValue = (v, net) => {
    try { return ethers.formatEther(BigInt(v || '0x0')) + ' ' + (net ? net.symbol : ''); } catch { return ''; }
  };

  async function handleRequest(req) {
    try { return await handleRequestInner(req); }
    catch (err) {
      if (!err._logged) {
        logActivity({
          kind: KIND[req.method] || 'rpc',
          method: req.method,
          status: err.code === 4001 ? 'rejected' : 'error',
          origin: req.origin,
          message: trunc(err.shortMessage || err.message),
        });
      }
      throw err;
    }
  }

  async function handleRequestInner({ origin, method, params }) {
    params = params || [];
    const requireApprovedOrigin = () => {
      if (!isSafeHttpOrigin(origin)) throw providerError(4100, 'Untrusted origin');
      if (!settings.approvedOrigins.includes(origin)) {
        throw providerError(4100, 'Site is not connected — call eth_requestAccounts first');
      }
    };
    switch (method) {
      case 'eth_chainId': return '0x' + settings.chainId.toString(16);
      case 'net_version': return String(settings.chainId);
      case 'eth_accounts': return signer && isSafeHttpOrigin(origin) && settings.approvedOrigins.includes(origin) ? [signer.address] : [];
      case 'eth_requestAccounts': {
        if (!isSafeHttpOrigin(origin)) throw providerError(4100, 'Untrusted origin');
        if (!signer) throw providerError(4100, 'No wallet connected — import a private key in wallet settings');
        if (!settings.approvedOrigins.includes(origin)) {
          const ok = await openConfirm({ kind: 'connect', origin });
          if (!ok) throw failLog(providerError(4001, 'User rejected connection request'), { kind: 'connect', origin });
          settings.approvedOrigins.push(origin);
          saveSettings();
          logActivity({ kind: 'connect', status: 'ok', origin });
        }
        return [signer.address];
      }
      case 'wallet_switchEthereumChain': {
        if (!isSafeHttpOrigin(origin)) throw providerError(4100, 'Untrusted origin');
        const chainId = parseInt(params[0] && params[0].chainId, 16);
        const net = getNetwork(chainId);
        if (!Number.isFinite(chainId) || !net) throw providerError(4902, 'This network has not been added yet');
        if (!settings.approvedOrigins.includes(origin)) {
          const ok = await openConfirm({ kind: 'switch-chain', origin, chainId, netName: net.name });
          if (!ok) throw failLog(providerError(4001, 'User rejected network switch'), { kind: 'switch-chain', origin });
        }
        settings.chainId = chainId;
        saveSettings();
        broadcastToPages('chainChanged', '0x' + chainId.toString(16));
        logActivity({ kind: 'switch-chain', status: 'ok', origin, netName: net.name || String(chainId) });
        return null;
      }
      case 'wallet_addEthereumChain': {
        if (!isSafeHttpOrigin(origin)) throw providerError(4100, 'Untrusted origin');
        const p = params[0] || {};
        const chainId = parseInt(p.chainId, 16);
        if (!Number.isFinite(chainId) || chainId <= 0) throw providerError(-32602, 'Invalid chainId');
        if (!getNetwork(chainId)) {
          const rpc = (p.rpcUrls || []).find((u) => isSafeRpcUrl(u));
          if (!rpc) throw providerError(-32602, 'No valid HTTP/HTTPS RPC URL provided');
          const explorer = (p.blockExplorerUrls || []).find((u) => isSafeRpcUrl(u)) || '';
          const name = String(p.chainName || ('Chain ' + chainId)).slice(0, 60);
          const symbol = String((p.nativeCurrency && p.nativeCurrency.symbol) || 'ETH').slice(0, 12);
          const ok = await openConfirm({ kind: 'add-chain', origin, chainId, netName: name, rpc, symbol, explorer });
          if (!ok) throw failLog(providerError(4001, 'User rejected adding network'), { kind: 'add-chain', origin });
          settings.networks.push({
            chainId,
            name,
            rpc,
            symbol,
            testnet: false,
            explorer,
          });
          saveSettings();
        } else if (!settings.approvedOrigins.includes(origin)) {
          const net = getNetwork(chainId);
          const ok = await openConfirm({ kind: 'switch-chain', origin, chainId, netName: net.name });
          if (!ok) throw failLog(providerError(4001, 'User rejected network switch'), { kind: 'switch-chain', origin });
        }
        settings.chainId = chainId;
        saveSettings();
        broadcastToPages('chainChanged', '0x' + chainId.toString(16));
        logActivity({ kind: 'add-chain', status: 'ok', origin, netName: (getNetwork(chainId) || {}).name || String(chainId) });
        return null;
      }
      case 'eth_sign': {
        throw providerError(4200, 'eth_sign is disabled for security');
      }
      case 'eth_sendTransaction': {
        if (!signer) throw providerError(4100, 'No wallet connected');
        requireApprovedOrigin();
        const tx = params[0] || {};
        const chainId = settings.chainId;
        const net = getNetwork(chainId);
        const valueFormatted = fmtValue(tx.value, net);
        const base = { kind: 'tx', origin, chainId, netName: net ? net.name : String(chainId), to: tx.to || '', value: valueFormatted };
        let auto = false;
        try {
          const provider = getProvider(chainId);
          const connected = signer.connect(provider);
          const feeData = await provider.getFeeData();
          const gasPriceWei = feeData.maxFeePerGas || feeData.gasPrice || 0n;
          const gasPriceGwei = Number(ethers.formatUnits(gasPriceWei, 'gwei'));
          const netGas = (settings.gasByChain && settings.gasByChain[chainId]) || {};
          const cap = (netGas.gasCapGwei != null && netGas.gasCapGwei > 0) ? netGas.gasCapGwei : settings.gasCapGwei;
          const overCap = !!cap && gasPriceGwei > cap;
          auto = !!settings.autoSign[chainId];
          if (auto && overCap) {
            const e = providerError(-32000, 'Current gas price (' + gasPriceGwei.toFixed(1) + ' gwei) exceeds your configured cap — transaction blocked');
            e.blocked = true;
            throw e;
          }
          if (!auto) {
            const approved = await openConfirm({
              kind: 'tx',
              origin,
              chainId,
              netName: base.netName,
              symbol: net ? net.symbol : '',
              to: tx.to || '',
              valueFormatted,
              valueWei: tx.value || '0x0',
              data: tx.data || '0x',
              gasPriceGwei: gasPriceGwei.toFixed(2),
              overCap,
            });
            if (!approved) throw providerError(4001, 'User rejected transaction');
          }
          const txReq = {
            to: tx.to,
            value: tx.value ? BigInt(tx.value) : 0n,
            data: tx.data || '0x',
            gasLimit: (netGas.gasLimit && netGas.gasLimit > 0) ? BigInt(Math.floor(netGas.gasLimit)) : (tx.gas ? BigInt(tx.gas) : undefined),
          };
          if (netGas.maxFeeGwei != null && netGas.maxFeeGwei > 0) {
            const maxFeeWei = ethers.parseUnits(String(netGas.maxFeeGwei), 'gwei');
            if (feeData.maxFeePerGas != null) {
              txReq.maxFeePerGas = maxFeeWei;
              if (netGas.priorityFeeGwei != null && netGas.priorityFeeGwei >= 0) {
                txReq.maxPriorityFeePerGas = ethers.parseUnits(String(netGas.priorityFeeGwei), 'gwei');
              }
            } else {
              txReq.gasPrice = maxFeeWei;
            }
          }
          const sent = await connected.sendTransaction(txReq);
          logActivity({ ...base, auto, status: 'ok', hash: sent.hash, gasGwei: gasPriceGwei.toFixed(2) });
          return sent.hash;
        } catch (err) {
          if (!err._logged) failLog(err, { ...base, auto });
          throw err;
        }
      }
      case 'personal_sign': {
        if (!signer) throw providerError(4100, 'No wallet connected');
        requireApprovedOrigin();
        const auto = !!settings.autoSign[settings.chainId];
        if (!auto) {
          let previewMsg = String(params[0] || '');
          if (/^0x[0-9a-fA-F]+$/.test(previewMsg)) {
            try { previewMsg = ethers.toUtf8String(previewMsg); } catch {}
          }
          const ok = await openConfirm({ kind: 'sign', origin, message: previewMsg.slice(0, 1200) });
          if (!ok) throw failLog(providerError(4001, 'Rejected'), { kind: 'sign', origin, auto });
        }
        const sig = await signer.signMessage(ethers.isBytesLike(params[0]) ? ethers.getBytes(params[0]) : params[0]);
        logActivity({ kind: 'sign', status: 'ok', auto, origin });
        return sig;
      }
      case 'eth_signTypedData_v4': {
        if (!signer) throw providerError(4100, 'No wallet connected');
        requireApprovedOrigin();
        let typed;
        try { typed = JSON.parse(params[1]); } catch { throw providerError(-32602, 'Invalid typed data JSON'); }
        if (!typed || typeof typed !== 'object' || !typed.domain || !typed.types || !typed.message) {
          throw providerError(-32602, 'Invalid EIP-712 typed data');
        }
        if (typed.domain.chainId != null && Number(typed.domain.chainId) !== settings.chainId) {
          throw providerError(-32602, 'Typed data chainId does not match active network');
        }
        const auto = !!settings.autoSign[settings.chainId];
        if (!auto) {
          let msgPreview = '';
          try { msgPreview = JSON.stringify(typed.message, null, 2).slice(0, 800); } catch {}
          const ok = await openConfirm({
            kind: 'sign-typed',
            origin,
            domainName: String(typed.domain.name || ''),
            verifyingContract: String(typed.domain.verifyingContract || ''),
            primaryType: String(typed.primaryType || ''),
            messagePreview: msgPreview,
          });
          if (!ok) throw failLog(providerError(4001, 'Rejected'), { kind: 'sign-typed', origin, auto });
        }
        const types = { ...typed.types };
        delete types.EIP712Domain;
        const sig = await signer.signTypedData(typed.domain, types, typed.message);
        logActivity({ kind: 'sign-typed', status: 'ok', auto, origin });
        return sig;
      }
      default: {
        const provider = getProvider(settings.chainId);
        return await provider.send(method, params);
      }
    }
  }

  loadSettings();
  loadKey();

  return {
    handleRequest,
    getActivity: () => activity,
    clearActivity: () => { activity = []; try { fs.writeFileSync(activityPath, '[]'); } catch {} },
    importPrivateKey,
    removeWallet,
    getAddress: () => (signer ? signer.address : null),
    getPublicState: () => ({
      address: signer ? signer.address : null,
      chainId: settings.chainId,
      networks: allNetworks(),
      autoSign: settings.autoSign,
      gasCapGwei: settings.gasCapGwei,
      gasByChain: settings.gasByChain,
    }),
    setChain: (chainId) => { if (getNetwork(chainId)) { settings.chainId = chainId; saveSettings(); broadcastToPages('chainChanged', '0x' + chainId.toString(16)); } },
    setAutoSign: (chainId, value) => { settings.autoSign[chainId] = !!value; saveSettings(); },
    setGasCap: (gwei) => { settings.gasCapGwei = (gwei === null || gwei === '' ? null : Number(gwei)); saveSettings(); },
    addNetwork,
    updateNetwork,
    removeNetwork,
    setNetworkGas,
    isTestnet: (chainId) => { const n = getNetwork(chainId); return !!(n && n.testnet); },
  };
}

module.exports = { createWallet, resolveConfirm, BUILTIN_NETWORKS };
