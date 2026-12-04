/* خزنة المفاتيح. تختار أقوى مخزن متاح على الجهاز:
 *  1. تطبيق الآيباد الأصلي (Capacitor): سلسلة مفاتيح Apple ‏(Keychain) عبر SecureStoragePlugin.
 *  2. نسخة سطح المكتب (Electron): safeStorage ← Keychain في ماك وDPAPI في ويندوز.
 *  3. المتصفح وتطبيق الشاشة الرئيسية في Safari: تشفير AES-GCM بمفتاح «غير قابل للاستخراج»
 *     محفوظ في IndexedDB. لا يظهر المفتاح نصاً صريحاً في التخزين ولا في النسخ الاحتياطية،
 *     لكنه ليس Keychain: Safari لا يتيح Keychain لصفحات الويب.
 * المفاتيح لا تدخل أبداً في ملف النسخة الاحتياطية ولا في التصدير.
 */
(function (root) {
  'use strict';
  const PREFIX = 'ataba.secret.';

  function capacitorBackend() {
    const C = root.Capacitor;
    if (!C || !C.isNativePlatform || !C.isNativePlatform()) return null;
    const plug = (C.Plugins && C.Plugins.SecureStoragePlugin) || (C.registerPlugin && C.registerPlugin('SecureStoragePlugin'));
    if (!plug) return null;
    return {
      kind: 'keychain', label: 'سلسلة مفاتيح Apple (Keychain)',
      async get(k) { try { return (await plug.get({ key: PREFIX + k })).value || ''; } catch { return ''; } },
      async set(k, v) { await plug.set({ key: PREFIX + k, value: v }); },
      async remove(k) { try { await plug.remove({ key: PREFIX + k }); } catch { /* غير موجود */ } }
    };
  }

  function electronBackend() {
    const b = root.atabaNative;
    if (!b || !b.secrets) return null;
    return {
      kind: 'os', label: b.secrets.label || 'مخزن النظام الآمن',
      get: k => b.secrets.get(k).then(v => v || ''),
      set: (k, v) => b.secrets.set(k, v),
      remove: k => b.secrets.remove(k)
    };
  }

  function webBackend() {
    if (!root.indexedDB || !root.crypto || !root.crypto.subtle) return null;
    let keyP = null;
    function db() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('ataba-vault', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('k');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    }
    async function idb(mode, fn) {
      const d = await db();
      return new Promise((res, rej) => {
        const tx = d.transaction('k', mode); const st = tx.objectStore('k');
        const req = fn(st);
        tx.oncomplete = () => res(req && req.result);
        tx.onerror = () => rej(tx.error);
      });
    }
    function master() {
      return keyP || (keyP = (async () => {
        let k = await idb('readonly', st => st.get('master'));
        if (!k) {
          k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
          await idb('readwrite', st => st.put(k, 'master'));
        }
        return k;
      })());
    }
    const b64 = u8 => btoa(String.fromCharCode(...u8));
    const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    return {
      kind: 'webcrypto', label: 'مشفّر على هذا الجهاز (AES-256، مفتاح غير قابل للاستخراج)',
      async get(k) {
        const raw = localStorage.getItem(PREFIX + k);
        if (!raw) return '';
        try {
          const [iv, ct] = raw.split('.');
          const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await master(), unb64(ct));
          return new TextDecoder().decode(pt);
        } catch { return ''; }
      },
      async set(k, v) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await master(), new TextEncoder().encode(v)));
        localStorage.setItem(PREFIX + k, b64(iv) + '.' + b64(ct));
      },
      async remove(k) { localStorage.removeItem(PREFIX + k); }
    };
  }

  const backend = capacitorBackend() || electronBackend() || webBackend() || {
    kind: 'none', label: 'غير متاح', get: async () => '', set: async () => { throw new Error('لا يوجد مخزن آمن'); }, remove: async () => {}
  };
  const cache = new Map();

  const KeyStore = {
    kind: backend.kind,
    label: backend.label,
    async get(k) {
      if (cache.has(k)) return cache.get(k);
      const v = await backend.get(k);
      cache.set(k, v);
      return v;
    },
    async set(k, v) {
      v = String(v || '').trim();
      if (!v) return KeyStore.remove(k);
      await backend.set(k, v);
      cache.set(k, v);
    },
    async remove(k) { await backend.remove(k); cache.set(k, ''); },
    async has(k) { return !!(await KeyStore.get(k)); },
    mask(v) { return v ? v.slice(0, 6) + '…' + v.slice(-4) : ''; }
  };
  root.AtabaKeyStore = KeyStore;
})(window);
