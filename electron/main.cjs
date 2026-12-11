const { app, BrowserWindow, session, shell, systemPreferences } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const PREFERRED_PORT = 47285;

let mainWindow = null;
let httpServer = null;

// Ensure importing bundled server.mjs does not auto-bind port 3000 before we configure paths
process.env.SNAPPY_EMBEDDED = '1';
process.env.SNAPPY_DESKTOP = '1';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

async function startEmbeddedServer() {
  const serverPath = path.join(__dirname, 'bundle', 'server.mjs');
  const distDir = path.join(__dirname, 'dist');
  const publicPresetsDir = path.join(distDir, 'presets');
  const userDataDir = app.getPath('userData');

  const mod = await import(pathToFileURL(serverPath).href);
  const startServer = mod.startServer;

  try {
    return await startServer({
      port: PREFERRED_PORT,
      host: '127.0.0.1',
      distDir,
      publicPresetsDir,
      userDataDir,
      isProd: true,
      isDesktop: true,
    });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      return await startServer({
        port: 0,
        host: '127.0.0.1',
        distDir,
        publicPresetsDir,
        userDataDir,
        isProd: true,
        isDesktop: true,
      });
    }
    throw err;
  }
}

async function createMainWindow(port) {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const appUrl = `http://127.0.0.1:${port}`;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 640,
    title: 'Snappy PhotoBooth',
    backgroundColor: '#07060a',
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
      return { action: 'allow' };
    }
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(appUrl);
}

app.whenReady().then(async () => {
  // Automatically allow camera/media and fullscreen permissions for booth live capture
  const allowedPermissions = new Set(['media', 'fullscreen', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return allowedPermissions.has(permission);
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.has(permission));
  });

  if (process.platform === 'darwin' && systemPreferences.askForMediaAccess) {
    try {
      await systemPreferences.askForMediaAccess('camera');
    } catch {
      // macOS prompt will still appear if needed
    }
  }

  const started = await startEmbeddedServer();
  httpServer = started.server;
  await createMainWindow(started.port);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && started?.port) {
      void createMainWindow(started.port);
    }
  });
});

app.on('before-quit', () => {
  if (httpServer) {
    try {
      httpServer.close();
    } catch {
      // Ignore close error
    }
    httpServer = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
