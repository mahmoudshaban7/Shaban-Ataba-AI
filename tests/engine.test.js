// اختبارات المحرك متعدد المزوّدين (دون إنترنت، بخوادم وهمية): node tests/engine.test.js
const assert = require('assert');
const P = require('../web/js/providers.js');
const R = require('../web/js/router.js');
const B = require('../web/js/bench.js');

let n = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

/* ---------- أدوات ---------- */
function memStore(init) { let s = init || null; return { load: () => s && JSON.parse(JSON.stringify(s)), save: v => { s = JSON.parse(JSON.stringify(v)); }, get: () => s }; }
function mockFetch(routes) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push({ url, opts, body: opts && opts.body ? JSON.parse(opts.body) : null });
    for (const [re, h] of routes) if (re.test(url)) return h(url, opts, calls.length);
    return new Response(JSON.stringify({ error: { message: 'no route ' + url } }), { status: 404 });
  };
  f.calls = calls;
  return f;
}
const ok = (obj, headers) => new Response(JSON.stringify(obj), { status: 200, headers: Object.assign({ 'content-type': 'application/json' }, headers) });
const err = (status, msg, headers) => new Response(JSON.stringify({ error: { message: msg } }), { status, headers });
const chatOK = text => ok({ choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 50 } });
const GOOD = JSON.stringify({ verses: [{ lines: ['يا طير اللي على غصن الزيتون حامي', 'سلّم على الأهل وقلبي بالشوق حامي', 'وقلّو لابن عمي ظلّك حا مي', 'ما عاد إلي غير الصبر والعتاب'], jinas: 'حامي', meanings: ['حارس', 'ساخن', 'كفى ماءً'] }] });

const OR_MODELS = { data: [
  { id: 'qwen/qwen3-235b:free', name: 'Qwen3 235B (free)', context_length: 32000, pricing: { prompt: '0', completion: '0' }, architecture: { input_modalities: ['text'], output_modalities: ['text'] } },
  { id: 'google/gemma-4-31b-it:free', pricing: { prompt: '0', completion: '0', request: '0' }, architecture: { modality: 'text->text' } },
  { id: 'openai/gpt-5.2', pricing: { prompt: '0.000002', completion: '0.00001' }, architecture: { input_modalities: ['text'], output_modalities: ['text'] } },
  { id: 'google/lyria-3-pro-preview', pricing: { prompt: '0', completion: '0' }, architecture: { input_modalities: ['text'], output_modalities: ['audio'] } }
] };

function mkRouter({ secrets = {}, fetchImpl, state, hooks, env } = {}) {
  const store = memStore(state);
  const r = R.create({ storage: store, getSecret: async k => secrets[k] || '', fetchImpl, hooks, env: env || (() => ({ online: true, pageProtocol: 'https:' })) });
  return { r, store };
}

/* ---------- تصنيف الأخطاء ---------- */
t('429 مع retry-after ← rate_limit ومهلة صحيحة', () => {
  const e = P.classifyHTTP(429, { error: { message: 'Rate limit reached for requests' } }, new Headers({ 'retry-after': '7' }));
  assert.strictEqual(e.code, 'rate_limit'); assert.strictEqual(e.retryAfterMs, 7000);
});
t('429 الحد اليومي ← quota', () => assert.strictEqual(P.classifyHTTP(429, { error: { message: 'Rate limit exceeded: free-models-per-day' } }, new Headers()).code, 'quota'));
t('402 ← payment', () => assert.strictEqual(P.classifyHTTP(402, {}, new Headers()).code, 'payment'));
t('403 رصيد غير كاف ← payment', () => assert.strictEqual(P.classifyHTTP(403, { error: { message: 'Insufficient credits' } }, new Headers()).code, 'payment'));
t('مدة Groq «2m59.56s»', () => assert.strictEqual(Math.round(P.durationMs('2m59.56s')), 179560));
t('«Load failed» دون اتصال ← offline', () => assert.strictEqual(P.classifyNetwork(new TypeError('Load failed'), 'https://x', { online: false }).code, 'offline'));
t('«Load failed» لعنوان http من صفحة https ← mixed_content', () => assert.strictEqual(P.classifyNetwork(new TypeError('Load failed'), 'http://192.168.1.5:11434/v1/chat/completions', { online: true, pageProtocol: 'https:' }).code, 'mixed_content'));
t('localhost عبر http مسموح (لا mixed_content)', () => assert.strictEqual(P.classifyNetwork(new TypeError('Load failed'), 'http://localhost:11434/v1', { online: true, pageProtocol: 'https:' }).code, 'network'));
t('إزالة <think>', () => assert.strictEqual(P.cleanText('<think>تفكير طويل</think>\n{"a":1}'), '{"a":1}'));

