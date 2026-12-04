/* قياس النماذج على العتابا الفلسطينية تحديداً.
 * كل نموذج يُختبر بالنصوص نفسها التي يستعملها التطبيق، وتُصحَّح النتيجة آلياً:
 *  - البنية والجناس والقفلة والوزن التقريبي: محرك التدقيق القاعدي
 *  - معاني الجناس مختلفة فعلاً (لا تكرار للمعنى)
 *  - أصالة اللهجة: علامات المحكية الفلسطينية مقابل علامات الفصحى
 *  - الرد في المحاورة: هل يلتقط كلمات من بيت الخصم ويرد عليها
 *  - الالتزام بصيغة JSON
 *  - السرعة
 * الدرجات مؤشر آلي؛ الحكم النهائي لأهل الفن.
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const V = isNode ? require('./validator.js') : root.AtabaValidator;
  const AI = isNode ? require('./ai.js') : root.AtabaAI;

  // علامات المحكية الفلسطينية (بعد التطبيع: بلا همزات ولا تشكيل)
  const DIALECT = ['هسا', 'هلا', 'بدي', 'بدك', 'بدو', 'اشي', 'شي', 'منيح', 'زلمه', 'حكى', 'بحكي', 'شو', 'ليش', 'هيك', 'كتير', 'لسا', 'عشان', 'علشان', 'مش', 'مشان', 'احنا', 'انتو', 'هاد', 'هاي', 'هدول', 'اللي', 'يما', 'يابا', 'خيي', 'ختي', 'وين', 'منين', 'هون', 'هناك', 'لهون', 'بلكي', 'يمكن', 'زي', 'متل', 'هالقد', 'كمان', 'بس', 'حاكوره', 'طابون', 'بيدر', 'البيادر', 'عالدار', 'عالعين', 'عالبال', 'خلي', 'خليني', 'رايح', 'جاي', 'قاعد', 'بيحكي', 'بنحكي', 'بتعرف', 'بعرف', 'ما بعرف', 'هالليل', 'هالدنيا', 'يا ويلي', 'يا حيف', 'ميجانا', 'عتابا', 'زلم', 'نشامى', 'دبكه', 'شب', 'صبيه'];
  const FUSHA = ['سوف', 'لن', 'ليس', 'لست', 'لسنا', 'انني', 'اننا', 'لقد', 'الذي', 'التي', 'الذين', 'هذا', 'هذه', 'هؤلاء', 'ذلك', 'تلك', 'ماذا', 'لماذا', 'ايضا', 'حيث', 'لكي', 'كي', 'لم', 'لما', 'اذ', 'اذا ما', 'انه', 'انها', 'قد', 'ثمه', 'كلا', 'ريثما', 'انتم', 'نحن', 'سيدي', 'اني'];

  function dialectScore(text) {
    const words = V.words(text);
    if (!words.length) return 0;
    const t = ' ' + words.join(' ') + ' ';
    let d = 0, f = 0;
    for (const w of DIALECT) if (t.includes(' ' + w + ' ') || (w.length > 3 && t.includes(w))) d++;
    for (const w of FUSHA) if (t.includes(' ' + w + ' ')) f++;
    // التقاء الحرفين «ع+ال» (عالدار) و«بـ+مضارع» (بحكي) من سمات المحكية
    d += (t.match(/ عال\S+/g) || []).length * 0.5 + (t.match(/ ب[نيتا]\S{2,}/g) || []).length * 0.3;
    const raw = 50 + d * 9 - f * 12;
    return Math.max(0, Math.min(100, Math.round(raw)));
  }

  function distinctMeanings(meanings) {
    const m = (meanings || []).map(x => V.normalize(String(x))).filter(Boolean);
    if (m.length < 3) return 0;
    return new Set(m).size === m.length ? 100 : new Set(m).size === 2 ? 50 : 0;
  }

  const OPPONENT = ['يا طير اللي على غصن الزيتون حامي', 'سلّم على الأهل وقلبي بالشوق حامي', 'وقلّو لابن عمي ظلّك حا مي', 'ما عاد إلي غير الصبر والعتاب'];

  function overlap(a, b) {
    const A = new Set(V.words(a).filter(w => w.length > 2));
    const B = V.words(b).filter(w => w.length > 2);
    return B.filter(w => A.has(w)).length;
  }

  function verseScore(form, verse, used) {
    const lines = (verse && verse.lines || []).map(s => String(s).trim()).filter(Boolean);
    const v = V.validate(form, lines, { usedJinas: used || [] });
    const text = lines.join('\n');
    const dia = dialectScore(text);
    const jin = form === 'ataba' ? distinctMeanings(verse.meanings) : 100;
    const syl = v.syllables || [];
    const target = (V.FORMS[form] && V.FORMS[form].syllables) || [10, 14];
    const meter = syl.length ? Math.round(100 * syl.filter(n => n >= target[0] && n <= target[1]).length / syl.length) : 0;
    return { rules: v.score, ok: v.ok, dialect: dia, wordplay: jin, meter, text, issues: v.issues.map(i => i.msg) };
  }

  const TESTS = [
    {
      id: 'ataba', task: 'compose', label: 'بيت عتابا (جناس وقفلة)',
      prompt: () => AI.singlePrompt({ count: 1, formName: 'العتابا', form: 'ataba', topic: 'الغربة والحنين إلى جنين', style: 'شعبي أصيل', shaaban: true }, ''),
      grade(out) {
        const v = (out.verses || [])[0] || {};
        const r = verseScore('ataba', v);
        return { score: Math.round(r.rules * 0.4 + r.wordplay * 0.2 + r.dialect * 0.25 + r.meter * 0.15), detail: r };
      }
    },
    {
      id: 'mijana', task: 'compose', label: 'ميجانا',
      prompt: () => AI.singlePrompt({ count: 1, formName: 'الميجانا', form: 'mijana', topic: 'موسم قطف الزيتون', style: 'فرح', shaaban: true }, ''),
      grade(out) {
        const v = (out.verses || [])[0] || {};
        const r = verseScore('mijana', v);
        return { score: Math.round(r.rules * 0.5 + r.dialect * 0.3 + r.meter * 0.2), detail: r };
      }
    },
    {
      id: 'debate', task: 'round', label: 'رد في محاورة',
      prompt() {
        const cfg = { topic: 'الأرض والصبر', form: 'ataba', formName: 'العتابا', poets: [{ name: 'أبو سليم', persona: 'حكيم' }, { name: 'شعبان', persona: 'حاد سريع البديهة من جنين' }], dialect: 'الفلسطينية الشمالية', challenge: 'متوسط' };
        const plan = { title: 'الأرض والصبر', arc: 'تحدٍّ ثم مصالحة', rounds: [{ n: 1, poet: 0, idea: 'الصبر على الغربة' }, { n: 2, poet: 1, idea: 'الرد: الأرض أولى من الصبر', replies_to: 'دعوة أبو سليم إلى الصبر والعتاب' }] };
        const hist = [{ n: 1, poetName: 'أبو سليم', lines: OPPONENT }];
        return AI.roundPrompt(cfg, plan, 1, hist, ['حامي'], '', '');
      },
      grade(out) {
        const r = verseScore('ataba', out, ['حامي']);
        const ov = overlap(OPPONENT.join(' ') + ' الصبر الارض العتاب', r.text);
        const reply = Math.min(100, ov * 25);
        return { score: Math.round(r.rules * 0.35 + r.wordplay * 0.15 + r.dialect * 0.2 + r.meter * 0.1 + reply * 0.2), detail: Object.assign(r, { reply }) };
      }
    },
    {
      id: 'plan', task: 'plan', label: 'تخطيط محاورة (JSON)',
      prompt: () => AI.planPrompt({ topic: 'الكرم والضيافة', formName: 'العتابا', form: 'ataba', rounds: 4, poets: [{ name: 'شعبان', persona: 'حاد' }, { name: 'أبو سليم', persona: 'حكيم' }], challenge: 'متوسط' }, ''),
      grade(out) {
        const rs = out.rounds || [];
        let sc = 0;
        if (out.title) sc += 15;
        if (out.arc) sc += 15;
        sc += rs.length === 4 ? 40 : rs.length ? 15 : 0;
        if (rs.every(r => r.idea && Number.isInteger(r.poet))) sc += 20;
        if (new Set(rs.map(r => V.normalize(r.idea || ''))).size === rs.length) sc += 10;
        return { score: sc, detail: { rounds: rs.length, dialect: dialectScore(JSON.stringify(out)) } };
      }
    }
  ];

  /* يقيس نموذجاً واحداً. router.complete مع only يضمن عدم الانتقال لنموذج آخر. */
  async function runModel(router, pid, mid, onStep) {
    const key = router.mkey(pid, mid);
    const res = { tests: {}, ms: 0 };
    for (const t of TESTS) {
      onStep && onStep(t);
      const t0 = Date.now();
      let graded;
      try {
        const r = await router.complete({ task: 'test', system: AI.systemPrompt('الفلسطينية الشمالية'), prompt: t.prompt(), maxTokens: t.id === 'plan' ? 900 : 700, temperature: 0.8, only: key, maxTries: 1 });
        let out;
        try { out = AI.extractJSON(r.text); } catch (e) { graded = { score: 5, detail: { error: 'JSON غير صالح' } }; }
        if (!graded) graded = t.grade(out);
        graded.json = !!out;
      } catch (e) {
        graded = { score: 0, detail: { error: e.message.split('\n').slice(-1)[0] }, failed: true };
      }
      graded.ms = Date.now() - t0;
      res.ms += graded.ms;
      res.tests[t.id] = graded;
      if (graded.failed && /حد|حصة|مرفوض|الوسيط|غير متصل/.test(graded.detail.error || '')) break; // لا فائدة من الإكمال
    }
    const T = res.tests, avg = a => { const v = a.filter(x => x != null); return v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length) : null; };
    const g = id => T[id] && !T[id].failed ? T[id].score : null;
    const compose = avg([g('ataba'), g('mijana')]);
    const round = g('debate');
    const plan = g('plan');
    const completed = Object.values(T).filter(x => !x.failed).length;
    // السرعة تؤثر قليلاً فقط: 5 نقاط كحد أقصى
    const speed = completed ? Math.max(0, 5 - Math.round(res.ms / completed / 4000)) : 0;
    const overall = completed ? Math.round((avg([compose, round, plan]) || 0) * Math.min(1, completed / TESTS.length) + speed) : 0;
    const sc = { overall, compose: compose ?? 0, round: round ?? 0, plan: plan ?? 0, review: plan ?? 0, ms: Math.round(res.ms / Math.max(1, completed)), completed, tests: T };
    router.setScore(pid, mid, sc);
    return sc;
  }

  const api = { TESTS, runModel, dialectScore, verseScore, distinctMeanings };
  if (isNode) module.exports = api;
  else root.AtabaBench = api;
})(typeof window !== 'undefined' ? window : globalThis);
