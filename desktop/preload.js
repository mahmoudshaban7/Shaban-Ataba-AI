// جسر آمن بين الواجهة والعملية الرئيسية: طلبات الشبكة دون CORS، وخزنة مفاتيح النظام.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('atabaNativeRaw', {
  fetch: (url, opts) => ipcRenderer.invoke('net-fetch', url, { method: opts && opts.method, headers: opts && opts.headers, body: opts && opts.body }),
  secrets: {
    label: process.platform === 'darwin' ? 'سلسلة مفاتيح macOS (Keychain عبر safeStorage)' : process.platform === 'win32' ? 'حماية بيانات ويندوز (DPAPI)' : 'مخزن النظام الآمن',
    get: k => ipcRenderer.invoke('secret-get', k),
    set: (k, v) => ipcRenderer.invoke('secret-set', k, v),
    remove: k => ipcRenderer.invoke('secret-remove', k)
  }
});
