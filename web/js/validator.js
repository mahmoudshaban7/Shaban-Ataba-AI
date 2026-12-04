/* محرك التدقيق القاعدي للعتابا — لا يعتمد على نموذج لغوي.
 * يعمل في المتصفح (window.AtabaValidator) وفي Node (module.exports) للاختبار.
 */
(function (root) {
  'use strict';

  const DIACRITICS = /[ً-ٰٟۖ-ۭـ]/g; // تشكيل + تطويل

  function normalize(s) {
    return (s || '')
      .replace(DIACRITICS, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[^ء-ي\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function words(line) {
    const n = normalize(line);
    return n ? n.split(' ') : [];
  }

  /* الهيكل الصوتي التقريبي لنهاية الشطر: نضم آخر كلمتين دون فراغ
   * ليُكتشف الجناس المركّب (مثل «يا ما» مقابل «ياما»). */
  function tail(line, n) {
    const w = words(line);
    return w.slice(-n).join('');
  }

  /* تقدير عدد المقاطع دون تشكيل: كل حرف صامت يبدأ مقطعاً تقريباً،
   * وحروف المد (ا و ي) بعد صامت تُطيل المقطع ولا تبدأ مقطعاً جديداً.
   * النتيجة تقديرية وتُعرض للمستخدم على أنها كذلك. */
  function estimateSyllables(line) {
    let count = 0;
    for (const word of words(line)) {
      let w = word;
      if (w.startsWith('ال') && w.length > 3) w = 'ل' + w.slice(2); // أل التعريف تُدمج في النطق
      const chars = [...w];
      // النواة: الألف، والواو/الياء بعد صامت (ليست في أول الكلمة)
      let nuclei = 0, run = 0, extra = 0;
      for (let i = 0; i < chars.length; i++) {
        const c = chars[i];
        const prevIsNucleus = i > 0 && isN[i - 1];
        const nucleus = (c === 'ا' && i > 0) || ((c === 'و' || c === 'ي') && i > 0 && !prevIsNucleus);
        isN[i] = nucleus;
        if (nucleus) { nuclei++; extra += Math.floor(run / 2); run = 0; }
        else run++;
      }
      if (nuclei === 0) { count += Math.max(1, Math.ceil(run / 2)); continue; }
      extra += Math.floor(run / 2);
      count += nuclei + extra;
    }
    return count;
  }
  const isN = [];

  function splitLines(text) {
    return (text || '')
      .split(/\n|\r|\s*[\/|]\s*/)
      .map(l => l.trim())
      .filter(Boolean);
  }

  /* أنواع الفنون وقواعدها القاعدية المعتمدة في هذه المرحلة */
  const FORMS = {
    ataba: {
      name: 'العتابا',
      lines: 4,
      syllables: [10, 14],
      describe: 'أربعة أشطر؛ الأشطر الثلاثة الأولى تنتهي بجناس (لفظ واحد بمعانٍ مختلفة)، والشطر الرابع يُقفل بقافية «ـاب».'
    },
    mijana: {
      name: 'الميجانا',
      lines: 4,
      syllables: [10, 14],
      describe: 'أربعة أشطر؛ الأشطر الثلاثة الأولى على قافية واحدة، والرابع يُقفل بـ«ـانا» أو قافية الميجانا.'
    },
    zajal_qarradi: {
      name: 'الزجل (القرّادي)',
      lines: 4,
      syllables: [6, 9],
      describe: 'أشطر قصيرة؛ الأشطر الثلاثة الأولى على قافية، والرابع على قافية القفلة الموحدة.'
    },
    murabba: {
      name: 'المربّع',
      lines: 4,
      syllables: [9, 14],
      describe: 'أربعة أشطر بقافية القفلة الموحدة في الشطر الرابع.'
    }
  };

  function checkAtaba(lines, opts) {
    const issues = [];
    const notes = [];
    const form = FORMS.ataba;
    const L = lines.slice(0, 4);

    if (lines.length !== 4) {
      issues.push({ level: 'error', msg: `عدد الأشطر ${lines.length}، والمطلوب 4.` });
    }

    // الجناس: مقارنة نهايات الأشطر الثلاثة الأولى بكلمة أو كلمتين مدمجتين
    let jinas = null;
    if (L.length >= 3) {
      const t1 = [tail(L[0], 1), tail(L[1], 1), tail(L[2], 1)];
      const t2 = [tail(L[0], 2), tail(L[1], 2), tail(L[2], 2)];
      const endsMatch = (arr) => {
        const minLen = Math.min(...arr.map(x => x.length));
        const k = Math.min(minLen, 4);
        if (k < 2) return false;
        const ends = arr.map(x => x.slice(-k));
        return ends.every(e => e === ends[0]);
      };
      const sameSound = (arr) => arr.every(x => x === arr[0]);
      // الجناس المركّب: إحدى النهايات كلمتان تساوي الكلمة الواحدة في غيرها
      const compound = () => {
        const opts2 = [0, 1, 2].map(i => [t1[i], t2[i]]);
        for (const cand of [...opts2[0], ...opts2[1], ...opts2[2]]) {
          if (cand.length < 3) continue;
          if (opts2.every(o => o.includes(cand))) return cand;
        }
        return null;
      };

      if (sameSound(t1)) {
        jinas = { type: 'تام', word: t1[0], endings: t1 };
        notes.push(`الجناس: «${t1[0]}» في الأشطر الثلاثة — تأكد أن لكل منها معنى مختلفاً (لا تستطيع القواعد الحكم على المعنى).`);
      } else {
        const c = compound();
        if (c) {
          jinas = { type: 'مركّب', word: c, endings: t2 };
          notes.push(`جناس مركّب على «${c}».`);
        } else if (endsMatch(t1)) {
          jinas = { type: 'ناقص', word: t1[0], endings: t1 };
          issues.push({ level: 'warn', msg: `النهايات (${t1.join(' / ')}) متشابهة القافية لكنها ليست جناساً تاماً.` });
        } else {
          issues.push({ level: 'error', msg: `لا جناس بين نهايات الأشطر الثلاثة الأولى: ${t1.join(' / ')}.` });
        }
      }
    }

    // القفلة: الشطر الرابع ينتهي بـ «اب»
    if (L.length >= 4) {
      const last = tail(L[3], 1);
      if (/اب$|ابا$|ابي$/.test(last)) {
        notes.push(`القفلة «${last}» صحيحة (ـاب).`);
      } else {
        issues.push({ level: 'error', msg: `الشطر الرابع ينتهي بـ«${last}»، والقفلة في العتابا تكون بـ«ـاب».` });
      }
      if (jinas && L.length >= 3 && tail(L[3], 1) === jinas.word) {
        issues.push({ level: 'warn', msg: 'كلمة القفلة تكرر كلمة الجناس.' });
      }
    }

    const syl = lines.map(estimateSyllables);
    syl.forEach((s, i) => {
      if (s < form.syllables[0] || s > form.syllables[1]) {
        issues.push({ level: 'warn', msg: `الشطر ${i + 1}: نحو ${s} مقطعاً (المعتاد ${form.syllables[0]}–${form.syllables[1]} على الوافر الشعبي) — تقدير قد يحتاج مراجعة سمعية.` });
      }
    });
    const spread = syl.length ? Math.max(...syl) - Math.min(...syl) : 0;
    if (spread > 3) issues.push({ level: 'warn', msg: `تفاوت أطوال الأشطر كبير (${Math.min(...syl)}–${Math.max(...syl)} مقطعاً).` });

    // تكرار جناس مستعمل سابقاً في المحاورة
    if (opts && opts.usedJinas && jinas && opts.usedJinas.includes(jinas.word)) {
      issues.push({ level: 'warn', msg: `كلمة الجناس «${jinas.word}» استُعملت في جولة سابقة.` });
    }

    return { form: 'ataba', lines, syllables: syl, jinas, issues, notes };
  }

  function checkGeneric(formKey, lines) {
    const form = FORMS[formKey];
    const issues = [];
    const notes = [];
    if (lines.length !== form.lines) issues.push({ level: 'error', msg: `عدد الأشطر ${lines.length}، والمطلوب ${form.lines}.` });
    const ends = lines.slice(0, 3).map(l => tail(l, 1).slice(-2));
    if (ends.length === 3 && !(ends[0] === ends[1] && ends[1] === ends[2])) {
      issues.push({ level: 'warn', msg: `قوافي الأشطر الثلاثة الأولى غير متطابقة: ${ends.join(' / ')}.` });
    } else if (ends.length === 3) {
      notes.push(`القافية الموحدة: «${ends[0]}».`);
    }
    if (formKey === 'mijana' && lines[3] && !/انا$|اني$|ان$/.test(tail(lines[3], 1))) {
      issues.push({ level: 'warn', msg: 'قفلة الميجانا تكون عادة بـ«ـانا».' });
    }
    const syl = lines.map(estimateSyllables);
    syl.forEach((s, i) => {
      if (s < form.syllables[0] || s > form.syllables[1]) {
        issues.push({ level: 'warn', msg: `الشطر ${i + 1}: نحو ${s} مقطعاً (المعتاد ${form.syllables[0]}–${form.syllables[1]}) — تقدير.` });
      }
    });
    return { form: formKey, lines, syllables: syl, jinas: null, issues, notes };
  }

  function validate(formKey, input, opts) {
    const lines = Array.isArray(input) ? input.map(s => s.trim()).filter(Boolean) : splitLines(input);
    const res = formKey === 'ataba' ? checkAtaba(lines, opts) : checkGeneric(formKey, lines);
    const errors = res.issues.filter(i => i.level === 'error').length;
    const warns = res.issues.filter(i => i.level === 'warn').length;
    res.score = Math.max(0, 100 - errors * 30 - warns * 8);
    res.ok = errors === 0;
    return res;
  }

  const api = { normalize, words, tail, estimateSyllables, splitLines, validate, FORMS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AtabaValidator = api;
})(typeof window !== 'undefined' ? window : globalThis);
