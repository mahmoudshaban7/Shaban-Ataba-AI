/* واجهة «المحركات»: المفاتيح، والنماذج، واختبار الاتصال، والحصص، والاستهلاك، والقياس، والتشغيل المحلي. */
(function (root) {
  'use strict';
  const P = root.AtabaProviders, R = root.AtabaRouter, KS = root.AtabaKeyStore, L = root.AtabaLocal, B = root.AtabaBench, AI = root.AtabaAI;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let router, toast = m => console.log(m), onStatus = () => {};
  const provMsg = {};   // رسائل كل مزوّد تبقى بعد إعادة الرسم
  function setMsg(pid, text) { provMsg[pid] = text; const m = $(`.prov[data-p="${pid}"] [data-msg]`); if (m) m.textContent = text; }

  function nativeFetch() {
    if (root.atabaNative && root.atabaNative.fetch) return root.atabaNative.fetch;              // Electron: طلبات من العملية الرئيسية، بلا CORS
    const C = root.Capacitor;
    if (C && C.isNativePlatform && C.isNativePlatform()) return root.fetch.bind(root);           // تطبيق الآيباد: CapacitorHttp أصلي، بلا CORS
    return null;
  }
  const isNative = () => !!nativeFetch();

  /* ---------- الترحيل من الإصدار 0.1 ---------- */
  async function migrate() {
    let old;
    try { old = JSON.parse(localStorage.getItem('ataba.settings') || 'null'); } catch { old = null; }
    if (!old || old.migrated) return;
    if (old.anthropicKey) {
      await KS.set('key.anthropic', old.anthropicKey);
      router.update(s => { const c = s.providers.anthropic = s.providers.anthropic || { enabled: true, models: [] }; c.models = [{ id: old.anthropicModel || 'claude-sonnet-5-5', name: old.anthropicModel || 'claude-sonnet-5-5', prior: 90 }]; });
    }
    if (old.openaiBase || old.openaiModel) {
      if (old.openaiKey) await KS.set('key.local', old.openaiKey);
      router.update(s => { const c = s.providers.local = s.providers.local || { enabled: true, models: [] }; c.baseUrl = old.openaiBase; if (old.openaiModel) c.models = [{ id: old.openaiModel, name: old.openaiModel, prior: P.prior(old.openaiModel) }]; });
    }
    localStorage.setItem('ataba.settings', JSON.stringify({ migrated: true, at: Date.now() }));   // حُذف المفتاح الصريح من التخزين
    if (old.anthropicKey) toast('نُقل مفتاح Claude إلى الخزنة المشفرة. Claude صار محركاً مميزاً معطلاً في الوضع المجاني.');
  }

  /* ---------- التهيئة ---------- */
  async function init(opts) {
    toast = opts.toast || toast; onStatus = opts.onStatus || onStatus;
    router = R.create({
      storage: {
        load() { try { return JSON.parse(localStorage.getItem('ataba.engine') || 'null'); } catch { return null; } },
        save(s) { try { localStorage.setItem('ataba.engine', JSON.stringify(s)); } catch { /* ممتلئ */ } }
      },
      getSecret: k => KS.get(k),
      nativeFetch: nativeFetch(),
      env: () => ({ online: navigator.onLine, pageProtocol: location.protocol }),
      webllm: L,
      hooks: {
        approvePaid: async info => root.confirm(`تنبيه تكلفة\n\nهذه العملية ستستعمل ${info.provider} (${info.model}) وهو محرك مدفوع.\nسقف الإنفاق: ${info.capUSD}$ · المُنفق حتى الآن تقديراً: ${info.spentUSD.toFixed(4)}$\n\nهل توافق على استعماله في هذه العملية فقط؟`),
        onEvent: e => { onStatus(e); if (e.type === 'ok' || e.type === 'fail') scheduleRender(); }
      }
    });
    AI.setRouter(router);
    await migrate();
    bind();
    render();
    // اكتشاف تلقائي يومي للنماذج المجانية لكل مزوّد عنده مفتاح
    autoDiscover();
    return router;
  }

  async function autoDiscover(force) {
    const jobs = [];
    for (const p of P.PROVIDERS) {
      const c = router.pcfg(p.id);
      if (!c.enabled || p.id === 'webllm') continue;
      if (p.costPolicy === 'paid' && router.state.mode !== 'premium') continue; // لا اتصال بالمدفوع في الوضع المجاني إطلاقاً
      const stale = !c.discoveredAt || Date.now() - c.discoveredAt > 24 * 3600000;
      if (!force && !stale) continue;
      if (p.id === 'local' && !c.baseUrl && !(c.models || []).length) continue;
      if (!p.keyOptional && p.modelsNeedsKey !== false && !(await KS.has('key.' + p.id))) continue;
      if (p.needsAccount && !c.accountId) continue;
      if (!p.cors && !isNative() && !router.state.relay.url) continue;
      jobs.push(router.discover(p.id));
    }
    if (L.available() && (force || !router.pcfg('webllm').discoveredAt)) jobs.push(router.discover('webllm').catch(() => {}));
    await Promise.allSettled(jobs);
    render();
  }

  let renderT = null;
  function scheduleRender() { clearTimeout(renderT); renderT = setTimeout(render, 300); }

  /* ---------- العرض ---------- */
  async function render() {
    if (!router || !$('#eng-root')) return;
    renderMode(); renderRelay(); await renderProviders(); await renderRoutes(); renderBench(); renderLocal(); renderLog();
  }

  function renderMode() {
    const s = router.state;
    $('#eng-mode').innerHTML = `
      <div class="banner ${s.mode === 'free' ? 'ok' : 'warn'}">
        ${s.mode === 'free' ? '<b>الوضع: مجاني 100%</b> · الحد الأقصى للإنفاق 0$. لا يُرسل أي طلب إلى نموذج مدفوع.' : `<b>الوضع المميز مفعّل</b> · سقف الإنفاق ${s.spendCapUSD}$ · المُنفق تقديراً ${s.spentUSD.toFixed(4)}$ · يُطلب إذنك عند كل عملية تستعمل Claude.`}
      </div>
      <label class="inline"><input type="radio" name="eng-mode" value="free" ${s.mode === 'free' ? 'checked' : ''}> مجاني 100% (الافتراضي)</label>
      <label class="inline"><input type="radio" name="eng-mode" value="premium" ${s.mode === 'premium' ? 'checked' : ''}> السماح بالمحرك المميز Claude عند الموافقة</label>
      <div class="row ${s.mode === 'premium' ? '' : 'hidden'}" id="eng-cap-row">
        <label>سقف الإنفاق بالدولار <input id="eng-cap" type="number" min="0" step="0.5" value="${s.spendCapUSD}"></label>
        <label>سعر الإدخال/مليون رمز <input id="eng-pin" type="number" min="0" step="0.1" value="${s.anthropicPrice.in}"></label>
        <label>سعر الإخراج/مليون رمز <input id="eng-pout" type="number" min="0" step="0.1" value="${s.anthropicPrice.out}"></label>
        <button id="eng-spent-reset" class="ghost">صفّر عدّاد الإنفاق</button>
      </div>
      <p class="hint">التكلفة تقدير محلي من عدد الرموز. راجع الفاتورة الفعلية في console.anthropic.com. القيم الافتراضية للأسعار قابلة للتعديل.</p>`;
  }

  function renderRelay() {
    const s = router.state;
    $('#eng-relay').innerHTML = isNative()
      ? '<p class="hint">تعمل الآن من التطبيق الأصلي: كل المزوّدين متاحون مباشرة دون وسيط.</p>'
      : `<p class="hint">SambaNova وNVIDIA وCloudflare تحجب طلبات المتصفح (CORS)، وهذا سبب «Load failed». الوسيط عامل صغير مجاني على حسابك في Cloudflare يمرر الطلب إلى الواجهة الرسمية فقط، ولا يحفظ المفاتيح. طريقة النشر في <a href="https://github.com/mahmoudshaban7/Shaban-Ataba-AI/blob/main/relay/README.md" target="_blank" rel="noopener">relay/README.md</a>.</p>
        <label>عنوان الوسيط <input id="eng-relay-url" placeholder="https://ataba-relay.<اسمك>.workers.dev" value="${esc(s.relay.url)}"></label>
        <label>رمز الوسيط السري <input id="eng-relay-token" type="password" placeholder="•••• (محفوظ)" autocomplete="off"></label>
        <div class="row end"><button id="eng-relay-test" class="ghost">اختبر الوسيط</button><button id="eng-relay-save" class="primary">احفظ</button></div>
        <div id="eng-relay-msg" class="hint"></div>`;
  }

  async function providerStatus(p, c) {
    const hasKey = await KS.has('key.' + p.id);
    if (!c.enabled) return ['off', 'معطّل'];
    if (p.id === 'webllm') {
      if (!L.available()) return ['err', 'لا يدعم WebGPU'];
      return (c.models || []).some(m => m.cached) ? ['ok', 'جاهز دون إنترنت'] : ['warn', 'لم يُنزّل نموذج'];
    }
    if (!hasKey && !p.keyOptional) return ['off', 'لا مفتاح'];
    if (p.needsAccount && !c.accountId) return ['warn', 'أدخل رقم الحساب'];
    if (!p.cors && !isNative() && !router.state.relay.url) return ['warn', 'يحتاج الوسيط'];
    if (p.costPolicy === 'account' && !c.attestFree) return ['warn', 'أكّد الخطة المجانية'];
    if (p.costPolicy === 'paid' && router.state.mode !== 'premium') return ['off', 'محجوب في الوضع المجاني'];
    const h = router.state.health[p.id];
    if (h && h.until > Date.now()) return ['err', P.CODE_AR[h.code] || h.code];
    if (!(c.models || []).length) return ['warn', 'لم تُكتشف النماذج'];
    const usable = (c.models || []).filter(m => router.costCheck(p, m.id).ok).length;
    return usable ? ['ok', `جاهز · ${usable} نموذج`] : ['warn', 'لا نموذج مجاني'];
  }

  async function renderProviders() {
    const box = $('#eng-providers');
    const open = new Set($$('.prov[open]', box).map(d => d.dataset.p));
    const html = [];
    for (const p of P.PROVIDERS) {
      const c = router.pcfg(p.id);
      const [st, stText] = await providerStatus(p, c);
      const key = p.format === 'webllm' ? '' : await KS.get('key.' + p.id);
      const models = c.models || [];
      const shownModels = p.costPolicy === 'per_model' ? models.filter(m => m.free) : models;
      const hiddenPaid = models.length - shownModels.length;
      html.push(`<details class="prov" data-p="${p.id}" ${open.has(p.id) ? 'open' : ''}>
        <summary><span class="pill ${st}">${esc(stText)}</span><b>${esc(p.name)}</b>
          <span class="tag">${p.kind === 'local' ? 'محلي' : p.kind === 'premium' ? 'مدفوع' : p.cors ? 'سحابي' : 'سحابي · يحتاج وسيطاً في المتصفح'}</span></summary>
        <div class="prov-body">
          <label class="inline"><input type="checkbox" data-f="enabled" ${c.enabled ? 'checked' : ''}> مفعّل</label>
          ${p.format === 'webllm' ? '<p class="hint">انظر قسم «التشغيل المحلي» أدناه.</p>' : `
          <div class="row">
            <label class="grow">المفتاح ${p.keyOptional ? '(اختياري)' : ''}
              <input data-f="key" type="password" autocomplete="off" placeholder="${key ? 'محفوظ: ' + esc(KS.mask(key)) : (p.keyPrefix ? p.keyPrefix + '…' : '')}"></label>
            <button data-a="savekey">احفظ المفتاح</button>
            ${key ? '<button data-a="delkey" class="ghost">احذفه</button>' : ''}
          </div>
          ${p.keysUrl ? `<p class="hint">احصل على مفتاح من الموقع الرسمي: <a href="${p.keysUrl}" target="_blank" rel="noopener">${new URL(p.keysUrl).host}</a></p>` : ''}
          ${p.needsAccount ? `<label>رقم الحساب (Account ID) <input data-f="accountId" value="${esc(c.accountId || '')}"></label>` : ''}
          ${p.id === 'local' ? `<label>العنوان <input data-f="baseUrl" value="${esc(c.baseUrl || 'http://localhost:11434/v1')}"></label>` : ''}`}
          <p class="hint">${esc(p.freeNote)}</p>
          ${p.costPolicy === 'account' ? `<label class="inline attest"><input type="checkbox" data-f="attestFree" ${c.attestFree ? 'checked' : ''}> أؤكد أن هذا الحساب على الخطة المجانية دون وسيلة دفع، وأنه لن يُحاسَب. ${p.billingUrl ? `<a href="${p.billingUrl}" target="_blank" rel="noopener">تحقق من صفحة الفوترة</a>` : ''}</label>` : ''}
          ${!p.cors && !isNative() ? '<p class="hint warn-t">في المتصفح وتطبيق الشاشة الرئيسية يمر هذا المزوّد عبر الوسيط. في نسخة سطح المكتب والتطبيق الأصلي يعمل مباشرة.</p>' : ''}
          ${p.format !== 'webllm' ? `<div class="row"><button data-a="discover" class="ghost">اكتشف النماذج</button><button data-a="test" class="ghost">اختبر الاتصال</button></div>` : ''}
          <div class="prov-msg hint" data-msg>${esc(provMsg[p.id] || '')}</div>
          <ul class="quota">${router.quotaView(p.id).map(l => `<li>${esc(l)}</li>`).join('')}</ul>
          ${c.lastError ? `<p class="hint err-t">آخر خطأ (${new Date(c.lastError.at).toLocaleTimeString('ar')}): ${esc(c.lastError.msg)} ${c.lastError.detail ? '— ' + esc(c.lastError.detail.slice(0, 160)) : ''}</p>` : ''}
          ${models.length && p.format !== 'webllm' ? `<details class="models"><summary>النماذج (${shownModels.length}${hiddenPaid ? ` مجاني · أُخفي ${hiddenPaid} مدفوع` : ''}) · آخر اكتشاف ${c.discoveredAt ? new Date(c.discoveredAt).toLocaleString('ar') : '—'}</summary>
            <table class="mtable"><tr><th></th><th>النموذج</th><th>الدرجة</th><th>الحالة</th></tr>
            ${shownModels.slice(0, 120).map(m => {
              const k = router.mkey(p.id, m.id), sc = router.state.scores[k], cc = router.costCheck(p, m.id), h = router.state.health[k];
              return `<tr><td><input type="checkbox" data-m="${esc(m.id)}" ${router.state.disabledModels[k] ? '' : 'checked'}></td>
                <td>${esc(m.name || m.id)}${m.name && m.name !== m.id ? `<br><small>${esc(m.id)}</small>` : ''}</td>
                <td>${sc ? `<b>${sc.overall}</b> <small>قيس</small>` : `${m.prior || P.prior(m.id)} <small>تقدير</small>`}</td>
                <td>${!cc.ok ? `<span class="pill off">${esc(cc.why)}</span>` : h && h.until > Date.now() ? `<span class="pill err">${esc(P.CODE_AR[h.code] || h.code)}</span>` : '<span class="pill ok">متاح</span>'}</td></tr>`;
            }).join('')}</table></details>` : ''}
        </div></details>`);
    }
    box.innerHTML = html.join('');
  }

  async function renderRoutes() {
    const s = router.state;
    const rows = [];
    for (const [t, label] of Object.entries(R.TASKS)) {
      if (t === 'test') continue;
      const list = await router.candidates(t);
      const top = list.slice(0, 3);
      const opts = list.slice(0, 40).map(x => `<option value="${esc(router.mkey(x.p.id, x.model))}" ${s.pins[t] === router.mkey(x.p.id, x.model) ? 'selected' : ''}>${esc(x.p.name)} · ${esc(x.model)} (${x.score})</option>`).join('');
      rows.push(`<tr><td>${label}</td><td>${top.length ? top.map((x, i) => `${i ? '<small>ثم</small> ' : ''}${esc(x.p.name)} · <b>${esc(x.model)}</b> <small>(${x.score}${x.measured ? '' : ' تقدير'})</small>`).join('<br>') : '<span class="pill err">لا يوجد نموذج متاح</span>'}</td>
        <td>${s.auto ? '' : `<select data-pin="${t}"><option value="">تلقائي</option>${opts}</select>`}</td></tr>`);
    }
    $('#eng-routes').innerHTML = `<label class="inline"><input type="checkbox" id="eng-auto" ${s.auto ? 'checked' : ''}> اختيار تلقائي لأفضل نموذج مجاني لكل مهمة (حسب نتائج القياس)</label>
      <table class="mtable"><tr><th>المهمة</th><th>الترتيب الحالي (مع الانتقال التلقائي عند الحد)</th><th></th></tr>${rows.join('')}</table>
      <div class="row"><button id="eng-discover-all" class="ghost">اكتشف كل النماذج المجانية الآن</button><button id="eng-health-reset" class="ghost">أعد المحاولة مع المحجوب مؤقتاً</button></div>`;
  }

  function renderBench() {
    const s = router.state;
    const rows = Object.entries(s.scores).sort((a, b) => b[1].overall - a[1].overall).slice(0, 40);
    $('#eng-bench-results').innerHTML = rows.length ? `<table class="mtable"><tr><th>النموذج</th><th>الكلي</th><th>تأليف</th><th>محاورة</th><th>تخطيط</th><th>زمن/طلب</th></tr>
      ${rows.map(([k, v]) => { const [pid, mid] = k.split('::'); return `<tr><td>${esc((P.byId[pid] || {}).name || pid)} · ${esc(mid)}</td><td><b>${v.overall}</b></td><td>${v.compose}</td><td>${v.round}</td><td>${v.plan}</td><td>${((v.ms || 0) / 1000).toFixed(1)} ث</td></tr>`; }).join('')}</table>
      <p class="hint">التأليف: بنية + جناس بمعانٍ مختلفة + قفلة + وزن تقريبي + لهجة. المحاورة: كل ذلك + الرد على بيت الخصم. التخطيط: صحة JSON وتماسك الجولات.</p>` : '<p class="hint">لم يُقَس أي نموذج بعد. القياس يستهلك 4 طلبات مجانية لكل نموذج.</p>';
  }

  async function renderLocal() {
    const box = $('#eng-local');
    if (!L.available()) {
      box.innerHTML = '<p class="hint">هذا المتصفح لا يدعم WebGPU، فلا يمكن تشغيل نموذج داخله. على الآيباد يلزم iPadOS 26 أو أحدث (Safari). على الحاسوب يمكن أيضاً استعمال Ollama (القسم «خادم محلي» أعلاه).</p>';
      return;
    }
    const c = router.pcfg('webllm');
    const models = c.models || [];
    box.innerHTML = `<p class="hint">يعمل دون إنترنت ودون مفتاح بعد التنزيل. الأفضل للعربية: عائلة Qwen3. النماذج الصغيرة أضعف كثيراً في الجناس؛ يستعملها التطبيق تلقائياً عند انقطاع الإنترنت فقط ما لم ترفع ترتيبها بالقياس.</p>
      <div class="row"><button id="eng-local-list" class="ghost">${models.length ? 'حدّث القائمة' : 'اعرض النماذج المتاحة'}</button></div>
      <div id="eng-local-msg" class="hint"></div>
      ${models.length ? `<table class="mtable"><tr><th>النموذج</th><th>الذاكرة</th><th></th></tr>${models.slice(0, 20).map(m => `<tr><td>${esc(m.name)}</td><td>${m.sizeMB ? (m.sizeMB / 1024).toFixed(1) + ' غ.ب' : '—'}</td>
        <td>${m.cached ? `<span class="pill ok">منزّل</span> <button data-ldel="${esc(m.id)}" class="ghost">احذف</button>` : `<button data-ldl="${esc(m.id)}">نزّل</button>`}</td></tr>`).join('')}</table>` : ''}`;
  }

  function renderLog() {
    const s = router.state;
    $('#eng-log').innerHTML = s.log.length ? `<table class="mtable"><tr><th>الوقت</th><th>المهمة</th><th>المحرك</th><th>النتيجة</th><th>الرموز</th></tr>
      ${s.log.slice(0, 30).map(l => `<tr><td>${new Date(l.t).toLocaleTimeString('ar')}</td><td>${esc(R.TASKS[l.task] || l.task)}</td><td>${esc((P.byId[l.provider] || {}).name || l.provider)} · ${esc(l.model)}</td>
        <td>${l.ok ? `<span class="pill ok">${(l.ms / 1000).toFixed(1)} ث</span>` : `<span class="pill err">${esc(P.CODE_AR[l.code] || l.code)}</span>`}</td><td>${(l.tokIn || 0) + (l.tokOut || 0) || ''}</td></tr>`).join('')}</table>` : '<p class="hint">لا طلبات بعد.</p>';
  }

  /* ---------- الأحداث ---------- */
  function bind() {
    const rootEl = $('#eng-root');
    rootEl.addEventListener('change', async e => {
      const t = e.target;
      if (t.name === 'eng-mode') {
        if (t.value === 'premium' && !root.confirm('الوضع المميز يسمح باستعمال Claude المدفوع بعد موافقتك على كل عملية، وضمن سقف إنفاق تحدده أنت (يبدأ من 0$). هل تريد المتابعة؟')) { t.checked = false; $('input[name=eng-mode][value=free]').checked = true; return; }
        router.update(s => { s.mode = t.value; }); render(); return;
      }
      if (t.id === 'eng-cap') { router.update(s => { s.spendCapUSD = Math.max(0, +t.value || 0); }); renderMode(); return; }
      if (t.id === 'eng-pin' || t.id === 'eng-pout') { router.update(s => { s.anthropicPrice = { in: +$('#eng-pin').value || 0, out: +$('#eng-pout').value || 0 }; }); return; }
      if (t.id === 'eng-auto') { router.update(s => { s.auto = t.checked; }); renderRoutes(); return; }
      if (t.dataset.pin) { router.update(s => { if (t.value) s.pins[t.dataset.pin] = t.value; else delete s.pins[t.dataset.pin]; }); renderRoutes(); return; }
      const prov = t.closest('.prov');
      if (!prov) return;
      const pid = prov.dataset.p;
      if (t.dataset.m !== undefined) { router.update(s => { const k = router.mkey(pid, t.dataset.m); if (t.checked) delete s.disabledModels[k]; else s.disabledModels[k] = true; }); return; }
      const f = t.dataset.f;
      if (f === 'enabled' || f === 'attestFree') { router.update(() => { router.pcfg(pid)[f] = t.checked; }); render(); }
      if (f === 'accountId' || f === 'baseUrl') { router.update(() => { router.pcfg(pid)[f] = t.value.trim(); }); render(); }
    });

    rootEl.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'eng-spent-reset') { if (root.confirm('تصفير عدّاد الإنفاق التقديري؟')) { router.update(s => { s.spentUSD = 0; }); renderMode(); } return; }
      if (b.id === 'eng-relay-save') {
        const url = $('#eng-relay-url').value.trim().replace(/\/$/, '');
        if (url && !/^https:\/\//.test(url)) return toast('عنوان الوسيط يجب أن يبدأ بـ https://');
        router.update(s => { s.relay.url = url; });
        const tok = $('#eng-relay-token').value.trim(); if (tok) await KS.set('relay.token', tok);
        router.clearHealth(); toast('حُفظ الوسيط'); render(); return;
      }
      if (b.id === 'eng-relay-test') return testRelay();
      if (b.id === 'eng-discover-all') { b.disabled = true; b.textContent = 'أكتشف...'; await autoDiscover(true); toast('اكتمل الاكتشاف'); return; }
      if (b.id === 'eng-health-reset') { router.clearHealth(); render(); return; }
      if (b.id === 'eng-bench-run') return runBench();
      if (b.id === 'eng-local-list') { $('#eng-local-msg').textContent = 'أحمّل قائمة النماذج...'; const r = await router.discover('webllm'); $('#eng-local-msg').textContent = r.ok ? '' : r.error; renderLocal(); return; }
      if (b.dataset.ldl) return localDownload(b.dataset.ldl, b);
      if (b.dataset.ldel) { if (root.confirm('حذف النموذج من الجهاز؟')) { await L.remove(b.dataset.ldel); await router.discover('webllm'); renderLocal(); } return; }
      if (b.id === 'eng-log-clear') { router.update(s => { s.log = []; }); renderLog(); return; }

      const prov = b.closest('.prov'); if (!prov) return;
      const pid = prov.dataset.p;
      if (b.dataset.a === 'savekey') {
        const v = $('[data-f=key]', prov).value.trim();
        if (!v) return toast('الصق المفتاح أولاً');
        if (/\s/.test(v) || v.length < 8) return toast('المفتاح غير صالح الشكل');
        await KS.set('key.' + pid, v);
        router.clearHealth(pid);
        if (pid === 'anthropic' && !(router.pcfg('anthropic').models || []).length) router.update(() => { router.pcfg('anthropic').models = [{ id: 'claude-sonnet-5-5', name: 'claude-sonnet-5-5', prior: 90 }]; });
        setMsg(pid, 'حُفظ في ' + KS.label + '. أكتشف النماذج...');
        const r = await router.discover(pid);
        setMsg(pid, r.ok ? `حُفظ المفتاح، واكتُشف ${r.count} نموذجاً${P.byId[pid].costPolicy === 'per_model' ? ` (${r.free} مجاني)` : ''}.` : 'حُفظ المفتاح، لكن تعذر الاكتشاف: ' + r.error);
        return render();
      }
      if (b.dataset.a === 'delkey') { if (root.confirm('حذف المفتاح من هذا الجهاز؟')) { await KS.remove('key.' + pid); render(); } return; }
      if (b.dataset.a === 'discover') {
        setMsg(pid, 'أكتشف...');
        const r = await router.discover(pid);
        setMsg(pid, r.ok ? `اكتُشف ${r.count} نموذجاً${P.byId[pid].costPolicy === 'per_model' ? ` (${r.free} مجاني)` : ''}.` : 'فشل: ' + r.error);
        return render();
      }
      if (b.dataset.a === 'test') {
        setMsg(pid, 'أختبر...');
        const r = await router.testProvider(pid);
        setMsg(pid, r.ok ? `يعمل ✓ ${r.model} ردّ «${r.reply}» في ${(r.ms / 1000).toFixed(1)} ث` : 'فشل: ' + r.error);
        return render();
      }
    });
  }

  async function testRelay() {
    const m = $('#eng-relay-msg');
    const url = ($('#eng-relay-url').value || router.state.relay.url).trim().replace(/\/$/, '');
    if (!url) { m.textContent = 'أدخل العنوان.'; return; }
    m.textContent = 'أختبر...';
    try {
      const tok = $('#eng-relay-token').value.trim() || await KS.get('relay.token');
      const r = await fetch(url + '/health', { headers: tok ? { 'x-relay-token': tok } : {} });
      const j = await r.json().catch(() => ({}));
      m.textContent = !(r.ok && j.ok) ? `رد غير متوقع (${r.status}): ${j.error || ''}`
        : !j.tokenConfigured ? 'الوسيط يعمل لكن RELAY_TOKEN غير مضبوط عليه بعد. أضفه من إعدادات العامل في Cloudflare.'
        : !j.tokenValid ? 'الوسيط يعمل، لكن الرمز السري لا يطابق. تحقق منه.'
        : `الوسيط يعمل ✓ والرمز صحيح (الإصدار ${j.version})`;
    } catch (e) { m.textContent = 'تعذر الوصول إلى الوسيط: ' + e.message; }
  }

  async function localDownload(id, btn) {
    const m = $('#eng-local-msg');
    const g = await L.gpuInfo();
    if (!g.ok) { m.textContent = g.why; return; }
    const mm = (router.pcfg('webllm').models || []).find(x => x.id === id);
    if (!root.confirm(`سيُنزّل النموذج ${id}${mm && mm.sizeMB ? ` (نحو ${(mm.sizeMB / 1024).toFixed(1)} غ.ب)` : ''} مرة واحدة. استعمل Wi-Fi. متابعة؟`)) return;
    btn.disabled = true;
    try {
      await L.load(id, p => { m.textContent = `${Math.round((p.progress || 0) * 100)}% — ${p.text || ''}`; });
      m.textContent = 'اكتمل التنزيل ✓ يعمل الآن دون إنترنت.';
      await router.discover('webllm');
      router.update(() => { router.pcfg('webllm').enabled = true; });
    } catch (e) {
      m.textContent = 'فشل التنزيل: ' + e.message + (/memory|OOM|allocate/i.test(e.message) ? ' — ذاكرة الجهاز لا تكفي؛ جرّب نموذجاً أصغر.' : '');
    }
    renderLocal(); renderProviders(); renderRoutes();
  }

  let benching = false;
  async function runBench() {
    if (benching) { benching = false; return; }
    const n = Math.max(1, Math.min(30, +$('#eng-bench-n').value || 6));
    const onlyUnmeasured = $('#eng-bench-new').checked;
    const seen = new Set(), picks = [];
    for (const task of ['round', 'compose']) for (const c of await router.candidates(task)) {
      const k = router.mkey(c.p.id, c.model);
      if (seen.has(k) || c.paid) continue;
      if (onlyUnmeasured && router.state.scores[k]) continue;
      seen.add(k); picks.push(c);
    }
    // تنويع: لا أكثر من 3 نماذج من المزوّد نفسه في الدفعة الواحدة
    const per = {}, list = picks.filter(c => (per[c.p.id] = (per[c.p.id] || 0) + 1) <= 3).slice(0, n);
    const msg = $('#eng-bench-msg'), btn = $('#eng-bench-run');
    if (!list.length) { msg.textContent = 'لا توجد نماذج مجانية متاحة للقياس.'; return; }
    benching = true; btn.textContent = 'أوقف القياس';
    for (let i = 0; i < list.length && benching; i++) {
      const c = list[i];
      const sc = await B.runModel(router, c.p.id, c.model, t => { msg.textContent = `(${i + 1}/${list.length}) ${c.p.name} · ${c.model}: ${t.label}...`; });
      msg.textContent = `${c.p.name} · ${c.model}: ${sc.overall}/100`;
      renderBench();
    }
    benching = false; btn.textContent = 'ابدأ القياس';
    msg.textContent = 'اكتمل القياس. صار الاختيار التلقائي يعتمد على هذه النتائج.';
    render();
  }

  root.AtabaEngineUI = { init, render, autoDiscover, get router() { return router; }, isNative };
})(window);
