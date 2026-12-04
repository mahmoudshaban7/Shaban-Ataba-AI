// وسيط ديوان العتابا — Cloudflare Worker (خطة Workers المجانية: 100,000 طلب يومياً).
// وظيفته الوحيدة: تمرير طلبات المتصفح إلى الواجهات الرسمية التي لا تسمح بـ CORS.
// - لا يحفظ أي مفتاح ولا أي محتوى؛ المفتاح يأتي من التطبيق مع كل طلب ويُمرّر كما هو.
// - يقبل فقط: عناوين رسمية محددة، ومسارات الدردشة وقائمة النماذج، ورمزاً سرياً (RELAY_TOKEN)،
//   وأصولاً مسموحة (ALLOWED_ORIGINS).
const VERSION = '1.0.0';

const UPSTREAM = {
  sambanova: 'https://api.sambanova.ai/v1',
  nvidia: 'https://integrate.api.nvidia.com/v1',
  cloudflare: 'https://api.cloudflare.com/client/v4',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  cohere: 'https://api.cohere.ai/compatibility/v1'
};

const PATHS = {
  cloudflare: /^\/accounts\/[0-9a-f]{32}\/ai\/(v1\/chat\/completions|models\/search)$/,
  default: /^\/(chat\/completions|models|key)$/
};

const DEFAULT_ORIGINS = 'https://mahmoudshaban7.github.io,capacitor://localhost,http://localhost,http://localhost:8080';
const EXPOSE = 'x-ratelimit-limit-requests,x-ratelimit-limit-tokens,x-ratelimit-remaining-requests,x-ratelimit-remaining-tokens,x-ratelimit-reset-requests,x-ratelimit-reset-tokens,x-ratelimit-limit,x-ratelimit-remaining,x-ratelimit-reset,retry-after';

function cors(origin) {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type, x-relay-token, accept',
    'access-control-expose-headers': EXPOSE,
    'access-control-max-age': '86400',
    vary: 'Origin'
  };
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, headers) });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map(s => s.trim()).filter(Boolean);
    const originOK = allowed.includes(origin);
    const ch = originOK ? cors(origin) : {};

    if (req.method === 'OPTIONS') return new Response(null, { status: originOK ? 204 : 403, headers: ch });
    if (!originOK) return json({ error: 'origin not allowed' }, 403, ch);

    const token = env.RELAY_TOKEN;
    const tokenValid = !!token && safeEqual(req.headers.get('x-relay-token') || '', token);

    if (url.pathname === '/health') {
      return json({ ok: true, version: VERSION, providers: Object.keys(UPSTREAM), tokenRequired: true, tokenConfigured: !!token, tokenValid }, 200, ch);
    }
    if (!token) return json({ error: 'RELAY_TOKEN is not configured on the worker' }, 500, ch);
    if (!tokenValid) return json({ error: 'invalid relay token' }, 401, ch);

    const m = url.pathname.match(/^\/p\/([a-z]+)(\/.*)$/);
    if (!m || !UPSTREAM[m[1]]) return json({ error: 'unknown route' }, 404, ch);
    const [, provider, rest] = m;
    if (!(PATHS[provider] || PATHS.default).test(rest)) return json({ error: 'path not allowed' }, 403, ch);
    if (req.method !== 'GET' && req.method !== 'POST') return json({ error: 'method not allowed' }, 405, ch);
    const len = +(req.headers.get('content-length') || 0);
    if (len > 1_000_000) return json({ error: 'body too large' }, 413, ch);

    const headers = new Headers();
    for (const h of ['authorization', 'content-type', 'accept']) {
      const v = req.headers.get(h);
      if (v) headers.set(h, v);
    }
    let upstream;
    try {
      upstream = await fetch(UPSTREAM[provider] + rest + url.search, {
        method: req.method, headers, body: req.method === 'POST' ? req.body : undefined
      });
    } catch (e) {
      return json({ error: 'upstream unreachable: ' + e.message }, 502, ch);
    }
    const out = new Headers(ch);
    for (const h of ['content-type', ...EXPOSE.split(',')]) {
      const v = upstream.headers.get(h);
      if (v) out.set(h, v);
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  }
};
