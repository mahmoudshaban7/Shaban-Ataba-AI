// فحص حيّ لمزوّدي الذكاء الاصطناعي من GitHub Actions (أو أي جهاز فيه Node 20+):
//   node tests/integration/probe.mjs
// يفحص لكل مزوّد: هل يسمح بطلبات المتصفح (CORS) من صفحة التطبيق، وقائمة النماذج،
// وطلب كتابة فعلي صغير إذا وُجد المفتاح في متغيرات البيئة. لا يستعمل إلا نماذج مجانية.
// المفاتيح تُقرأ من متغيرات البيئة فقط ولا تُطبع.
import fs from 'node:fs';

const ORIGIN = process.env.APP_ORIGIN || 'https://mahmoudshaban7.github.io';
const E = process.env;
const CF = E.CLOUDFLARE_ACCOUNT_ID;

const P = [
  { id: 'openrouter', base: 'https://openrouter.ai/api/v1', key: E.OPENROUTER_API_KEY, modelsNeedKey: false },
  { id: 'groq', base: 'https://api.groq.com/openai/v1', key: E.GROQ_API_KEY },
  { id: 'sambanova', base: 'https://api.sambanova.ai/v1', key: E.SAMBANOVA_API_KEY },
  { id: 'nvidia', base: 'https://integrate.api.nvidia.com/v1', key: E.NVIDIA_API_KEY },
  { id: 'cloudflare', base: `https://api.cloudflare.com/client/v4/accounts/${CF || 'ACCOUNT'}/ai/v1`, key: CF && E.CLOUDFLARE_API_TOKEN,
    modelsUrl: `https://api.cloudflare.com/client/v4/accounts/${CF || 'ACCOUNT'}/ai/models/search?task=Text%20Generation&per_page=100` },
  { id: 'cohere', base: 'https://api.cohere.ai/compatibility/v1', key: E.COHERE_API_KEY, modelsUrl: 'https://api.cohere.com/v1/models?endpoint=chat&page_size=100' },
  { id: 'anthropic', base: 'https://api.anthropic.com/v1', key: null, chatPath: '/messages' }
];

async function preflight(url, headers) {
  try {
    const r = await fetch(url, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': headers } });
    const allow = r.headers.get('access-control-allow-origin');
    const hdrs = (r.headers.get('access-control-allow-headers') || '').toLowerCase();
    const ok = (allow === '*' || allow === ORIGIN) && (hdrs === '*' || headers.split(',').every(h => hdrs.includes(h)));
    return { status: r.status, allowOrigin: allow, allowHeaders: hdrs.slice(0, 80), browserOK: ok };
  } catch (e) { return { error: e.message, browserOK: false }; }
}

async function getModels(p) {
  const url = p.modelsUrl || p.base + '/models';
  if (!p.key && p.modelsNeedKey !== false) return { skipped: 'لا مفتاح' };
  try {
    const r = await fetch(url, { headers: p.key ? { authorization: 'Bearer ' + p.key } : {} });
    const j = await r.json().catch(() => ({}));
    const list = j.data || j.models || j.result || [];
    const ids = list.map(m => m.id || m.name).filter(Boolean);
    const out = { status: r.status, count: ids.length, sample: ids.slice(0, 8) };
    if (p.id === 'openrouter') {
      const free = list.filter(m => m.pricing && +m.pricing.prompt === 0 && +m.pricing.completion === 0 && +(m.pricing.request || 0) === 0);
      out.free = free.length; out.freeSample = free.map(m => m.id).slice(0, 25);
      out.example = free[0] && { id: free[0].id, pricing: free[0].pricing, arch: free[0].architecture };
    }
    return out;
  } catch (e) { return { error: e.message }; }
}

async function chat(p, model) {
  if (!p.key || !model) return { skipped: 'لا مفتاح أو نموذج' };
  const t0 = Date.now();
  try {
    const r = await fetch(p.base + '/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + p.key },
      body: JSON.stringify({ model, max_tokens: 60, temperature: 0.7, messages: [{ role: 'user', content: 'اكتب شطراً واحداً من العتابا الفلسطينية ينتهي بكلمة «حامي».' }] })
    });
    const j = await r.json().catch(() => ({}));
    const rl = {}; r.headers.forEach((v, k) => { if (/ratelimit|retry-after/i.test(k)) rl[k] = v; });
    return { status: r.status, ms: Date.now() - t0, text: j.choices?.[0]?.message?.content?.slice(0, 120), error: j.error?.message || j.message, rateHeaders: rl };
  } catch (e) { return { error: e.message }; }
}

const report = { origin: ORIGIN, at: new Date().toISOString(), providers: {} };
for (const p of P) {
  const chatUrl = p.base + (p.chatPath || '/chat/completions');
  const hdr = p.id === 'anthropic' ? 'anthropic-dangerous-direct-browser-access,anthropic-version,content-type,x-api-key' : 'authorization,content-type';
  const r = { cors: await preflight(chatUrl, hdr) };
  if (p.id !== 'anthropic') {
    r.corsModels = await preflight(p.modelsUrl || p.base + '/models', 'authorization');
    r.models = await getModels(p);
    const pick = E['PROBE_MODEL_' + p.id.toUpperCase()] || (r.models.freeSample && r.models.freeSample[0]) || (r.models.sample && r.models.sample[0]);
    r.chat = await chat(p, pick);
  }
  report.providers[p.id] = r;
  console.log(p.id, JSON.stringify(r));
}
if (E.OPENROUTER_API_KEY) {
  const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: 'Bearer ' + E.OPENROUTER_API_KEY } });
  const j = await r.json().catch(() => ({}));
  report.openrouterKey = { status: r.status, is_free_tier: j.data?.is_free_tier, limit_remaining: j.data?.limit_remaining, usage: j.data?.usage };
}
fs.writeFileSync('probe-report.json', JSON.stringify(report, null, 2));
if (E.GITHUB_STEP_SUMMARY) {
  const rows = Object.entries(report.providers).map(([id, r]) =>
    `| ${id} | ${r.cors.browserOK ? '✅' : '❌'} ${r.cors.status ?? ''} | ${r.models ? (r.models.count ?? r.models.skipped ?? r.models.error) : '-'} | ${r.models?.free ?? ''} | ${r.chat ? (r.chat.status ? r.chat.status + ' · ' + r.chat.ms + 'ms' : r.chat.skipped || r.chat.error) : '-'} |`);
  fs.appendFileSync(E.GITHUB_STEP_SUMMARY, `## فحص المزوّدين\nالأصل: ${ORIGIN}\n\n| المزوّد | المتصفح (CORS) | النماذج | المجانية | طلب فعلي |\n|---|---|---|---|---|\n${rows.join('\n')}\n`);
}
