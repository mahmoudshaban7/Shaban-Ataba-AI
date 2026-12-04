// نسخة سطح المكتب (ويندوز وماك): نافذة تعرض تطبيق الويب نفسه من الملفات المحلية.
// - الطلبات إلى مزوّدي الذكاء الاصطناعي تخرج من العملية الرئيسية، فلا يحجبها CORS ولا يلزم وسيط.
// - المفاتيح تُشفّر بـ safeStorage: سلسلة مفاتيح macOS على ماك، وDPAPI على ويندوز.
const { app, BrowserWindow, shell, ipcMain, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');

// العناوين الرسمية فقط، إضافة إلى الخوادم المحلية
const ALLOWED_HOSTS = new Set([
  'openrouter.ai', 'api.groq.com', 'api.sambanova.ai', 'integrate.api.nvidia.com', 'api.cloudflare.com',
  'api.cohere.ai', 'api.cohere.com', 'api.anthropic.com'
]);
function allowed(u) {
  try {
    const url = new URL(u);
    if (url.protocol === 'https:' && (ALLOWED_HOSTS.has(url.hostname) || url.hostname.endsWith('.workers.dev'))) return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch { return false; }
}

ipcMain.handle('net-fetch', async (_e, url, opts) => {
  if (!allowed(url)) return { status: 0, error: 'العنوان غير مسموح: ' + url };
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 120000);
  try {
    const r = await fetch(url, { method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body, signal: ac.signal });
    const headers = [];
    r.headers.forEach((v, k) => headers.push([k, v]));
    return { status: r.status, headers, body: await r.text() };
  } catch (e) {
    return { status: 0, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally { clearTimeout(t); }
});

const secretsFile = () => path.join(app.getPath('userData'), 'secrets.json');
function readSecrets() { try { return JSON.parse(fs.readFileSync(secretsFile(), 'utf8')); } catch { return {}; } }
function writeSecrets(o) { fs.writeFileSync(secretsFile(), JSON.stringify(o), { mode: 0o600 }); }
ipcMain.handle('secret-get', (_e, k) => {
  const v = readSecrets()[k];
  if (!v || !safeStorage.isEncryptionAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return ''; }
});
ipcMain.handle('secret-set', (_e, k, v) => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('التشفير الآمن غير متاح على هذا النظام');
  const o = readSecrets(); o[k] = safeStorage.encryptString(String(v)).toString('base64'); writeSecrets(o); return true;
});
ipcMain.handle('secret-remove', (_e, k) => { const o = readSecrets(); delete o[k]; writeSecrets(o); return true; });

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 720, minHeight: 560,
    title: 'ديوان العتابا', backgroundColor: '#14110f',
    icon: path.join(__dirname, 'app', 'icons', 'icon-512.png'),
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.js') }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  // الروابط الخارجية تفتح في المتصفح
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
