/* سجلّ مزوّدي الذكاء الاصطناعي وطبقة النقل.
 * كل مزوّد يُعرّف: عنوانه الرسمي، وهل يقبل طلبات المتصفح مباشرة (CORS)،
 * وكيف تُكتشف نماذجه، وما سياسة التكلفة فيه. لا يُستعمل إلا الواجهات الرسمية.
 * يعمل في المتصفح (window.AtabaProviders) وفي Node (module.exports) للاختبار.
 *
 * نتائج فحص CORS الفعلي (GitHub Actions، ديسمبر 2026):
 *   مباشر من المتصفح: OpenRouter، Groq، Cohere، Anthropic
 *   يحتاج وسيطاً: SambaNova، NVIDIA، Cloudflare  ← سبب «Load failed» في Safari
 */
(function (root) {
  'use strict';

  /* ---------- الأخطاء ---------- */
  class ProviderError extends Error {
    constructor(code, message, extra) {
      super(message);
      this.name = 'ProviderError';
      this.code = code;
      Object.assign(this, extra || {});
    }
  }

  const CODE_AR = {
    rate_limit: 'تجاوز حد الطلبات',
    quota: 'نفدت الحصة المجانية',
    auth: 'المفتاح مرفوض أو لا يملك صلاحية',
    payment: 'يتطلب رصيداً مدفوعاً (رُفض حفاظاً على 0$)',
    needs_relay: 'هذا المزوّد لا يقبل طلبات المتصفح مباشرة ويحتاج الوسيط',
    mixed_content: 'العنوان http غير آمن ويحجبه المتصفح من صفحة https',
    cors: 'حجب المتصفح الطلب (CORS)',
    network: 'تعذر الوصول إلى الخادم',
    offline: 'الجهاز غير متصل بالإنترنت',
    timeout: 'انتهت مهلة الانتظار',
    bad_request: 'رفض الخادم الطلب',
    not_found: 'النموذج غير موجود',
    server: 'عطل مؤقت لدى المزوّد',
    empty: 'رد فارغ من النموذج',
    blocked_cost: 'محجوب: قد يسبب تكلفة',
    no_key: 'لا يوجد مفتاح',
    unsupported: 'غير مدعوم على هذا الجهاز'
  };

  function retryAfterMs(h) {
    const ra = h && (h.get('retry-after') || h.get('x-ratelimit-reset-requests') || h.get('x-ratelimit-reset'));
    if (!ra) return null;
    if (/^\d+(\.\d+)?$/.test(ra)) {
      const n = +ra;
      return n > 1e12 ? Math.max(0, n - Date.now()) : n > 1e9 ? Math.max(0, n * 1000 - Date.now()) : n * 1000;
    }
    return durationMs(ra);
  }
  // «2m59.56s» أو «14h12m» أو «7.66s» أو «250ms»
  function durationMs(s) {
    let ms = 0, m;
    const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
    while ((m = re.exec(s))) ms += +m[1] * ({ ms: 1, s: 1000, m: 60000, h: 3600000 }[m[2]]);
    return ms || null;
  }

  function classifyHTTP(status, body, headers, provider) {
    const msg = (body && (body.error && (body.error.message || body.error) || body.message || body.detail)) || '';
    const text = typeof msg === 'string' ? msg : JSON.stringify(msg);
    const extra = { status, retryAfterMs: retryAfterMs(headers), detail: text.slice(0, 300) };
    if (status === 429) {
      const daily = /day|daily|per.?day|quota|RPD|monthly|limit exceeded for/i.test(text);
      return new ProviderError(daily ? 'quota' : 'rate_limit', CODE_AR[daily ? 'quota' : 'rate_limit'], extra);
    }
    if (status === 402) return new ProviderError('payment', CODE_AR.payment, extra);
    if (status === 401) return new ProviderError('auth', CODE_AR.auth, extra);
    if (status === 403) {
      if (/credit|billing|payment|balance|insufficient/i.test(text)) return new ProviderError('payment', CODE_AR.payment, extra);
      return new ProviderError('auth', CODE_AR.auth, extra);
    }
    if (status === 404) return new ProviderError('not_found', CODE_AR.not_found, extra);
    if (status === 400 || status === 422 || status === 413) {
      if (/credit|billing|payment|balance/i.test(text)) return new ProviderError('payment', CODE_AR.payment, extra);
      return new ProviderError('bad_request', CODE_AR.bad_request, extra);
    }
    if (status >= 500) return new ProviderError('server', CODE_AR.server, extra);
    return new ProviderError('bad_request', `${CODE_AR.bad_request} (${status})`, extra);
  }

  /* أخطاء الشبكة على مستوى المتصفح: Safari يعرضها «Load failed»، وChrome «Failed to fetch». */
  function classifyNetwork(err, url, env) {
    if (err instanceof ProviderError) return err;
    if (err && err.name === 'AbortError') return new ProviderError('timeout', CODE_AR.timeout);
    const online = env && env.online !== undefined ? env.online : true;
    if (!online) return new ProviderError('offline', CODE_AR.offline);
    const pageHttps = env && env.pageProtocol === 'https:';
    if (pageHttps && /^http:/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(url))
      return new ProviderError('mixed_content', CODE_AR.mixed_content);
    return new ProviderError('network', CODE_AR.network + ' (' + ((err && err.message) || 'Load failed') + ') — الأسباب المعتادة: حجب CORS، أو مانع إعلانات/VPN، أو انقطاع الشبكة.', { raw: err && err.message });
  }

  /* ---------- قراءة الحصص من رؤوس الاستجابة ---------- */
  function parseQuota(h) {
    if (!h) return null;
    const g = k => h.get(k);
    const num = v => (v == null || v === '' || isNaN(+v) ? null : +v);
    const q = {
      limitReq: num(g('x-ratelimit-limit-requests') ?? g('x-ratelimit-limit')),
      remainingReq: num(g('x-ratelimit-remaining-requests') ?? g('x-ratelimit-remaining')),
      limitTok: num(g('x-ratelimit-limit-tokens')),
      remainingTok: num(g('x-ratelimit-remaining-tokens')),
      resetReq: g('x-ratelimit-reset-requests') || g('x-ratelimit-reset') || null,
      resetTok: g('x-ratelimit-reset-tokens') || null
    };
    return Object.values(q).some(v => v != null) ? Object.assign(q, { at: Date.now() }) : null;
  }

  /* ---------- تقدير جودة النموذج قبل القياس ---------- */
  function prior(id) {
    const s = String(id).toLowerCase();
    let p = 40;
    const m = s.match(/(\d+(?:\.\d+)?)\s*b\b|(\d+(?:\.\d+)?)b[-_:]/);
    const size = m ? +(m[1] || m[2]) : null;
    if (size) p += Math.min(28, Math.log2(Math.max(1, size)) * 4);
    else if (/large|ultra|maverick|405|235|480|671|v3|v4|pro|plus|super/.test(s)) p += 18;
    if (/qwen|command-a|command-r|deepseek|kimi|glm|gpt-oss|aya|arabic|jais|allam|fanar/.test(s)) p += 8;
    if (/llama-?3\.3|llama-?4|gemma-?[34]|mistral-large|nemotron/.test(s)) p += 4;
    if (/nano|tiny|mini|1\.?5b|1b|0\.\d+b|360m|lite|1\.7b/.test(s)) p -= 12;
    if (/coder|code|math|toolcall|guard|vision|vl\b|-vl-|audio|ocr/.test(s)) p -= 15;
    return Math.max(5, Math.min(95, Math.round(p)));
  }
  const isReasoning = id => /gpt-oss|r1|reason|think|qwq|qwen3|magistral|nemotron.*(super|ultra)|deepseek-v3\.[1-9]|kimi-k2|glm-4\.[5-9]|glm-5/i.test(id);

  // نماذج ليست للدردشة النصية
  const NON_CHAT = /whisper|tts|speech|transcri|guard|safety|moderation|embed|rerank|retriev|reward|clip|vision-only|ocr|parse|deplot|kosmos|paligemma|neva|vila|fuyu|image|flux|stable-diffusion|sdxl|lyria|music|audio|orpheus|playai|parakeet|canary|riva|asr|translate-|nv-embed|nemoretriever|cosmos|bge|e5-|m2m100|distilbert|resnet|detr|whisper|melotts|aura|dreamshaper|lucid|phoenix|segment|depth|-tts/i;

  /* ---------- تعريف المزوّدين ---------- */
  const OR_ZERO = { prompt: 0, completion: 0, request: 0, image: 0 };

  const PROVIDERS = [
    {
      id: 'openrouter', name: 'OpenRouter', kind: 'cloud', cors: true,
      upstream: 'https://openrouter.ai/api/v1',
      keysUrl: 'https://openrouter.ai/settings/keys', keyPrefix: 'sk-or-',
      costPolicy: 'per_model', // النماذج ذات السعر 0 فقط، مع سقف سعر 0 يفرضه الخادم
      freeNote: 'يُستعمل فقط ما سعره 0$ في قائمة OpenRouter الرسمية (عادة ما ينتهي بـ :free)، ويُرسل مع كل طلب سقف سعر = 0 فيرفض الخادم أي مسار مدفوع. الحد المجاني نحو 50 طلباً يومياً، و1000 إذا اشتريت رصيداً 10$ مرة واحدة.',
      headers: () => ({ 'HTTP-Referer': 'https://mahmoudshaban7.github.io/Shaban-Ataba-AI/', 'X-Title': 'Diwan Al-Ataba' }),
      body: () => ({ provider: { max_price: OR_ZERO, allow_fallbacks: true } }),
      modelsPath: '/models', modelsNeedsKey: false,
      parseModels(j) {
        return (j.data || []).filter(m => {
          const a = m.architecture || {};
          const out = a.output_modalities || [String(a.modality || 'text->text').split('->')[1]];
          const inp = a.input_modalities || [String(a.modality || 'text->text').split('->')[0]];
          return out.includes('text') && inp.includes('text') && !NON_CHAT.test(m.id);
        }).map(m => {
          const pr = m.pricing || {};
          const free = ['prompt', 'completion', 'request', 'image', 'web_search', 'internal_reasoning']
            .every(k => pr[k] === undefined || +pr[k] === 0);
          return { id: m.id, name: m.name || m.id, ctx: m.context_length, free, price: pr };
        });
      },
      async keyInfo(http) {
        const r = await http('/key', { method: 'GET' });
        const d = r.json.data || r.json;
        const out = { isFreeTier: d.is_free_tier, limitRemaining: d.limit_remaining, usage: d.usage };
        for (const [k, v] of Object.entries(d)) if (/free/i.test(k) && v && typeof v === 'object' && 'limit' in v) out.freeDaily = v;
        return out;
      }
    },
    {
      id: 'groq', name: 'Groq', kind: 'cloud', cors: true,
      upstream: 'https://api.groq.com/openai/v1',
      keysUrl: 'https://console.groq.com/keys', keyPrefix: 'gsk_',
      costPolicy: 'account', billingUrl: 'https://console.groq.com/settings/billing',
      freeNote: 'الخطة المجانية لا تُحاسب، وتقف عند حد الطلبات اليومي. إذا رقّيت حسابك إلى خطة مدفوعة فقد تُحتسب تكلفة؛ لذلك لن يُستعمل Groq حتى تؤكد أن حسابك على الخطة المجانية.',
      modelsPath: '/models',
      parseModels: j => (j.data || []).filter(m => m.active !== false && !NON_CHAT.test(m.id)).map(m => ({ id: m.id, name: m.id, ctx: m.context_window }))
    },
    {
      id: 'cohere', name: 'Cohere', kind: 'cloud', cors: true,
      upstream: 'https://api.cohere.ai/compatibility/v1',
      modelsUrl: 'https://api.cohere.com/v1/models?endpoint=chat&page_size=100',
      keysUrl: 'https://dashboard.cohere.com/api-keys',
      costPolicy: 'account', billingUrl: 'https://dashboard.cohere.com/billing',
      freeNote: 'مفتاح «Trial» مجاني (نحو 1000 طلب شهرياً و20 في الدقيقة). مفتاح «Production» مدفوع. أكّد أن مفتاحك من نوع Trial.',
      parseModels: j => (j.models || []).filter(m => !NON_CHAT.test(m.name) && (!m.endpoints || m.endpoints.includes('chat')))
        .map(m => ({ id: m.name, name: m.name, ctx: m.context_length }))
    },
    {
      id: 'sambanova', name: 'SambaNova', kind: 'cloud', cors: false,
      upstream: 'https://api.sambanova.ai/v1',
      keysUrl: 'https://cloud.sambanova.ai/apis',
      costPolicy: 'account', billingUrl: 'https://cloud.sambanova.ai/plans',
      freeNote: 'الطبقة المجانية دون وسيلة دفع لا تُحاسب (حدود يومية صغيرة لكل نموذج). إذا أضفت بطاقة صار الحساب مدفوعاً. أكّد أنه لا توجد وسيلة دفع.',
      modelsPath: '/models',
      parseModels: j => (j.data || []).filter(m => !NON_CHAT.test(m.id)).map(m => ({ id: m.id, name: m.id, ctx: m.context_length }))
    },
    {
      id: 'nvidia', name: 'NVIDIA NIM', kind: 'cloud', cors: false,
      upstream: 'https://integrate.api.nvidia.com/v1',
      keysUrl: 'https://build.nvidia.com/settings/api-keys', keyPrefix: 'nvapi-',
      costPolicy: 'account',
      freeNote: 'مفاتيح build.nvidia.com لبرنامج المطوّرين مجانية للتجربة بحدود طلبات في الدقيقة. أكّد أن مفتاحك من برنامج المطوّرين المجاني وليس اشتراك NVIDIA AI Enterprise.',
      modelsPath: '/models',
      parseModels: j => (j.data || []).filter(m => !NON_CHAT.test(m.id) && /instruct|chat|llama|qwen|mistral|mixtral|deepseek|gemma|glm|kimi|nemotron|gpt-oss|phi|granite|minimax|jamba|sarvam|yi-/i.test(m.id))
        .map(m => ({ id: m.id, name: m.id }))
    },
    {
      id: 'cloudflare', name: 'Cloudflare Workers AI', kind: 'cloud', cors: false,
      upstream: 'https://api.cloudflare.com/client/v4', needsAccount: true,
      keysUrl: 'https://dash.cloudflare.com/profile/api-tokens',
      costPolicy: 'account', billingUrl: 'https://dash.cloudflare.com/?to=/:account/workers/plans',
      freeNote: 'خطة Workers Free تمنح 10,000 «نيورون» يومياً وتتوقف عندها دون تكلفة. على خطة Workers Paid يُحاسب ما زاد. أكّد أن حسابك على الخطة المجانية. أنشئ رمزاً بصلاحية «Workers AI: Read».',
      chatPath: c => `/accounts/${c.accountId}/ai/v1/chat/completions`,
      modelsPath: c => `/accounts/${c.accountId}/ai/models/search?task=Text%20Generation&per_page=100`,
      parseModels: j => (j.result || []).filter(m => !NON_CHAT.test(m.name)).map(m => ({ id: m.name, name: m.name.replace(/^@cf\/|^@hf\//, ''), note: (m.description || '').slice(0, 80) }))
    },
    {
      id: 'local', name: 'خادم محلي (Ollama / LM Studio)', kind: 'local', cors: true, keyOptional: true,
      upstream: c => (c.baseUrl || 'http://localhost:11434/v1').replace(/\/$/, ''),
      costPolicy: 'free',
      freeNote: 'يعمل على حاسوبك دون إنترنت ودون تكلفة. في Ollama اضبط OLLAMA_ORIGINS=* قبل التشغيل. الآيباد لا يصل إلى http://localhost، فاستعمل «نموذج داخل المتصفح» هناك.',
      modelsPath: '/models',
      parseModels: j => (j.data || j.models || []).filter(m => !NON_CHAT.test(m.id || m.name)).map(m => ({ id: m.id || m.name, name: m.id || m.name }))
    },
    {
      id: 'webllm', name: 'نموذج داخل المتصفح (WebGPU)', kind: 'local', cors: true, keyOptional: true, format: 'webllm',
      costPolicy: 'free',
      freeNote: 'يُنزَّل النموذج مرة واحدة (0.5–5 غيغابايت) ثم يعمل دون إنترنت ودون مفتاح. يحتاج WebGPU: Safari 26 على iPadOS 26، أو Chrome/Edge على الحاسوب. النماذج الصغيرة أضعف بكثير في الجناس.'
    },
    {
      id: 'anthropic', name: 'Claude (المحرك المميز — مدفوع)', kind: 'premium', cors: true, format: 'anthropic',
      upstream: 'https://api.anthropic.com/v1',
      keysUrl: 'https://console.anthropic.com/settings/keys', keyPrefix: 'sk-ant-',
      costPolicy: 'paid',
      freeNote: 'مدفوع دائماً. معطّل في وضع «مجاني 100%». لتفعيله: فعّل الوضع المميز، وحدّد سقف إنفاق أكبر من 0$، ووافق على كل عملية.',
      modelsPath: '/models',
      parseModels: j => (j.data || []).map(m => ({ id: m.id, name: m.display_name || m.id })),
      // تقدير تقريبي قابل للتعديل من الإعدادات (دولار لكل مليون رمز)
      price: { in: 3, out: 15 }
    }
  ];
  const byId = Object.fromEntries(PROVIDERS.map(p => [p.id, p]));

  /* ---------- النقل ---------- */
  function resolve(v, c) { return typeof v === 'function' ? v(c || {}) : v; }

  /* يبني دالة طلب لمزوّد بعينه.
   * ctx: { cfg (إعداد المزوّد), key, relay:{url,token}, fetchImpl, nativeFetch, env:{online,pageProtocol}, timeoutMs } */
  function transport(p, ctx) {
    const cfg = ctx.cfg || {};
    const fetchImpl = ctx.nativeFetch || ctx.fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    return async function http(path, opts) {
      const upstream = resolve(p.upstream, cfg);
      let url = /^https?:/.test(path) ? path : upstream + path;
      const headers = Object.assign({}, opts.headers || {});
      if (ctx.key && p.format !== 'anthropic') headers.authorization = 'Bearer ' + ctx.key;
      if (opts.body) headers['content-type'] = 'application/json';
      Object.assign(headers, resolve(p.headers, cfg) || {});
      if (!p.cors && !ctx.nativeFetch) {
        if (!ctx.relay || !ctx.relay.url) throw new ProviderError('needs_relay', CODE_AR.needs_relay);
        url = ctx.relay.url.replace(/\/$/, '') + '/p/' + p.id + url.slice(upstream.length);
        if (ctx.relay.token) headers['x-relay-token'] = ctx.relay.token;
      }
      const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const to = ac && setTimeout(() => ac.abort(), opts.timeoutMs || ctx.timeoutMs || 120000);
      let r;
      try {
        r = await fetchImpl(url, { method: opts.method || 'POST', headers, body: opts.body ? JSON.stringify(opts.body) : undefined, signal: ac && ac.signal });
      } catch (e) {
        throw classifyNetwork(e, url, ctx.env);
      } finally { if (to) clearTimeout(to); }
      const raw = await r.text();
      let json = {};
      try { json = raw ? JSON.parse(raw) : {}; } catch { json = { message: raw.slice(0, 300) }; }
      if (!r.ok) throw classifyHTTP(r.status, json, r.headers, p);
      return { json, headers: r.headers, status: r.status };
    };
  }

  function cleanText(t) {
    return String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();
  }

  /* طلب كتابة موحّد. يعيد { text, usage, quota } */
  async function chat(p, ctx, { model, system, prompt, maxTokens = 1500, temperature = 0.9 }) {
    if (p.format === 'webllm') {
      if (!ctx.webllm) throw new ProviderError('unsupported', CODE_AR.unsupported);
      const r = await ctx.webllm.chat({ model, system, prompt, maxTokens, temperature });
      return { text: cleanText(r.text), usage: r.usage || {} };
    }
    const http = transport(p, ctx);
    const mt = isReasoning(model) ? Math.min(8000, Math.max(maxTokens * 3, 2000)) : maxTokens;
    if (p.format === 'anthropic') {
      const r = await http('/messages', {
        headers: { 'x-api-key': ctx.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: { model, max_tokens: maxTokens, temperature, system, messages: [{ role: 'user', content: prompt }] }
      });
      const text = (r.json.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
      if (!text.trim()) throw new ProviderError('empty', CODE_AR.empty);
      return { text, usage: { in: r.json.usage && r.json.usage.input_tokens, out: r.json.usage && r.json.usage.output_tokens }, quota: parseQuota(r.headers) };
    }
    const body = Object.assign({
      model, temperature, max_tokens: mt,
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }]
    }, resolve(p.body, ctx.cfg) || {});
    const r = await http(resolve(p.chatPath, ctx.cfg) || '/chat/completions', { body });
    const ch = r.json.choices && r.json.choices[0];
    const msg = ch && ch.message || {};
    let text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map(c => c.text || '').join('') : '';
    text = cleanText(text);
    if (!text) throw new ProviderError('empty', CODE_AR.empty + (ch && ch.finish_reason === 'length' ? ' (نفدت الرموز في التفكير)' : ''));
    const u = r.json.usage || {};
    return { text, usage: { in: u.prompt_tokens, out: u.completion_tokens }, quota: parseQuota(r.headers) };
  }

  async function listModels(p, ctx) {
    if (p.format === 'webllm') return ctx.webllm ? ctx.webllm.list() : [];
    const http = transport(p, ctx);
    const path = p.modelsUrl || resolve(p.modelsPath, ctx.cfg) || '/models';
    const r = await http(path, { method: 'GET', timeoutMs: 30000 });
    return p.parseModels(r.json).map(m => Object.assign({ prior: prior(m.id) }, m));
  }

  const api = { PROVIDERS, byId, ProviderError, CODE_AR, transport, chat, listModels, parseQuota, classifyHTTP, classifyNetwork, prior, isReasoning, durationMs, cleanText, NON_CHAT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AtabaProviders = api;
})(typeof window !== 'undefined' ? window : globalThis);
