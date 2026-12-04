/* مُحوّل البيئة الأصلية: في نسخة سطح المكتب يحوّل جسر Electron إلى fetch عادي يعيد Response،
 * فتمر الطلبات من العملية الرئيسية دون حجب CORS. في المتصفح لا يفعل شيئاً. */
(function (root) {
  'use strict';
  const raw = root.atabaNativeRaw;
  if (!raw) return;
  root.atabaNative = {
    async fetch(url, opts) {
      opts = opts || {};
      const r = await raw.fetch(String(url), { method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body });
      if (!r.status) {
        const e = new TypeError(r.error || 'Load failed');
        if (r.error === 'timeout') e.name = 'AbortError';
        throw e;
      }
      return new Response(r.body, { status: r.status, headers: r.headers });
    },
    secrets: raw.secrets
  };
})(window);
