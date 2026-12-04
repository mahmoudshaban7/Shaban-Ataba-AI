/* الموجّه: يختار أفضل نموذج مجاني متاح لكل مهمة، وينتقل تلقائياً إلى التالي عند
 * تجاوز الحدود أو الأعطال، ويمنع أي طلب قد يسبب تكلفة دون موافقة صريحة.
 *
 * قواعد «0$» (تُطبّق قبل كل طلب، لا عند الإعداد فقط):
 *  1. OpenRouter: النموذج يجب أن يكون سعره 0 في القائمة الرسمية، ويُرسل سقف سعر 0 مع الطلب.
 *  2. Groq وCohere وSambaNova وNVIDIA وCloudflare: لا تُستعمل إلا بعد أن يؤكد المستخدم أن حسابه
 *     على الخطة المجانية (هذه المنصات لا تكشف نوع الخطة عبر الواجهة البرمجية).
 *  3. Claude: مدفوع. مستحيل في وضع «مجاني». في الوضع المميز يحتاج سقف إنفاق > 0 وموافقة لكل عملية.
 *  4. أي رد 402 أو رسالة رصيد/فوترة يوقف ذلك المسار فوراً ولا يُعاد المحاولة.
 *  5. النماذج المحلية مجانية دائماً.
 */
