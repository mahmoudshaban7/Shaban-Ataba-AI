/* طبقة الاتصال بمحركات الذكاء الاصطناعي.
 * - anthropic: Claude عبر مفتاح API الخاص بالمستخدم (يُحفظ على الجهاز فقط).
 * - openai: أي خادم متوافق مع OpenAI، ومنه Ollama وLM Studio للتشغيل المحلي على ويندوز/ماك.
 */
(function (root) {
  'use strict';

  async function complete({ settings, system, prompt, maxTokens = 2000, temperature = 0.9 }) {
    const p = settings.provider;
    if (p === 'anthropic') {
      if (!settings.anthropicKey) throw new Error('أدخل مفتاح Claude API في الإعدادات.');
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': settings.anthropicKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model: settings.anthropicModel || 'claude-sonnet-5-5',
          max_tokens: maxTokens,
          temperature,
          system,
          messages: [{ role: 'user', content: prompt }]
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data.error && data.error.message) || `خطأ ${r.status} من Claude API`);
      return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    }
    if (p === 'openai') {
      const base = (settings.openaiBase || 'http://localhost:11434/v1').replace(/\/$/, '');
      const headers = { 'content-type': 'application/json' };
      if (settings.openaiKey) headers.authorization = 'Bearer ' + settings.openaiKey;
      const r = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: settings.openaiModel || 'qwen2.5:7b',
          temperature,
          max_tokens: maxTokens,
          messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }]
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data.error && (data.error.message || data.error)) || `خطأ ${r.status} من الخادم`);
      return data.choices[0].message.content;
    }
    throw new Error('لم يُحدَّد محرك ذكاء اصطناعي. افتح الإعدادات.');
  }

  function extractJSON(text) {
    const t = text.replace(/```json|```/g, '');
    const s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s < 0 || e < s) throw new Error('لم يُرجع النموذج JSON صالحاً.');
    return JSON.parse(t.slice(s, e + 1));
  }

  const FORM_RULES = {
    ataba: `العتابا: بيت من أربعة أشطر على الوافر الشعبي (نحو 11–13 مقطعاً للشطر بالنطق الفلسطيني).
الأشطر الثلاثة الأولى تنتهي بكلمة واحدة لفظاً مختلفة المعنى في كل شطر (جناس تام أو مركّب، مثل: حامي=حارس / حامي=ساخن / حا مي=كفى ماءً).
الشطر الرابع يُقفل بكلمة منتهية بـ«ـاب» (عتاب، أحباب، غياب، تراب...).
الجناس هو روح العتابا: يجب أن يكون المعنى في كل شطر مختلفاً بوضوح.`,
    mijana: `الميجانا: أربعة أشطر؛ الثلاثة الأولى على قافية واحدة، والرابع يُقفل بـ«ـانا».`,
    zajal_qarradi: `الزجل القرّادي: أشطر قصيرة (نحو 7–8 مقاطع)، الثلاثة الأولى على قافية واحدة، والرابع على قافية القفلة.`,
    murabba: `المربّع: أربعة أشطر، الثلاثة الأولى على قافية، والرابع يعود إلى قافية القفلة الموحدة.`
  };

  const SHAABAN = `شعبان: شاعر عتابا وزجل فلسطيني افتراضي من جنين وريفها، لهجته لهجة شمال الضفة (القاف تُلفظ كافاً أو گافاً بحسب القرية، «هسّا»، «إشي»، «بدّي»، «منيح»، «زلمة»...).
سريع البديهة، قوي الحجة، يحب الجناس المركّب والصورة الريفية (الزيتون، البيادر، الحاكورة، العين، الطابون، المرج، الجبل)، يحترم خصمه ويرد عليه بالمعنى قبل القافية.`;

  function systemPrompt(dialect) {
    return `أنت شاعر شعبي فلسطيني محترف في العتابا والزجل والميجانا والمربّع والمحاورات الشعرية.
تكتب باللهجة ${dialect || 'الفلسطينية الشمالية'} المحكية لا بالفصحى، بإملاء يقارب النطق.
لا تنسب أبياتاً إلى شعراء حقيقيين، ولا تقلّد أبياتاً معروفة؛ كل ما تكتبه أصيل.
تلتزم تماماً بصيغة الإخراج المطلوبة (JSON فقط دون شرح).`;
  }

  function planPrompt(cfg, examples) {
    const poets = cfg.poets.map((p, i) => `${i + 1}. ${p.name}: ${p.persona}`).join('\n');
    return `خطّط محاورة شعرية كاملة قبل كتابتها.
الموضوع: ${cfg.topic}
اللون: ${cfg.formName}
${FORM_RULES[cfg.form]}
عدد الجولات: ${cfg.rounds} (الجولة = بيت واحد من شاعر واحد، والشعراء يتناوبون بالترتيب)
الشعراء:
${poets}
مستوى التحدي: ${cfg.challenge}
${cfg.form === 'ataba' || cfg.poets.some(p => /شعبان/.test(p.name)) ? SHAABAN : ''}
${examples}
المطلوب: مسار درامي واحد متماسك — افتتاح قوي، ثم تصاعد في التحدي، ثم ذروة، ثم خاتمة جامعة. كل جولة ترد على ما قبلها ولا تكرر فكرة سابقة.
أخرج JSON فقط:
{"title":"عنوان المحاورة","arc":"وصف المسار في سطرين","rounds":[{"n":1,"poet":0,"idea":"فكرة الجولة بجملة واحدة","replies_to":"ما الذي ترد عليه من الجولة السابقة"}]}
يجب أن يحتوي rounds على ${cfg.rounds} عنصراً بالضبط، وpoet هو رقم الشاعر بدءاً من 0.`;
  }

  function roundPrompt(cfg, plan, idx, history, usedJinas, feedback, examples) {
    const r = plan.rounds[idx];
    const poet = cfg.poets[r.poet] || cfg.poets[idx % cfg.poets.length];
    const recent = history.slice(-6).map(h => `[${h.n}] ${h.poetName}:\n${h.lines.join('\n')}`).join('\n\n');
    const earlier = plan.rounds.slice(0, Math.max(0, idx - 6)).map(x => `${x.n}: ${x.idea}`).join(' | ');
    return `أنت الآن ${poet.name} (${poet.persona}).
${/شعبان/.test(poet.name) ? SHAABAN : ''}
المحاورة: «${plan.title}» — ${plan.arc}
الموضوع: ${cfg.topic}
${FORM_RULES[cfg.form]}
${earlier ? 'أفكار الجولات الأقدم (لا تكررها): ' + earlier : ''}
آخر الجولات:
${recent || '(هذه الجولة الافتتاحية)'}

الجولة ${idx + 1} من ${plan.rounds.length}. فكرتها: ${r.idea}
${r.replies_to ? 'ترد على: ' + r.replies_to : ''}
${idx === plan.rounds.length - 1 ? 'هذه الخاتمة: اجمع خيوط المحاورة بقفلة قوية.' : ''}
كلمات جناس مستعملة سابقاً (ممنوع تكرارها): ${usedJinas.join('، ') || 'لا يوجد'}
${examples}
${feedback ? 'المحاولة السابقة رُفضت لهذه الأسباب، أصلحها:\n' + feedback : ''}
أخرج JSON فقط:
{"lines":["الشطر 1","الشطر 2","الشطر 3","الشطر 4"],"jinas":"كلمة الجناس","meanings":["معنى الجناس في الشطر 1","في 2","في 3"]}`;
  }

  function singlePrompt(cfg, examples) {
    return `اكتب ${cfg.count} ${cfg.count > 1 ? 'أبيات' : 'بيتاً'} من ${cfg.formName} عن: ${cfg.topic}
${FORM_RULES[cfg.form]}
${cfg.shaaban ? SHAABAN : ''}
الأسلوب: ${cfg.style || 'شعبي أصيل'}
${examples}
أخرج JSON فقط:
{"verses":[{"lines":["","","",""],"jinas":"","meanings":["","",""]}]}`;
  }

  function reviewPrompt(text) {
    return `قيّم هذه المحاورة الشعرية الشعبية كناقد متخصص. لا تجامل.
${text}
أخرج JSON فقط:
{"coherence":0-15,"jinas":0-10,"meter":0-10,"imagery":0-10,"dialect":0-10,"replies":0-15,"summary":"خلاصة في 3 أسطر","weak_rounds":[{"n":0,"why":""}]}`;
  }

  root.AtabaAI = { complete, extractJSON, systemPrompt, planPrompt, roundPrompt, singlePrompt, reviewPrompt, FORM_RULES };
})(window);