/* ---------- الاكتشاف ---------- */
t('OpenRouter: يميّز المجاني ويستبعد نماذج الموسيقى', () => {
  const m = P.byId.openrouter.parseModels(OR_MODELS);
  assert.deepStrictEqual(m.map(x => x.id), ['qwen/qwen3-235b:free', 'google/gemma-4-31b-it:free', 'openai/gpt-5.2']);
  assert.deepStrictEqual(m.map(x => x.free), [true, true, false]);
});
t('Groq: يستبعد whisper وguard', () => {
  const m = P.byId.groq.parseModels({ data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }, { id: 'meta-llama/llama-guard-4-12b' }, { id: 'openai/gpt-oss-120b' }] });
  assert.deepStrictEqual(m.map(x => x.id), ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b']);
});
t('Cloudflare: مسار رقم الحساب', () => {
  assert.strictEqual(P.byId.cloudflare.chatPath({ accountId: 'abc' }), '/accounts/abc/ai/v1/chat/completions');
});
t('تقدير الجودة يفضّل الكبير والعربي', () => assert.ok(P.prior('qwen/qwen3-235b') > P.prior('liquid/lfm-3-1.7b')));

/* ---------- حماية 0$ ---------- */
t('الوضع المجاني: لا Claude، ولا Groq دون تأكيد، ولا نماذج OpenRouter المدفوعة', async () => {
  const f = mockFetch([[/openrouter\.ai\/api\/v1\/models/, () => ok(OR_MODELS)]]);
  const { r } = mkRouter({ secrets: { 'key.openrouter': 'sk-or-x', 'key.groq': 'gsk_x', 'key.anthropic': 'sk-ant-x' }, fetchImpl: f });
  await r.discover('openrouter');
  r.update(s => { s.providers.groq = { enabled: true, attestFree: false, models: [{ id: 'llama-3.3-70b-versatile', prior: 70 }] }; s.providers.anthropic = { enabled: true, models: [{ id: 'claude-sonnet-5-5', prior: 95 }] }; });
  const c = await r.candidates('compose');
  assert.deepStrictEqual(c.map(x => x.p.id + ':' + x.model).sort(), ['openrouter:google/gemma-4-31b-it:free', 'openrouter:qwen/qwen3-235b:free']);
  const all = await r.candidates('compose', { includeBlocked: true });
  assert.ok(all.find(x => x.p.id === 'anthropic').blocked.includes('مجاني'));
  assert.ok(all.find(x => x.p.id === 'groq').blocked.includes('لم تؤكد'));
  assert.ok(all.find(x => x.model === 'openai/gpt-5.2').blocked.includes('مدفوع'));
});
t('OpenRouter: سقف سعر 0 يُرسل مع كل طلب', async () => {
  const f = mockFetch([[/models/, () => ok(OR_MODELS)], [/chat\/completions/, () => chatOK(GOOD)]]);
  const { r } = mkRouter({ secrets: { 'key.openrouter': 'sk-or-x' }, fetchImpl: f });
  await r.discover('openrouter');
  const out = await r.complete({ task: 'compose', system: 's', prompt: 'p' });
  const call = f.calls.find(c => /chat/.test(c.url));
  assert.deepStrictEqual(call.body.provider.max_price, { prompt: 0, completion: 0, request: 0, image: 0 });
  assert.ok(/:free$/.test(call.body.model));
  assert.strictEqual(out.provider, 'openrouter');
});
t('Claude: سقف 0$ يمنعه حتى في الوضع المميز', async () => {
  const f = mockFetch([[/anthropic/, () => ok({ content: [{ type: 'text', text: 'x' }] })]]);
  const { r } = mkRouter({ secrets: { 'key.anthropic': 'sk-ant-x' }, fetchImpl: f, state: Object.assign(R.defaults(), { mode: 'premium', spendCapUSD: 0, providers: { anthropic: { enabled: true, models: [{ id: 'claude-sonnet-5-5' }] } } }), hooks: { approvePaid: async () => true } });
  await assert.rejects(() => r.complete({ task: 'compose', system: 's', prompt: 'p' }), /سقف/);
  assert.strictEqual(f.calls.length, 0);
});
t('Claude: يلزم الموافقة، ثم يُحسب الإنفاق', async () => {
  const f = mockFetch([[/anthropic/, () => ok({ content: [{ type: 'text', text: 'جاهز' }], usage: { input_tokens: 1000, output_tokens: 1000 } })]]);
  let asked = 0, answer = false;
  const { r } = mkRouter({ secrets: { 'key.anthropic': 'sk-ant-x' }, fetchImpl: f, state: Object.assign(R.defaults(), { mode: 'premium', spendCapUSD: 1, providers: { anthropic: { enabled: true, models: [{ id: 'claude-sonnet-5-5' }] } } }), hooks: { approvePaid: async () => { asked++; return answer; } } });
  await assert.rejects(() => r.complete({ task: 'compose', system: 's', prompt: 'p', maxTokens: 100 }));
  assert.strictEqual(f.calls.length, 0);
  answer = true;
  const scope = {};
  await r.complete({ task: 'compose', system: 's', prompt: 'p', maxTokens: 100, approvalScope: scope });
  await r.complete({ task: 'compose', system: 's', prompt: 'p', maxTokens: 100, approvalScope: scope });
  assert.strictEqual(asked, 2, 'سؤال واحد لكل عملية');
  assert.strictEqual(f.calls[0].opts.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.ok(Math.abs(r.state.spentUSD - 2 * (1000 * 3 + 1000 * 15) / 1e6) < 1e-9);
});

/* ---------- الانتقال التلقائي ---------- */
t('429 ← ينتقل إلى مزوّد آخر ويحجب الأول مؤقتاً', async () => {
  const f = mockFetch([
    [/openrouter.*models/, () => ok(OR_MODELS)],
    [/openrouter.*chat/, () => err(429, 'Rate limit exceeded: free-models-per-min', { 'retry-after': '30' })],
    [/groq.*chat/, () => chatOK('جاهز')]
  ]);
  const { r } = mkRouter({ secrets: { 'key.openrouter': 'sk-or-x', 'key.groq': 'gsk_x' }, fetchImpl: f });
  await r.discover('openrouter');
  r.update(s => { s.providers.groq = { enabled: true, attestFree: true, models: [{ id: 'llama-3.3-70b-versatile', prior: 10 }] }; });
  const out = await r.complete({ task: 'compose', system: 's', prompt: 'p' });
  assert.strictEqual(out.provider, 'groq');
  const h = r.state.health['openrouter::qwen/qwen3-235b:free'];
  assert.ok(h && h.code === 'rate_limit' && h.until - Date.now() > 25000);
  const next = await r.candidates('compose');
  assert.ok(!next.some(x => x.model === 'qwen/qwen3-235b:free'), 'المحجوب مؤقتاً لا يُعاد');
});
t('الحد اليومي في OpenRouter يحجب المزوّد كله', async () => {
  const f = mockFetch([[/models/, () => ok(OR_MODELS)], [/openrouter.*chat/, () => err(429, 'Rate limit exceeded: free-models-per-day')], [/groq/, () => chatOK('x')]]);
  const { r } = mkRouter({ secrets: { 'key.openrouter': 'k', 'key.groq': 'g' }, fetchImpl: f });
  await r.discover('openrouter');
  r.update(s => { s.providers.groq = { enabled: true, attestFree: true, models: [{ id: 'm' }] }; });
  await r.complete({ task: 'compose', system: 's', prompt: 'p' });
  assert.strictEqual(f.calls.filter(c => /openrouter.*chat/.test(c.url)).length, 1, 'لا تجربة لنموذج مجاني آخر بعد نفاد الحصة اليومية');
});
t('402 لا يُعاد ولا يُجرّب مدفوع بديل', async () => {
  const f = mockFetch([[/models/, () => ok(OR_MODELS)], [/chat/, () => err(402, 'Payment required')]]);
  const { r } = mkRouter({ secrets: { 'key.openrouter': 'k' }, fetchImpl: f });
  await r.discover('openrouter');
  await assert.rejects(() => r.complete({ task: 'compose', system: 's', prompt: 'p' }), /فشلت/);
  assert.ok(f.calls.filter(c => /chat/.test(c.url)).every(c => /:free$/.test(c.body.model)));
});
t('مفتاح مرفوض ← لا يكرر المحاولة مع المزوّد نفسه', async () => {
  const f = mockFetch([[/models/, () => ok(OR_MODELS)], [/chat/, () => err(401, 'Invalid API key')]]);
  const { r } = mkRouter({ secrets: { 'key.openrouter': 'k' }, fetchImpl: f });
  await r.discover('openrouter');
  await assert.rejects(() => r.complete({ task: 'compose', system: 's', prompt: 'p' }));
  assert.strictEqual(f.calls.filter(c => /chat/.test(c.url)).length, 1);
});
t('حالة «Load failed» تنتقل للتالي ولا توقف العمل', async () => {
  const f = mockFetch([[/groq/, () => { throw new TypeError('Load failed'); }], [/cohere/, () => chatOK('تم')]]);
  const { r } = mkRouter({ secrets: { 'key.groq': 'g', 'key.cohere': 'c' }, fetchImpl: f, state: Object.assign(R.defaults(), { providers: { groq: { enabled: true, attestFree: true, models: [{ id: 'a', prior: 90 }] }, cohere: { enabled: true, attestFree: true, models: [{ id: 'command-a', prior: 50 }] } } }) });
  const out = await r.complete({ task: 'compose', system: 's', prompt: 'p' });
  assert.strictEqual(out.provider, 'cohere');
  assert.strictEqual(r.state.providers.groq.lastError.code, 'network');
});
t('دون اتصال: النماذج المحلية فقط', async () => {
  const f = mockFetch([[/localhost/, () => chatOK('محلي')]]);
  const { r } = mkRouter({ secrets: { 'key.groq': 'g' }, fetchImpl: f, env: () => ({ online: false }), state: Object.assign(R.defaults(), { providers: { groq: { enabled: true, attestFree: true, models: [{ id: 'a', prior: 99 }] }, local: { enabled: true, baseUrl: 'http://localhost:11434/v1', models: [{ id: 'qwen3:8b', prior: 20 }] } } }) });
  const out = await r.complete({ task: 'compose', system: 's', prompt: 'p' });
  assert.strictEqual(out.provider, 'local');
  assert.ok(!f.calls.some(c => /groq/.test(c.url)));
});

/* ---------- الوسيط ---------- */
t('SambaNova دون وسيط ← needs_relay دون أي طلب', async () => {
  const f = mockFetch([]);
  const { r } = mkRouter({ secrets: { 'key.sambanova': 's' }, fetchImpl: f, state: Object.assign(R.defaults(), { providers: { sambanova: { enabled: true, attestFree: true, models: [{ id: 'DeepSeek-V3.1' }] } } }) });
  await assert.rejects(() => r.complete({ task: 'compose', system: 's', prompt: 'p' }), /وسيط/);
  assert.strictEqual(f.calls.length, 0);
});
t('SambaNova عبر الوسيط: العنوان والرمز صحيحان', async () => {
  const f = mockFetch([[/relay\.example/, () => chatOK('ok')]]);
  const { r } = mkRouter({ secrets: { 'key.sambanova': 's', 'relay.token': 'T0K' }, fetchImpl: f, state: Object.assign(R.defaults(), { relay: { url: 'https://relay.example' }, providers: { sambanova: { enabled: true, attestFree: true, models: [{ id: 'DeepSeek-V3.1' }] } } }) });
  await r.complete({ task: 'compose', system: 's', prompt: 'p' });
  assert.strictEqual(f.calls[0].url, 'https://relay.example/p/sambanova/chat/completions');
  assert.strictEqual(f.calls[0].opts.headers['x-relay-token'], 'T0K');
  assert.strictEqual(f.calls[0].opts.headers.authorization, 'Bearer s');
});
t('الحصص من رؤوس Groq', async () => {
  const f = mockFetch([[/groq/, () => chatOK('x', 0) && new Response(JSON.stringify({ choices: [{ message: { content: 'x' } }] }), { status: 200, headers: { 'x-ratelimit-remaining-requests': '14370', 'x-ratelimit-limit-requests': '14400', 'x-ratelimit-reset-requests': '2m59.56s' } })]]);
  const { r } = mkRouter({ secrets: { 'key.groq': 'g' }, fetchImpl: f, state: Object.assign(R.defaults(), { providers: { groq: { enabled: true, attestFree: true, models: [{ id: 'a' }] } } }) });
  await r.complete({ task: 'compose', system: 's', prompt: 'p' });
  assert.ok(r.quotaView('groq').some(l => l.includes('14370') && l.includes('14400')));
});

/* ---------- القياس ---------- */
t('لهجة فلسطينية أعلى من الفصحى', () => {
  assert.ok(B.dialectScore('هسّا بدّي أحكي إشي منيح عالدار يا زلمة') > 75);
  assert.ok(B.dialectScore('سوف أقول لكم إنني لن أنسى هذا الذي حدث') < 30);
});
t('القياس: بيت جيد يحصل على درجة عالية، والكلام الفارغ منخفضة', async () => {
  const f = mockFetch([[/chat/, (u, o, i) => chatOK(GOOD)]]);
  const { r } = mkRouter({ secrets: { 'key.groq': 'g' }, fetchImpl: f, state: Object.assign(R.defaults(), { providers: { groq: { enabled: true, attestFree: true, models: [{ id: 'good' }, { id: 'bad' }] } } }) });
  const g = await B.runModel(r, 'groq', 'good');
  assert.ok(g.tests.ataba.score >= 60, 'ataba ' + g.tests.ataba.score);
  const f2 = mockFetch([[/chat/, () => chatOK('لا أعرف')]]);
  const { r: r2 } = mkRouter({ secrets: { 'key.groq': 'g' }, fetchImpl: f2, state: Object.assign(R.defaults(), { providers: { groq: { enabled: true, attestFree: true, models: [{ id: 'bad' }] } } }) });
  const b = await B.runModel(r2, 'groq', 'bad');
  assert.ok(b.overall < 20 && g.overall > b.overall, `good ${g.overall} bad ${b.overall}`);
  assert.ok(r2.state.scores['groq::bad']);
});
t('الاختيار التلقائي يتبع نتيجة القياس لا التقدير', async () => {
  const { r } = mkRouter({ secrets: { 'key.groq': 'g' }, state: Object.assign(R.defaults(), { providers: { groq: { enabled: true, attestFree: true, models: [{ id: 'big-70b', prior: 80 }, { id: 'small', prior: 20 }] } } }) });
  r.setScore('groq', 'small', { overall: 90, round: 92, compose: 88, plan: 70 });
  r.setScore('groq', 'big-70b', { overall: 40, round: 35, compose: 45, plan: 80 });
  assert.strictEqual((await r.candidates('round'))[0].model, 'small');
  assert.strictEqual((await r.candidates('plan'))[0].model, 'big-70b');
});

/* ---------- التشغيل ---------- */
(async () => {
  // الوسيط (وحدة ES)
  const worker = (await import('../relay/worker.js')).default;
  const realFetch = globalThis.fetch;
  const env = { RELAY_TOKEN: 'secret-123' };
  const O = 'https://mahmoudshaban7.github.io';
  t('الوسيط: يرفض الأصل غير المسموح', async () => {
    const r = await worker.fetch(new Request('https://w/p/sambanova/chat/completions', { method: 'POST', headers: { origin: 'https://evil.example', 'x-relay-token': 'secret-123' } }), env);
    assert.strictEqual(r.status, 403);
  });
  t('الوسيط: يرفض الرمز الخاطئ والمسارات غير المسموحة', async () => {
    let r = await worker.fetch(new Request('https://w/p/sambanova/chat/completions', { method: 'POST', headers: { origin: O, 'x-relay-token': 'nope' } }), env);
    assert.strictEqual(r.status, 401);
    r = await worker.fetch(new Request('https://w/p/cloudflare/accounts/0123456789abcdef0123456789abcdef/workers/scripts', { headers: { origin: O, 'x-relay-token': 'secret-123' } }), env);
    assert.strictEqual(r.status, 403);
    r = await worker.fetch(new Request('https://w/p/evil/chat/completions', { method: 'POST', headers: { origin: O, 'x-relay-token': 'secret-123' } }), env);
    assert.strictEqual(r.status, 404);
  });
  t('الوسيط: يمرر إلى العنوان الرسمي ويكشف رؤوس الحصص', async () => {
    let seen;
    globalThis.fetch = async (u, o) => { seen = { u, auth: o.headers.get('authorization'), relay: o.headers.get('x-relay-token') }; return new Response('{"choices":[]}', { status: 200, headers: { 'x-ratelimit-remaining-requests': '19', 'set-cookie': 'a=b' } }); };
    const r = await worker.fetch(new Request('https://w/p/nvidia/chat/completions', { method: 'POST', body: '{}', headers: { origin: O, 'x-relay-token': 'secret-123', authorization: 'Bearer nvapi-x', 'content-type': 'application/json' } }), env);
    globalThis.fetch = realFetch;
    assert.strictEqual(seen.u, 'https://integrate.api.nvidia.com/v1/chat/completions');
    assert.strictEqual(seen.auth, 'Bearer nvapi-x');
    assert.strictEqual(seen.relay, null, 'الرمز السري لا يُرسل إلى المزوّد');
    assert.strictEqual(r.headers.get('access-control-allow-origin'), O);
    assert.strictEqual(r.headers.get('x-ratelimit-remaining-requests'), '19');
    assert.strictEqual(r.headers.get('set-cookie'), null);
  });
  t('الوسيط: فحص الصحة', async () => {
    const r = await worker.fetch(new Request('https://w/health', { headers: { origin: O, 'x-relay-token': 'secret-123' } }), env);
    const j = await r.json();
    assert.ok(j.ok && j.tokenValid && j.tokenConfigured);
  });

  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); n++; console.log('✓', name); }
    catch (e) { failed++; console.log('✗', name, '\n   ', e.message); }
  }
  console.log(`\n${n} ناجح، ${failed} فاشل`);
  if (failed) process.exit(1);
})();
