const { ipcMain, Menu } = require('electron');

module.exports = function attachNativeMenus(getCtx) {
  ipcMain.on('account-menu', (_e, instanceId) => {
    const { state, mainWindow, saveStateSoon, moveInstance, toggleProfileVpn } = getCtx();
    const inst = state.instances.find((i) => i.instanceId === instanceId);
    if (!inst || !mainWindow) return;
    const folderItems = (state.folders || []).map((f) => ({
      label: 'Move to ' + f.name,
      click: () => {
        state.folders.forEach((x) => { x.itemIds = (x.itemIds || []).filter((id) => id !== instanceId); });
        inst.folderId = f.id;
        if (!f.itemIds) f.itemIds = [];
        if (!f.itemIds.includes(instanceId)) f.itemIds.push(instanceId);
        if (saveStateSoon) saveStateSoon();
        getCtx().refresh();
      },
    }));
    const vpnOn = !!(inst.proxy && inst.proxy.enabled);
    Menu.buildFromTemplate([
      { label: inst.label, enabled: false },
      { type: 'separator' },
      { label: 'Edit Profile (Icon & VPN)...', click: () => mainWindow.webContents.send('ask-edit-profile', instanceId) },
      {
        label: vpnOn ? 'Turn VPN OFF' : 'Turn VPN ON',
        click: () => {
          if (inst.proxy && toggleProfileVpn) toggleProfileVpn(instanceId);
          else mainWindow.webContents.send('ask-edit-profile', { instanceId, tab: 'proxy' });
        },
      },
      { label: 'Rename', click: () => mainWindow.webContents.send('ask-rename', { type: 'instance', id: instanceId, value: inst.label }) },
      { type: 'separator' },
      { label: 'Move Up', click: () => { if (moveInstance) moveInstance(instanceId, -1); } },
      { label: 'Move Down', click: () => { if (moveInstance) moveInstance(instanceId, 1); } },
      { type: 'separator' },
      ...folderItems,
      {
        label: 'Remove from folder',
        visible: !!inst.folderId,
        click: () => {
          state.folders.forEach((x) => { x.itemIds = (x.itemIds || []).filter((id) => id !== instanceId); });
          inst.folderId = null;
          if (saveStateSoon) saveStateSoon();
          getCtx().refresh();
        },
      },
      { type: 'separator' },
      { label: 'Delete account', click: () => mainWindow.webContents.send('ask-delete', instanceId) },
    ]).popup({ window: mainWindow });
  });

  ipcMain.on('folder-menu', (_e, folderId) => {
    const { state, mainWindow, saveStateSoon } = getCtx();
    const f = (state.folders || []).find((x) => x.id === folderId);
    if (!f || !mainWindow) return;
    Menu.buildFromTemplate([
      { label: f.name, enabled: false },
      { label: 'Rename folder', click: () => mainWindow.webContents.send('ask-rename', { type: 'folder', id: folderId, value: f.name }) },
      {
        label: 'Delete folder',
        click: () => {
          state.instances.forEach((i) => { if (i.folderId === folderId) i.folderId = null; });
          state.folders = state.folders.filter((x) => x.id !== folderId);
          if (saveStateSoon) saveStateSoon();
          getCtx().refresh();
        },
      },
    ]).popup({ window: mainWindow });
  });
};
