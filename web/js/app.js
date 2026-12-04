/* ديوان العتابا — التطبيق الرئيسي */
(function () {
  'use strict';
  const VERSION = '0.2.0';
  const V = window.AtabaValidator;
  const AI = window.AtabaAI;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* ---------- التخزين المحلي ---------- */
  const Store = {
    get(key, def) {
      try { const v = localStorage.getItem('ataba.' + key); return v ? JSON.parse(v) : def; } catch { return def; }
    },
    set(key, val) {
      try { localStorage.setItem('ataba.' + key, JSON.stringify(val)); return true; }
      catch (e) { toast('تعذر الحفظ: مساحة التخزين ممتلئة؟'); return false; }
    }
  };

  const DEFAULT_POETS = [
    'موسى الحافظ', 'نعمان الجلماوي', 'غانم الأسدي', 'رفعت الأسدي', 'أكرم البريني', 'محمد عراني', 'أكرم قعوار',
    'عصام الجلماوي', 'صالح الجلماوي', 'محمود الجلماوي', 'ياسر حمدان', 'بسام الجلماوي', 'عميد أبو الليل',
    'مفيد أبو الليل', 'صالح أبو الليل', 'مفيد عرقوب', 'طليع حمدان', 'زغلول الدامور', 'موسى زغيب', 'زين شعيب',
    'خليل شحرور', 'أحمد تلاوي', 'وليد سركيس', 'صالح رمضان', 'محمد صادق حديد'
  ];

  const state = {
    library: Store.get('library', []),
    projects: Store.get('projects', []),
    voiceMap: Store.get('voiceMap', {}),
    current: null,
    running: false,
    abort: false
  };
  const saveProjects = () => Store.set('projects', state.projects);
  const saveLibrary = () => Store.set('library', state.library);

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ---------- عام ---------- */
  function fillForms() {
    const opts = Object.entries(V.FORMS).map(([k, f]) => `<option value="${k}">${f.name}</option>`).join('');
    ['#a-form', '#s-form', '#v-form', '#l-form'].forEach(s => $(s).innerHTML = opts);
    $('#poet-list').innerHTML = DEFAULT_POETS.map(p => `<option value="${esc(p)}">`).join('');
  }

  function switchTab(name) {
    $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    $$('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
    if (name === 'home') renderHome();
    if (name === 'voices') renderVoices();
    if (name === 'settings' && window.AtabaEngineUI) AtabaEngineUI.render();
    window.scrollTo({ top: 0 });
  }

  let lastEngine = '';
  function renderStatus(evt) {
    const online = navigator.onLine;
    const r = window.AtabaEngineUI && AtabaEngineUI.router;
    if (evt && evt.type === 'ok') lastEngine = `${evt.providerName} · ${evt.model}`;
    if (evt && evt.type === 'try' && state.running) log(`يكتب الآن: ${evt.providerName} · ${evt.model}`);
    if (evt && evt.type === 'fail' && state.running) log(`تعذر ${evt.provider} · ${evt.model} (${evt.message}) — أنتقل تلقائياً إلى النموذج التالي...`);
    const mode = r ? (r.state.mode === 'free' ? 'مجاني 100%' : 'مميز بموافقة') : '';
    $('#status').innerHTML = `<span class="dot ${online ? '' : 'off'}"></span>${online ? 'متصل' : 'دون اتصال'} · ${mode}${lastEngine ? ' · آخر محرك: ' + esc(lastEngine) : ''}`;
  }

  /* ---------- الأمثلة من المكتبة (استرجاع بسيط) ---------- */
  function examplesFor(form, topic) {
    const topicWords = new Set(V.words(topic).filter(w => w.length > 2));
    const pool = state.library.filter(e => e.form === form && e.text);
    const scored = pool.map(e => {
      const w = V.words(e.text + ' ' + (e.tags || ''));
      let s = 0; w.forEach(x => { if (topicWords.has(x)) s++; });
      return { e, s: s + (e.rating || 0) };
    }).sort((a, b) => b.s - a.s).slice(0, 4);
    if (!scored.length) return '';
    return 'أمثلة من مكتبة المستخدم للاستئناس بالأسلوب (لا تنسخها):\n' + scored.map(x => x.e.text).join('\n---\n');
  }

  /* ---------- الرئيسية ---------- */
  function renderHome() {
    const verses = state.projects.reduce((n, p) => n + (p.rounds || []).length, 0);
    $('#stats').innerHTML = [
      ['المحاورات', state.projects.length], ['الأبيات المكتوبة', verses],
      ['نصوص المكتبة', state.library.length], ['الشعراء في المكتبة', new Set(state.library.map(e => e.poet)).size]
    ].map(([l, v]) => `<div class="stat"><b>${v}</b>${l}</div>`).join('');
    const list = [...state.projects].sort((a, b) => b.updated - a.updated);
    $('#projects').innerHTML = list.length ? list.map(p => `
      <div class="item">
        <b>${esc(p.plan?.title || p.cfg.topic)}</b>
        <div class="meta">${V.FORMS[p.cfg.form].name} · ${p.rounds.length}/${p.cfg.rounds} جولة · ${new Date(p.updated).toLocaleString('ar')}</div>
        <div class="acts">
          <button data-open="${p.id}">فتح</button>
          <button data-del="${p.id}" class="ghost">حذف</button>
        </div>
      </div>`).join('') : '<p class="hint">لا توجد مشاريع بعد.</p>';
  }

  /* ---------- ساحة المحاورات ---------- */
  function poetRow(p) {
    const d = document.createElement('div');
    d.className = 'poet-row';
    d.innerHTML = `<input class="pn" value="${esc(p.name)}" placeholder="الاسم"><input class="pp" value="${esc(p.persona)}" placeholder="الشخصية والأسلوب"><button class="ghost">✕</button>`;
    d.querySelector('button').onclick = () => { if ($$('.poet-row').length > 2) d.remove(); };
    $('#a-poets').appendChild(d);
  }

  function readArenaCfg() {
    const form = $('#a-form').value;
    return {
      topic: $('#a-topic').value.trim(),
      form, formName: V.FORMS[form].name,
      rounds: Math.max(2, Math.min(200, parseInt($('#a-rounds').value, 10) || 10)),
      dialect: $('#a-dialect').value,
      challenge: $('#a-challenge').value,
      poets: $$('.poet-row').map(r => ({ name: $('.pn', r).value.trim() || 'شاعر', persona: $('.pp', r).value.trim() || 'شاعر شعبي' }))
    };
  }

  function setProgress(done, total) {
    const bar = $('#d-progress');
    bar.classList.toggle('hidden', !total);
    $('div', bar).style.width = total ? Math.round(done / total * 100) + '%' : '0';
  }

  function log(msg) { $('#d-log').textContent = msg || ''; }

  function verseHTML(r, i, pIdx) {
    const v = r.validation || { score: 0, issues: [] };
    const cls = v.ok === false ? 'err' : v.issues.length ? 'warn' : '';
    return `<div class="verse p${pIdx}" data-i="${i}">
      <div class="who"><span>${esc(r.poetName)} · الجولة ${r.n}${r.engine ? `<span class="engine-tag">${esc(r.engine)}</span>` : ''}</span><span class="badge ${cls}">${v.score}/100</span></div>
      <div class="lines">${esc(r.lines.join('\n'))}</div>
      ${r.meanings && r.meanings.length ? `<div class="hint">الجناس «${esc(r.jinas || '')}»: ${r.meanings.map(esc).join(' / ')}</div>` : ''}
      ${v.issues.length ? `<ul class="issues">${v.issues.map(x => `<li class="${x.level}">${esc(x.msg)}</li>`).join('')}</ul>` : ''}
      <div class="tools">
        <button data-act="speak">▶</button>
        <button data-act="edit">تعديل</button>
        <button data-act="regen">أعد كتابتها</button>
      </div>
    </div>`;
  }

  function renderDialogue() {
    const p = state.current;
    if (!p) return;
    $('#d-title').textContent = p.plan?.title || p.cfg.topic;
    $('#d-rounds').innerHTML = (p.plan ? `<p class="hint">${esc(p.plan.arc || '')}</p>` : '') +
      p.rounds.map((r, i) => verseHTML(r, i, r.poet + 1)).join('');
    const incomplete = p.rounds.length < p.cfg.rounds;
    $('#d-actions').innerHTML = `
      ${incomplete && !state.running ? '<button id="d-resume" class="primary">استكمل من آخر جولة</button>' : ''}
      ${state.running ? '<button id="d-abort">إيقاف الكتابة</button>' : ''}
      <button id="d-txt" class="ghost">تصدير TXT</button>
      <button id="d-json" class="ghost">تصدير JSON</button>
      ${!incomplete ? '<button id="d-review" class="ghost">تقييم الترابط (AI)</button>' : ''}`;
    setProgress(p.rounds.length, p.cfg.rounds);
    renderReport();
  }

  function renderReport() {
    const p = state.current;
    if (!p || !p.rounds.length) { $('#d-report').innerHTML = ''; return; }
    const ok = p.rounds.filter(r => r.validation?.ok).length;
    const avg = Math.round(p.rounds.reduce((s, r) => s + (r.validation?.score || 0), 0) / p.rounds.length);
    const jin = p.rounds.map(r => r.validation?.jinas?.word).filter(Boolean);
    const dup = jin.filter((w, i) => jin.indexOf(w) !== i);
    let html = `<h4>تقرير الجودة</h4><ul class="issues">
      <li class="note">جولات تجاوزت التدقيق القاعدي: ${ok}/${p.rounds.length}</li>
      <li class="note">متوسط درجة التدقيق: ${avg}/100</li>
      ${dup.length ? `<li class="warn">جناس مكرر: ${[...new Set(dup)].join('، ')}</li>` : '<li class="note">لا تكرار في كلمات الجناس</li>'}
    </ul>`;
    if (p.review) {
      const r = p.review;
      const total = ['coherence', 'jinas', 'meter', 'imagery', 'dialect', 'replies'].reduce((s, k) => s + (+r[k] || 0), 0);
      html += `<h4>تقييم الناقد الآلي: ${total}/70</h4>
        <p class="hint">الترابط ${r.coherence}/15 · الجناس ${r.jinas}/10 · الوزن ${r.meter}/10 · الصور ${r.imagery}/10 · اللهجة ${r.dialect}/10 · الردود ${r.replies}/15</p>
        <p>${esc(r.summary)}</p>
        ${(r.weak_rounds || []).length ? '<ul class="issues">' + r.weak_rounds.map(w => `<li class="warn">الجولة ${w.n}: ${esc(w.why)}</li>`).join('') + '</ul>' : ''}
        <p class="hint">تقييم نموذج لغوي، وليس حكماً نهائياً؛ المرجع رأي أهل الفن.</p>`;
    }
    $('#d-report').innerHTML = html;
  }

  async function generateRound(p, idx, feedbackSeed) {
    const used = p.rounds.slice(0, idx).map(r => r.validation?.jinas?.word || r.jinas).filter(Boolean);
    const examples = examplesFor(p.cfg.form, p.cfg.topic);
    let feedback = feedbackSeed || '';
    let best = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (state.abort) throw new Error('أوقفت الكتابة.');
      log(`الجولة ${idx + 1}: محاولة ${attempt}...`);
      const text = await AI.complete({
        task: 'round',
        system: AI.systemPrompt(p.cfg.dialect),
        prompt: AI.roundPrompt(p.cfg, p.plan, idx, p.rounds.slice(0, idx), used, feedback, examples),
        maxTokens: 800
      });
      let out;
      try { out = AI.extractJSON(text); } catch (e) { feedback = 'أخرج JSON صالحاً فقط.'; continue; }
      const lines = (out.lines || []).map(s => String(s).trim()).filter(Boolean);
      const validation = V.validate(p.cfg.form, lines, { usedJinas: used });
      const planR = p.plan.rounds[idx] || {};
      const poetIdx = Number.isInteger(planR.poet) ? planR.poet % p.cfg.poets.length : idx % p.cfg.poets.length;
      const used_ = AI.complete.last || {};
      const cand = { n: idx + 1, poet: poetIdx, poetName: p.cfg.poets[poetIdx].name, lines, jinas: out.jinas, meanings: out.meanings || [], validation, attempts: attempt, engine: used_.model ? used_.provider + ' · ' + used_.model : '' };
      if (!best || validation.score > best.validation.score) best = cand;
      if (validation.ok && validation.score >= 70) break;
      feedback = validation.issues.map(i => '- ' + i.msg).join('\n');
    }
    if (!best) throw new Error('تعذر الحصول على جولة صالحة من النموذج.');
    return best;
  }

  async function runDialogue(p) {
    if (state.running) return;
    state.running = true; state.abort = false;
    AI.beginOperation();
    renderDialogue();
    try {
      if (!p.plan) {
        log('أخطط المحاورة كاملة...');
        const text = await AI.complete({
          task: 'plan',
          system: AI.systemPrompt(p.cfg.dialect),
          prompt: AI.planPrompt(p.cfg, examplesFor(p.cfg.form, p.cfg.topic)),
          maxTokens: Math.min(16000, 600 + p.cfg.rounds * 90),
          temperature: 0.8
        });
        const plan = AI.extractJSON(text);
        plan.rounds = (plan.rounds || []).slice(0, p.cfg.rounds);
        while (plan.rounds.length < p.cfg.rounds) {
          const n = plan.rounds.length + 1;
          plan.rounds.push({ n, poet: (n - 1) % p.cfg.poets.length, idea: 'استكمال التحدي والرد على الجولة السابقة' });
        }
        p.plan = plan; p.updated = Date.now(); saveProjects(); renderDialogue();
      }
      for (let i = p.rounds.length; i < p.cfg.rounds; i++) {
        if (state.abort) break;
        const r = await generateRound(p, i);
        p.rounds.push(r); p.updated = Date.now(); saveProjects();  // نقطة استكمال بعد كل جولة
        renderDialogue();
      }
      log(state.abort ? 'أوقفت الكتابة. تستطيع الاستكمال لاحقاً.' : 'اكتملت المحاورة.');
    } catch (e) {
      log('توقفت: ' + e.message + ' — المحفوظ لم يضِع، اضغط «استكمل».');
    } finally {
      state.running = false;
      renderDialogue();
    }
  }

  function dialogueText(p) {
    return `${p.plan?.title || p.cfg.topic}\n${p.cfg.formName} · ${p.cfg.dialect}\n\n` +
      p.rounds.map(r => `[${r.n}] ${r.poetName}\n${r.lines.join('\n')}`).join('\n\n');
  }

  function download(name, content, type) {
    const blob = new Blob([content], { type: type || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const safeName = s => (s || 'ataba').replace(/[\\/:*?"<>|]/g, '').slice(0, 60);

  /* ---------- الإلقاء ---------- */
  const synth = window.speechSynthesis;
  function arabicVoices() {
    return synth ? synth.getVoices().filter(v => /^ar/i.test(v.lang)) : [];
  }
  function voiceFor(name) {
    const cfg = state.voiceMap[name] || {};
    const voices = arabicVoices();
    return { voice: voices.find(v => v.voiceURI === cfg.voiceURI) || voices[0] || null, rate: cfg.rate || 0.85, pitch: cfg.pitch || 1 };
  }
  function speak(text, name) {
    return new Promise(res => {
      if (!synth) { toast('الإلقاء غير مدعوم في هذا المتصفح.'); return res(); }
      const u = new SpeechSynthesisUtterance(text.replace(/\n/g, '، '));
      const v = voiceFor(name);
      if (v.voice) u.voice = v.voice;
      u.lang = v.voice ? v.voice.lang : 'ar';
      u.rate = v.rate; u.pitch = v.pitch;
      u.onend = u.onerror = () => res();
      synth.speak(u);
    });
  }
  async function playDialogue() {
    const p = state.current; if (!p) return;
    synth && synth.cancel();
    state.playing = true;
    for (let i = 0; i < p.rounds.length && state.playing; i++) {
      const el = $(`.verse[data-i="${i}"]`);
      $$('.verse.playing').forEach(x => x.classList.remove('playing'));
      if (el) { el.classList.add('playing'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      await speak(p.rounds[i].lines.join('\n'), p.rounds[i].poetName);
      await new Promise(r => setTimeout(r, 500));
    }
    $$('.verse.playing').forEach(x => x.classList.remove('playing'));
    state.playing = false;
  }

  function renderVoices() {
    const voices = arabicVoices();
    $('#voices-list').innerHTML = voices.length
      ? voices.map(v => `<div class="voice-line"><span>${esc(v.name)}</span><span class="hint">${v.lang}${v.localService ? ' · محلي' : ''}</span></div>`).join('')
      : '<p class="hint">لم يُعثر على أصوات عربية. ثبّت صوتاً عربياً من إعدادات النظام ثم أعد فتح التطبيق.</p>';
    const names = new Set(['شعبان']);
    state.projects.forEach(p => p.cfg.poets.forEach(x => names.add(x.name)));
    $$('.poet-row .pn').forEach(i => names.add(i.value.trim()));
    const opts = voices.map(v => `<option value="${esc(v.voiceURI)}">${esc(v.name)} (${v.lang})</option>`).join('');
    $('#voice-map').innerHTML = [...names].filter(Boolean).map(n => {
      const c = state.voiceMap[n] || {};
      return `<div class="voice-line" data-name="${esc(n)}">
        <span>${esc(n)}</span>
        <select class="vm-voice">${opts}</select>
        <label>السرعة <input class="vm-rate" type="range" min="0.5" max="1.3" step="0.05" value="${c.rate || 0.85}"></label>
        <label>الطبقة <input class="vm-pitch" type="range" min="0.5" max="1.6" step="0.05" value="${c.pitch || 1}"></label>
        <button class="ghost vm-test">▶</button>
      </div>`;
    }).join('');
    $$('#voice-map .voice-line').forEach(row => {
      const n = row.dataset.name, c = state.voiceMap[n] || {};
      const sel = $('.vm-voice', row);
      if (c.voiceURI) sel.value = c.voiceURI;
      const save = () => { state.voiceMap[n] = { voiceURI: sel.value, rate: +$('.vm-rate', row).value, pitch: +$('.vm-pitch', row).value }; Store.set('voiceMap', state.voiceMap); };
      row.addEventListener('change', save);
      $('.vm-test', row).onclick = () => { save(); synth && synth.cancel(); speak($('#vo-sample').value, n); };
    });
  }

  /* ---------- المدقق ---------- */
  function renderValidation(res, target) {
    target.innerHTML = `
      <div class="row between"><h3>النتيجة</h3><span class="badge ${res.ok ? (res.issues.length ? 'warn' : '') : 'err'}">${res.score}/100</span></div>
      <div class="verse"><div class="lines">${esc(res.lines.join('\n'))}</div>
        <div class="syl">${res.syllables.map((s, i) => `<span>الشطر ${i + 1}: ~${s} مقطعاً</span>`).join('')}</div>
      </div>
      <ul class="issues">
        ${res.notes.map(n => `<li class="note">${esc(n)}</li>`).join('')}
        ${res.issues.map(x => `<li class="${x.level}">${esc(x.msg)}</li>`).join('')}
      </ul>
      ${res.ok && !res.issues.length ? '<p>البيت سليم وفق القواعد الآلية. يبقى الحكم على المعنى والوزن السمعي لك.</p>' : ''}`;
  }

  /* ---------- المكتبة ---------- */
  function renderLibrary() {
    const q = V.normalize($('#l-search').value);
    const list = state.library.filter(e => !q || V.normalize(e.poet + ' ' + e.text).includes(q));
    $('#l-list').innerHTML = list.length ? list.slice().reverse().map(e => `
      <div class="item">
        <b>${esc(e.poet || 'مجهول')}</b> <span class="meta">${V.FORMS[e.form]?.name || e.form} · ${esc(e.school || '')}</span>
        <div class="lines" style="white-space:pre-line">${esc(e.text)}</div>
        ${e.source ? `<div class="meta">${/^https?:/.test(e.source) ? `<a href="${esc(e.source)}" target="_blank" rel="noopener">المصدر</a>` : esc(e.source)}</div>` : ''}
        <div class="acts">
          <button data-lcheck="${e.id}">دقّق</button>
          <button data-lrate="${e.id}" class="ghost">${e.rating ? '★ مثال مميز' : '☆ اجعله مثالاً مميزاً'}</button>
          <button data-ldel="${e.id}" class="ghost">حذف</button>
        </div>
      </div>`).join('') : '<p class="hint">المكتبة فارغة. أضف نصوصاً موثقة من التسجيلات والمراجع.</p>';
  }

  /* ---------- الإعدادات: انظر engine-ui.js ---------- */
  async function storageInfo() {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      $('#storage-info').textContent = `المساحة المستعملة: ${(e.usage / 1024 / 1024).toFixed(1)} م.ب`;
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }

  /* ---------- ربط الأحداث ---------- */
  function bind() {
    $('#tabs').onclick = e => { const b = e.target.closest('button'); if (b) switchTab(b.dataset.tab); };
    document.body.addEventListener('click', e => {
      const go = e.target.closest('[data-go]'); if (go) switchTab(go.dataset.go);
    });

    // الرئيسية
    $('#projects').onclick = e => {
      const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
      if (o) { state.current = state.projects.find(p => p.id === o.dataset.open); switchTab('arena'); renderDialogue(); }
      if (d && confirmDelete()) { state.projects = state.projects.filter(p => p.id !== d.dataset.del); saveProjects(); renderHome(); }
    };

    // الساحة
    poetRow({ name: 'شعبان', persona: 'شاعر قوي حاد سريع البديهة من جنين' });
    poetRow({ name: 'أبو سليم', persona: 'شاعر حكيم عميق هادئ النبرة' });
    $('#a-addpoet').onclick = () => poetRow({ name: '', persona: '' });
    $('#a-start').onclick = () => {
      const cfg = readArenaCfg();
      if (!cfg.topic) return toast('اكتب الموضوع.');
      const p = { id: uid(), cfg, plan: null, rounds: [], created: Date.now(), updated: Date.now() };
      state.projects.push(p); saveProjects();
      state.current = p; runDialogue(p);
      $('#d-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    $('#d-actions').onclick = async e => {
      const p = state.current; if (!p) return;
      const id = e.target.id;
      if (id === 'd-resume') runDialogue(p);
      if (id === 'd-abort') { state.abort = true; log('سيتوقف بعد الجولة الحالية...'); }
      if (id === 'd-txt') download(safeName(p.plan?.title) + '.txt', dialogueText(p));
      if (id === 'd-json') download(safeName(p.plan?.title) + '.json', JSON.stringify(p, null, 2), 'application/json');
      if (id === 'd-review') {
        e.target.disabled = true; log('يقيّم الناقد المحاورة...');
        try {
          AI.beginOperation();
          const text = await AI.complete({ task: 'review', system: AI.systemPrompt(p.cfg.dialect), prompt: AI.reviewPrompt(dialogueText(p)), maxTokens: 1500, temperature: 0.2 });
          p.review = AI.extractJSON(text); saveProjects(); log(''); renderReport();
        } catch (err) { log('تعذر التقييم: ' + err.message); }
        e.target.disabled = false;
      }
    };
    $('#d-rounds').onclick = async e => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const el = b.closest('.verse'), i = +el.dataset.i, p = state.current, r = p.rounds[i];
      if (b.dataset.act === 'speak') { synth && synth.cancel(); speak(r.lines.join('\n'), r.poetName); }
      if (b.dataset.act === 'edit') {
        const L = $('.lines', el);
        if (L.isContentEditable) {
          r.lines = L.innerText.split('\n').map(s => s.trim()).filter(Boolean);
          const used = p.rounds.slice(0, i).map(x => x.validation?.jinas?.word).filter(Boolean);
          r.validation = V.validate(p.cfg.form, r.lines, { usedJinas: used });
          r.edited = true; p.updated = Date.now(); saveProjects(); renderDialogue();
        } else { L.contentEditable = 'true'; L.focus(); b.textContent = 'حفظ'; }
      }
      if (b.dataset.act === 'regen') {
        if (state.running) return;
        state.running = true; b.disabled = true;
        try { AI.beginOperation(); p.rounds[i] = await generateRound(p, i); p.updated = Date.now(); saveProjects(); log(''); }
        catch (err) { log('تعذرت إعادة الكتابة: ' + err.message); }
        state.running = false; renderDialogue();
      }
    };
    $('#d-play').onclick = playDialogue;
    $('#d-stop').onclick = () => { state.playing = false; synth && synth.cancel(); };

    // الاستوديو
    $('#s-go').onclick = async () => {
      const form = $('#s-form').value;
      const cfg = { topic: $('#s-topic').value, form, formName: V.FORMS[form].name, count: +$('#s-count').value || 1, style: $('#s-style').value, shaaban: $('#s-shaaban').checked };
      const out = $('#s-out'); out.innerHTML = '<p class="hint">يكتب شعبان...</p>';
      try {
        AI.beginOperation();
        const text = await AI.complete({ task: 'compose', system: AI.systemPrompt('الفلسطينية الشمالية'), prompt: AI.singlePrompt(cfg, examplesFor(form, cfg.topic)), maxTokens: 1500 });
        const eng = AI.complete.last ? `${AI.complete.last.provider} · ${AI.complete.last.model}` : '';
        const data = AI.extractJSON(text);
        out.innerHTML = (data.verses || []).map((v, k) => {
          const res = V.validate(form, v.lines || []);
          return `<div class="verse"><div class="who"><span>${cfg.shaaban ? 'شعبان' : 'بيت'} ${k + 1}<span class="engine-tag">${esc(eng)}</span></span><span class="badge ${res.ok ? (res.issues.length ? 'warn' : '') : 'err'}">${res.score}/100</span></div>
            <div class="lines">${esc((v.lines || []).join('\n'))}</div>
            ${v.meanings?.length ? `<div class="hint">الجناس «${esc(v.jinas)}»: ${v.meanings.map(esc).join(' / ')}</div>` : ''}
            <ul class="issues">${res.issues.map(x => `<li class="${x.level}">${esc(x.msg)}</li>`).join('')}</ul>
            <div class="tools"><button data-say="${k}">▶</button><button data-save="${k}">احفظ في المكتبة</button></div></div>`;
        }).join('') || '<p class="hint">لم يُرجع النموذج أبياتاً.</p>';
        out.onclick = ev => {
          const s = ev.target.closest('[data-say]'), sv = ev.target.closest('[data-save]');
          if (s) { synth && synth.cancel(); speak(data.verses[+s.dataset.say].lines.join('\n'), 'شعبان'); }
          if (sv) {
            state.library.push({ id: uid(), poet: 'شعبان (مولّد)', form, school: 'فلسطينية', text: data.verses[+sv.dataset.save].lines.join('\n'), source: 'ديوان العتابا', generated: true, added: Date.now() });
            saveLibrary(); toast('حُفظ في المكتبة');
          }
        };
      } catch (e) { out.innerHTML = `<p class="hint">تعذرت الكتابة: ${esc(e.message)}</p>`; }
    };

    // المدقق
    const showRules = () => $('#v-rules').textContent = V.FORMS[$('#v-form').value].describe;
    $('#v-form').onchange = showRules; showRules();
    $('#v-go').onclick = () => renderValidation(V.validate($('#v-form').value, $('#v-text').value), $('#v-out'));
    $('#v-speak').onclick = () => { synth && synth.cancel(); speak($('#v-text').value, 'شعبان'); };

    // المكتبة
    $('#l-add').onclick = () => {
      const text = $('#l-text').value.trim();
      if (!text) return toast('اكتب النص.');
      state.library.push({ id: uid(), poet: $('#l-poet').value.trim(), form: $('#l-form').value, school: $('#l-school').value, text, source: $('#l-source').value.trim(), added: Date.now() });
      saveLibrary(); $('#l-text').value = ''; $('#l-source').value = ''; renderLibrary(); toast('حُفظ');
    };
    $('#l-search').oninput = renderLibrary;
    $('#l-list').onclick = e => {
      const c = e.target.closest('[data-lcheck]'), r = e.target.closest('[data-lrate]'), d = e.target.closest('[data-ldel]');
      const find = id => state.library.find(x => x.id === id);
      if (c) { const it = find(c.dataset.lcheck); $('#v-form').value = it.form; $('#v-text').value = it.text; switchTab('validator'); $('#v-go').click(); }
      if (r) { const it = find(r.dataset.lrate); it.rating = it.rating ? 0 : 3; saveLibrary(); renderLibrary(); }
      if (d && confirmDelete()) { state.library = state.library.filter(x => x.id !== d.dataset.ldel); saveLibrary(); renderLibrary(); }
    };
    $('#l-import').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      const txt = await f.text();
      let added = 0;
      try {
        if (f.name.endsWith('.json')) {
          const arr = JSON.parse(txt);
          (Array.isArray(arr) ? arr : arr.library || []).forEach(x => { if (x.text) { state.library.push({ ...x, id: uid(), added: Date.now() }); added++; } });
        } else {
          txt.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean).forEach(block => {
            state.library.push({ id: uid(), poet: $('#l-poet').value.trim(), form: $('#l-form').value, school: $('#l-school').value, text: block, source: f.name, added: Date.now() }); added++;
          });
        }
        saveLibrary(); renderLibrary(); toast(`أُضيف ${added} نصاً`);
      } catch (err) { toast('ملف غير صالح'); }
      e.target.value = '';
    };

    // النسخ الاحتياطي (المفاتيح لا تدخل فيه)
    $('#bk-export').onclick = () => download(`ataba-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify({ app: 'ataba', version: VERSION, exported: Date.now(), library: state.library, projects: state.projects, voiceMap: state.voiceMap, engine: enginePrefs() }, null, 2), 'application/json');
    $('#bk-import').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const d = JSON.parse(await f.text());
        if (d.app !== 'ataba') throw new Error();
        const ids = new Set(state.projects.map(p => p.id));
        state.projects.push(...(d.projects || []).filter(p => !ids.has(p.id)));
        const lids = new Set(state.library.map(x => x.id));
        state.library.push(...(d.library || []).filter(x => !lids.has(x.id)));
        state.voiceMap = { ...d.voiceMap, ...state.voiceMap };
        if (d.engine && AtabaEngineUI.router) AtabaEngineUI.router.update(s => {
          for (const [k, v] of Object.entries(d.engine.scores || {})) if (!s.scores[k]) s.scores[k] = v;
          for (const [k, v] of Object.entries(d.engine.providers || {})) s.providers[k] = Object.assign({}, v, s.providers[k] || {});
        });
        saveProjects(); saveLibrary(); Store.set('voiceMap', state.voiceMap);
        toast('استُعيدت النسخة'); renderHome(); renderLibrary();
      } catch { toast('ملف النسخة غير صالح'); }
      e.target.value = '';
    };

    window.addEventListener('online', renderStatus);
    window.addEventListener('offline', renderStatus);
    if (synth) synth.onvoiceschanged = () => { if ($('#tab-voices').classList.contains('active')) renderVoices(); };
  }
  function confirmDelete() { return window.confirm('تأكيد الحذف؟'); }
  // تفضيلات المحركات دون أي مفتاح أو سجل
  function enginePrefs() {
    const r = AtabaEngineUI.router; if (!r) return null;
    const s = r.state;
    const providers = {};
    for (const [k, v] of Object.entries(s.providers)) providers[k] = { enabled: v.enabled, attestFree: false, accountId: v.accountId, baseUrl: v.baseUrl };
    return { mode: 'free', scores: s.scores, providers, disabledModels: s.disabledModels };
  }

  /* ---------- التشغيل ---------- */
  fillForms(); bind(); renderStatus(); renderHome(); renderLibrary(); storageInfo();
  $('#ver').textContent = 'الإصدار ' + VERSION;
  $('#eng-vault').textContent = AtabaKeyStore.label;
  AtabaEngineUI.init({ toast, onStatus: renderStatus }).then(() => renderStatus()).catch(e => toast('تعذرت تهيئة المحركات: ' + e.message));
  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