(function (root) {
  'use strict';
  const P = (typeof module !== 'undefined' && module.exports) ? require('./providers.js') : root.AtabaProviders;
  const { ProviderError, CODE_AR } = P;

  const TASKS = {
    plan: 'تخطيط المحاورة', round: 'جولات المحاورة', compose: 'تأليف الأبيات', review: 'التقييم والنقد', test: 'اختبار الاتصال'
  };
  const today = () => new Date().toISOString().slice(0, 10);
  const mkey = (pid, mid) => pid + '::' + mid;

  function defaults() {
    return {
      v: 2,
      mode: 'free',          // free | premium
      spendCapUSD: 0,        // الحد الأقصى المسموح للإنفاق
      spentUSD: 0,           // تقدير ما أُنفق على المحرك المميز
      auto: true,            // اختيار تلقائي لأفضل نموذج
      pins: {},              // task -> "provider::model"
      providers: {},         // id -> { enabled, attestFree, accountId, baseUrl, models:[], discoveredAt, lastError, quota, keyInfo }
      disabledModels: {},    // "provider::model" -> true (عطّله المستخدم)
      scores: {},            // "provider::model" -> { overall, compose, round, plan, review, ms, at }
      health: {},            // "provider::model" أو "provider" -> { until, code, fails }
      usage: { day: today(), byProvider: {} },
      log: [],
      relay: { url: '' },
      anthropicPrice: { in: 3, out: 15 }
    };
  }

  function create(opts) {
    const storage = opts.storage;             // { load():obj|null, save(obj) }
    const getSecret = opts.getSecret;         // async (name) => string|''
    const hooks = opts.hooks || {};           // approvePaid(info) => Promise<bool>, onEvent(evt)
    const env = opts.env || (() => ({ online: true, pageProtocol: 'https:' }));
    let s = Object.assign(defaults(), storage.load() || {});
    const save = () => storage.save(s);
    const emit = e => { try { hooks.onEvent && hooks.onEvent(e); } catch (_) { /* واجهة */ } };
    const pcfg = id => (s.providers[id] = s.providers[id] || { enabled: true, attestFree: false, models: [] });

    function rollDay() {
      if (s.usage.day !== today()) s.usage = { day: today(), byProvider: {} };
    }

    /* ---------- سياسة التكلفة ---------- */
    function costCheck(p, model) {
      const c = pcfg(p.id);
      if (p.costPolicy === 'free') return { ok: true };
      if (p.costPolicy === 'per_model') {
        const m = (c.models || []).find(x => x.id === model);
        if (!m) return { ok: false, why: 'النموذج غير موجود في القائمة المكتشفة؛ لا يمكن التحقق من سعره' };
        return m.free ? { ok: true } : { ok: false, why: 'نموذج مدفوع في OpenRouter' };
      }
      if (p.costPolicy === 'account') {
        return c.attestFree ? { ok: true } : { ok: false, why: 'لم تؤكد أن حسابك في ' + p.name + ' على الخطة المجانية' };
      }
      if (p.costPolicy === 'paid') {
        if (s.mode !== 'premium') return { ok: false, why: 'وضع «مجاني 100%» يمنع المحرك المدفوع' };
        if (!(s.spendCapUSD > s.spentUSD)) return { ok: false, why: `سقف الإنفاق ${s.spendCapUSD}$ بلغ حده (المُنفق ${s.spentUSD.toFixed(3)}$)` };
        return { ok: true, paid: true };
      }
      return { ok: false, why: 'سياسة تكلفة غير معروفة' };
    }

    function healthOf(k) {
      const h = s.health[k];
      return h && h.until > Date.now() ? h : null;
    }
    function cool(k, ms, code) {
      const h = s.health[k] || { fails: 0 };
      s.health[k] = { until: Date.now() + ms, code, fails: (h.fails || 0) + 1 };
    }

    function score(pid, mid, task) {
      const sc = s.scores[mkey(pid, mid)];
      const m = (pcfg(pid).models || []).find(x => x.id === mid);
      const base = m ? (m.prior || P.prior(mid)) : P.prior(mid);
      if (!sc) return { v: base, measured: false };
      const v = sc[task] != null ? sc[task] : sc.overall;
      return { v: v != null ? v : base, measured: true };
    }

    /* قائمة المرشحين لمهمة، مرتبة. كل عنصر: {p, model, score, reason?} */
    async function candidates(task, { includeBlocked } = {}) {
      const out = [];
      for (const p of P.PROVIDERS) {
        const c = pcfg(p.id);
        if (!c.enabled) continue;
        if (p.id === 'webllm' && !(opts.webllm && opts.webllm.available())) continue;
        const key = p.keyOptional ? (await getSecret('key.' + p.id)) || '' : await getSecret('key.' + p.id);
        if (!key && !p.keyOptional) { if (includeBlocked) out.push({ p, model: null, blocked: CODE_AR.no_key }); continue; }
        if (p.needsAccount && !c.accountId) { if (includeBlocked) out.push({ p, model: null, blocked: 'أدخل رقم الحساب' }); continue; }
        const ph = healthOf(p.id);
        for (const m of c.models || []) {
          if (s.disabledModels[mkey(p.id, m.id)]) continue;
          if (p.id === 'webllm' && !m.cached) continue; // لا تنزيل مفاجئ لغيغابايتات
          const cc = costCheck(p, m.id);
          const h = ph || healthOf(mkey(p.id, m.id));
          const sc = score(p.id, m.id, task);
          const item = { p, model: m.id, score: sc.v, measured: sc.measured, paid: !!cc.paid };
          if (!cc.ok) { if (includeBlocked) out.push(Object.assign(item, { blocked: cc.why })); continue; }
          if (h) { if (includeBlocked) out.push(Object.assign(item, { blocked: (CODE_AR[h.code] || h.code) + ' — حتى ' + new Date(h.until).toLocaleTimeString('ar') })); continue; }
          out.push(item);
        }
      }
      const ready = out.filter(x => !x.blocked);
      // المدفوع في آخر القائمة دائماً، حتى لو كان أعلى جودة
      ready.sort((a, b) => (a.paid - b.paid) || (b.score - a.score) || ((b.measured ? 1 : 0) - (a.measured ? 1 : 0)));
      const pin = s.pins[task];
      if (pin && !s.auto) {
        const i = ready.findIndex(x => mkey(x.p.id, x.model) === pin);
        if (i > 0) ready.unshift(ready.splice(i, 1)[0]);
      }
      return includeBlocked ? ready.concat(out.filter(x => x.blocked)) : ready;
    }

    async function ctxFor(p) {
      const c = pcfg(p.id);
      return {
        cfg: c, key: await getSecret('key.' + p.id),
        relay: { url: s.relay.url, token: await getSecret('relay.token') },
        fetchImpl: opts.fetchImpl, nativeFetch: opts.nativeFetch, env: env(), webllm: opts.webllm
      };
    }

    function record(p, model, task, ok, ms, extra) {
      rollDay();
      const u = s.usage.byProvider[p.id] = s.usage.byProvider[p.id] || { req: 0, ok: 0, tokIn: 0, tokOut: 0, errors: 0 };
      u.req++; ok ? u.ok++ : u.errors++;
      if (extra && extra.usage) { u.tokIn += extra.usage.in || 0; u.tokOut += extra.usage.out || 0; }
      s.log.unshift({ t: Date.now(), task, provider: p.id, model, ok, ms, code: extra && extra.code, tokIn: extra && extra.usage && extra.usage.in, tokOut: extra && extra.usage && extra.usage.out });
      s.log.length = Math.min(s.log.length, 60);
    }

    function onFailure(p, model, e) {
      const mk = mkey(p.id, model);
      const ra = e.retryAfterMs;
      switch (e.code) {
        case 'rate_limit': cool(mk, Math.min(ra || 60000, 3600000), e.code); break;
        case 'quota': cool(p.costPolicy === 'per_model' ? p.id : mk, Math.min(ra || 6 * 3600000, 24 * 3600000), e.code); break;
        case 'payment': cool(p.costPolicy === 'per_model' ? mk : p.id, 24 * 3600000, e.code); break;
        case 'auth': cool(p.id, 3600000, e.code); break;
        case 'needs_relay': case 'mixed_content': cool(p.id, 10 * 60000, e.code); break;
        case 'offline': cool(p.id, 15000, e.code); break;
        case 'network': case 'timeout': cool(p.id, 2 * 60000, e.code); break;
        case 'not_found': cool(mk, 7 * 24 * 3600000, e.code); break;
        case 'bad_request': cool(mk, 6 * 3600000, e.code); break;
        default: cool(mk, 30000, e.code || 'server');
      }
      pcfg(p.id).lastError = { at: Date.now(), code: e.code, msg: e.message, detail: e.detail, model };
    }

    /* الطلب الرئيسي مع الانتقال التلقائي. opts.approvalScope: كائن يتشارك الموافقة على الدفع داخل عملية واحدة. */
    async function complete({ task = 'compose', system, prompt, maxTokens, temperature, only, approvalScope, maxTries = 6 }) {
      rollDay();
      let list = await candidates(task);
      if (only) list = list.filter(x => mkey(x.p.id, x.model) === only || x.p.id === only);
      let offline = env().online === false;
      if (offline) list = list.filter(x => x.p.kind === 'local');
      if (!list.length) {
        const all = await candidates(task, { includeBlocked: true });
        // الأسباب المفيدة أولاً (مزوّد عنده مفتاح لكنه محجوب)، ثم «لا يوجد مفتاح»
        const sorted = all.slice().sort((a, b) => (a.blocked === CODE_AR.no_key) - (b.blocked === CODE_AR.no_key));
        const reasons = [...new Set(sorted.map(x => `${x.p.name}: ${x.blocked}`))].slice(0, 8);
        throw new ProviderError('no_model', (offline ? 'الجهاز غير متصل، ولا يوجد نموذج محلي منزّل. نزّل نموذجاً من الإعدادات ← التشغيل المحلي.' : 'لا يوجد نموذج مجاني متاح الآن.') + (reasons.length ? '\n' + reasons.join('\n') : '\nأضف مفتاحاً مجانياً واحداً على الأقل من الإعدادات ← المحركات.'));
      }
      const errors = [];
      const triedProviders = {};
      for (const c of list) {
        if (errors.length >= maxTries) break;
        if ((triedProviders[c.p.id] || 0) >= 3) continue;
        if (offline && c.p.kind !== 'local') continue;
        if (healthOf(c.p.id) || healthOf(mkey(c.p.id, c.model))) continue; // حُجب أثناء هذه العملية
        // إعادة التحقق قبل الإرسال مباشرة
        const cc = costCheck(c.p, c.model);
        if (!cc.ok) continue;
        if (cc.paid) {
          const pr = s.anthropicPrice || c.p.price;
          const est = ((String(system || '').length + String(prompt || '').length) / 2.5 * pr.in + (maxTokens || 1500) * pr.out) / 1e6;
          if (s.spentUSD + est > s.spendCapUSD) { errors.push(`${c.p.name}: الطلب قد يتجاوز سقف الإنفاق (${s.spendCapUSD}$)`); continue; }
          const scope = approvalScope || {};
          if (!scope.paidApproved) {
            const ok = hooks.approvePaid ? await hooks.approvePaid({ provider: c.p.name, model: c.model, task, capUSD: s.spendCapUSD, spentUSD: s.spentUSD }) : false;
            if (!ok) { errors.push(`${c.p.name}: لم تُمنح الموافقة على الدفع`); continue; }
            scope.paidApproved = true;
          }
        }
        triedProviders[c.p.id] = (triedProviders[c.p.id] || 0) + 1;
        emit({ type: 'try', provider: c.p.id, providerName: c.p.name, model: c.model, task });
        const t0 = Date.now();
        try {
          const r = await P.chat(c.p, await ctxFor(c.p), { model: c.model, system, prompt, maxTokens, temperature });
          const ms = Date.now() - t0;
          if (r.quota) pcfg(c.p.id).quota = r.quota;
          if (cc.paid && r.usage) {
            const pr = s.anthropicPrice || c.p.price;
            s.spentUSD += ((r.usage.in || 0) * pr.in + (r.usage.out || 0) * pr.out) / 1e6;
          }
          delete s.health[mkey(c.p.id, c.model)];
          record(c.p, c.model, task, true, ms, { usage: r.usage });
          save();
          emit({ type: 'ok', provider: c.p.id, providerName: c.p.name, model: c.model, task, ms });
          return { text: r.text, provider: c.p.id, model: c.model, ms };
        } catch (e0) {
          const e = e0 instanceof ProviderError ? e0 : new ProviderError('server', e0.message || String(e0));
          onFailure(c.p, c.model, e);
          record(c.p, c.model, task, false, Date.now() - t0, { code: e.code });
          save();
          errors.push(`${c.p.name} · ${c.model}: ${e.message}${e.detail ? ' — ' + e.detail.slice(0, 120) : ''}`);
          emit({ type: 'fail', provider: c.p.id, model: c.model, code: e.code, message: e.message });
          if (e.code === 'auth' || e.code === 'needs_relay' || e.code === 'mixed_content' || e.code === 'offline') triedProviders[c.p.id] = 99;
          if (e.code === 'offline') offline = true;
        }
      }
      throw new ProviderError('all_failed', 'فشلت كل المحاولات:\n' + errors.join('\n'));
    }

    async function discover(id) {
      const p = P.byId[id];
      const c = pcfg(id);
      try {
        const models = await P.listModels(p, await ctxFor(p));
        const keep = Object.fromEntries((c.models || []).map(m => [m.id, m]));
        c.models = models.map(m => Object.assign({}, keep[m.id] || {}, m));
        if (p.costPolicy === 'per_model') c.models.sort((a, b) => (b.free - a.free) || (b.prior - a.prior));
        else c.models.sort((a, b) => b.prior - a.prior);
        c.discoveredAt = Date.now(); c.lastError = null;
        if (p.keyInfo && (await getSecret('key.' + id))) {
          try { c.keyInfo = await p.keyInfo(P.transport(p, await ctxFor(p))); } catch (_) { /* اختياري */ }
        }
        save();
        return { ok: true, count: c.models.length, free: c.models.filter(m => m.free !== false).length };
      } catch (e) {
        c.lastError = { at: Date.now(), code: e.code, msg: e.message, detail: e.detail };
        save();
        return { ok: false, error: e.message, code: e.code };
      }
    }

    async function testProvider(id) {
      const r = await discover(id);
      if (!r.ok) return r;
      const t = await complete({ task: 'test', system: 'أجب بكلمة واحدة فقط.', prompt: 'قل: جاهز', maxTokens: 30, temperature: 0, only: id, maxTries: 3 }).catch(e => ({ error: e.message }));
      return Object.assign(r, t.error ? { ok: false, error: t.error } : { reply: t.text.slice(0, 40), model: t.model, ms: t.ms });
    }

    function quotaView(id) {
      rollDay();
      const p = P.byId[id], c = pcfg(id), u = s.usage.byProvider[id] || { req: 0, ok: 0, errors: 0, tokIn: 0, tokOut: 0 };
      const lines = [`اليوم: ${u.req} طلب (${u.ok} ناجح) · ${u.tokIn + u.tokOut} رمز`];
      const q = c.quota;
      if (q) {
        if (q.remainingReq != null) lines.push(`المتبقي من الطلبات: ${q.remainingReq}${q.limitReq != null ? ' من ' + q.limitReq : ''}${q.resetReq ? ' · يتجدد بعد ' + q.resetReq : ''}`);
        if (q.remainingTok != null) lines.push(`المتبقي من الرموز: ${q.remainingTok}${q.limitTok != null ? ' من ' + q.limitTok : ''}`);
      }
      if (c.keyInfo) {
        const k = c.keyInfo;
        if (k.freeDaily) lines.push(`طلبات النماذج المجانية اليوم: ${k.freeDaily.used ?? '?'} من ${k.freeDaily.limit} (المتبقي ${k.freeDaily.remaining ?? '?'})`);
        if (k.isFreeTier != null) lines.push(k.isFreeTier ? 'حساب مجاني (لم يُشترَ رصيد)' : 'حساب فيه رصيد مشترى — النماذج المدفوعة تبقى محجوبة');
      }
      if (p.costPolicy === 'paid') lines.push(`المُنفق تقديراً: ${s.spentUSD.toFixed(4)}$ من سقف ${s.spendCapUSD}$`);
      return lines;
    }

    return {
      TASKS, get state() { return s; }, save, candidates, complete, discover, testProvider, costCheck, quotaView, pcfg, mkey,
      setScore(pid, mid, sc) { s.scores[mkey(pid, mid)] = Object.assign({ at: Date.now() }, sc); save(); },
      clearHealth(id) { for (const k of Object.keys(s.health)) if (!id || k === id || k.startsWith(id + '::')) delete s.health[k]; save(); },
      update(fn) { fn(s); save(); },
      reset() { s = defaults(); save(); }
    };
  }

  const api = { create, TASKS, defaults };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AtabaRouter = api;
})(typeof window !== 'undefined' ? window : globalThis);
