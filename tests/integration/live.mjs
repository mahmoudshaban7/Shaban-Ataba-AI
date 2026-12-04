// اختبار تكامل حيّ بكود التطبيق نفسه (providers + router + bench) على الواجهات الرسمية.
// يعمل في GitHub Actions بالمفاتيح المحفوظة في Secrets. يتخطى أي مزوّد بلا مفتاح.
// حماية 0$ فعّالة: الوضع مجاني، وClaude غير مستعمل، وOpenRouter بالنماذج المجانية فقط.
// وجود المفتاح في Secrets يعني أن صاحبه أكّد أن الحساب مجاني (ATTEST_FREE=1).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const R = require('../../web/js/router.js');
const B = require('../../web/js/bench.js');

const E = process.env;
const secrets = {
  'key.openrouter': E.OPENROUTER_API_KEY, 'key.groq': E.GROQ_API_KEY, 'key.cohere': E.COHERE_API_KEY,
  'key.sambanova': E.SAMBANOVA_API_KEY, 'key.nvidia': E.NVIDIA_API_KEY, 'key.cloudflare': E.CLOUDFLARE_API_TOKEN
};
const have = Object.entries(secrets).filter(([, v]) => v).map(([k]) => k.slice(4));
const out = { at: new Date().toISOString(), providers: {}, compose: null, bench: [] };
const md = ['## اختبار التكامل الحيّ (كود التطبيق نفسه)', ''];
if (!have.length) {
  md.push('لا توجد مفاتيح في Secrets؛ تخطي. أضف مفتاحاً مجانياً واحداً على الأقل (مثلاً OPENROUTER_API_KEY).');
} else {
  let state = R.defaults();
  for (const id of have) state.providers[id] = { enabled: true, attestFree: E.ATTEST_FREE === '1', accountId: id === 'cloudflare' ? E.CLOUDFLARE_ACCOUNT_ID : undefined, models: [] };
  const router = R.create({
    storage: { load: () => state, save: s => { state = s; } },
    getSecret: async k => secrets[k] || '',
    nativeFetch: fetch, // Node لا يخضع لـ CORS، مثل تطبيق سطح المكتب والآيباد الأصلي
    env: () => ({ online: true, pageProtocol: 'https:' })
  });
  md.push('| المزوّد | الاكتشاف | النماذج المتاحة مجاناً | اختبار الاتصال |', '|---|---|---|---|');
  for (const id of have) {
    const t = await router.testProvider(id);
    const usable = (router.pcfg(id).models || []).filter(m => router.costCheck({ ...require('../../web/js/providers.js').byId[id] }, m.id).ok).length;
    out.providers[id] = t;
    md.push(`| ${id} | ${t.count ?? '—'} | ${usable} | ${t.ok ? `✅ ${t.model} (${(t.ms / 1000).toFixed(1)} ث)` : '❌ ' + String(t.error).split('\n').slice(0, 2).join(' ').slice(0, 160)} |`);
  }
  try {
    const AI = require('../../web/js/ai.js');
    AI.setRouter(router);
    const text = await AI.complete({ task: 'compose', system: AI.systemPrompt('الفلسطينية الشمالية'), prompt: AI.singlePrompt({ count: 1, formName: 'العتابا', form: 'ataba', topic: 'جنين والزيتون', style: 'أصيل', shaaban: true }, ''), maxTokens: 900 });
    const v = (AI.extractJSON(text).verses || [])[0] || {};
    const g = B.verseScore('ataba', v);
    out.compose = { by: AI.complete.last, lines: v.lines, grade: g };
    md.push('', `### بيت كتبه ${AI.complete.last.provider} · ${AI.complete.last.model}`, '```', (v.lines || []).join('\n'), '```', `القواعد ${g.rules}/100 · اللهجة ${g.dialect}/100 · اختلاف معاني الجناس ${g.wordplay}/100 · الوزن ${g.meter}/100`);
  } catch (e) { md.push('', 'تعذر التأليف: ' + e.message.slice(0, 300)); }
  const n = +(E.BENCH_MODELS || 4);
  const seen = new Set(), picks = [];
  for (const c of await router.candidates('round')) { const k = router.mkey(c.p.id, c.model); if (!seen.has(k)) { seen.add(k); picks.push(c); } }
  const per = {};
  const list = picks.filter(c => (per[c.p.id] = (per[c.p.id] || 0) + 1) <= 2).slice(0, n);
  if (list.length) md.push('', '### القياس على العتابا', '| النموذج | الكلي | تأليف | محاورة | تخطيط | زمن/طلب |', '|---|---|---|---|---|---|');
  for (const c of list) {
    const sc = await B.runModel(router, c.p.id, c.model);
    out.bench.push({ provider: c.p.id, model: c.model, ...sc });
    md.push(`| ${c.p.id} · ${c.model} | **${sc.overall}** | ${sc.compose} | ${sc.round} | ${sc.plan} | ${(sc.ms / 1000).toFixed(1)} ث |`);
  }
  const anth = state.log.filter(l => l.provider === 'anthropic').length;
  md.push('', `طلبات إلى مزوّد مدفوع: **${anth}** · الإنفاق: **0$**`);
  if (anth) { console.error('طلب إلى مزوّد مدفوع!'); process.exitCode = 1; }
}
fs.writeFileSync('live-report.json', JSON.stringify(out, null, 2));
console.log(md.join('\n'));
if (E.GITHUB_STEP_SUMMARY) fs.appendFileSync(E.GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
