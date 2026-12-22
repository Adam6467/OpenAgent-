const { app, BrowserWindow, shell } = require('electron');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');

let mainWindow = null;
let serverProcess = null;

function getFreePort(preferred = 3000) {
  return new Promise((resolve) => {
    const tryPort = (port) => {
      const tester = net
        .createServer()
        .once('error', () => resolve(0))
        .once('listening', () => {
          const addr = tester.address();
          const chosen = typeof addr === 'object' && addr ? addr.port : preferred;
          tester.close(() => resolve(chosen));
        })
        .listen(port, '127.0.0.1');
    };
    tryPort(preferred);
  }).then((p) => {
    if (p !== 0) return p;
    return new Promise((resolve, reject) => {
      const tester = net
        .createServer()
        .once('error', reject)
        .once('listening', () => {
          const addr = tester.address();
          const chosen = typeof addr === 'object' && addr ? addr.port : 3000;
          tester.close(() => resolve(chosen));
        })
        .listen(0, '127.0.0.1');
    });
  });
}

function resolveEnvFile() {
  const candidates = [
    path.join(path.dirname(process.execPath), '.env'),
    path.join(app.getPath('userData'), '.env'),
    path.join(app.getAppPath(), '.env'),
  ];
  return candidates.find((file) => fs.existsSync(file)) || '';
}

function waitForServer(url, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const ping = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error('OpenAgent local server did not start in time.'));
          return;
        }
        setTimeout(ping, 200);
      });
      req.setTimeout(1000, () => {
        req.destroy();
      });
    };
    ping();
  });
}

function startLocalServer(port) {
  const appRoot = app.getAppPath();
  const serverEntry = path.join(appRoot, 'dist-server', 'server.mjs');
  const distDir = path.join(appRoot, 'dist');
  const envFile = resolveEnvFile();

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    STATIC_DIR: distDir,
  };
  if (envFile) {
    env.DOTENV_CONFIG_PATH = envFile;
  }

  serverProcess = spawn(process.execPath, [serverEntry], {
    cwd: appRoot,
    env,
    stdio: 'pipe',
  });

  serverProcess.stdout?.on('data', (chunk) => {
    console.log(`[server] ${String(chunk).trim()}`);
  });
  serverProcess.stderr?.on('data', (chunk) => {
    console.error(`[server] ${String(chunk).trim()}`);
  });
}

function stopLocalServer() {
  if (serverProcess && !serverProcess.killed) {
    serverProcess.kill();
    serverProcess = null;
  }
}

async function createWindow() {
  const port = await getFreePort(3000);
  const url = `http://127.0.0.1:${port}`;

  startLocalServer(port);
  await waitForServer(url);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'OpenAgent',
    autoHideMenuBar: true,
    backgroundColor: '#0b0b0c',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//i.test(targetUrl)) {
      shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(url);
}

app.whenReady().then(() => {
  createWindow().catch((err) => {
    console.error('Failed to launch OpenAgent:', err);
    stopLocalServer();
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow().catch((err) => console.error(err));
    }
  });
});

app.on('before-quit', () => {
  stopLocalServer();
});

app.on('window-all-closed', () => {
  stopLocalServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
