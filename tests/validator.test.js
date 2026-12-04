// اختبارات محرك التدقيق: node tests/validator.test.js
const assert = require('assert');
const V = require('../web/js/validator.js');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓', name); };

const good = ['يا طير اللي على غصن الزيتون حامي', 'سلّم على الأهل وقلبي بالشوق حامي', 'وقلّو لابن عمي ظلّك حا مي', 'ما عاد إلي غير الصبر والعتاب'];

t('بيت سليم: جناس مركّب وقفلة ـاب', () => {
  const r = V.validate('ataba', good);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.jinas.word, 'حامي');
});
t('قفلة خاطئة تُرفض', () => {
  const r = V.validate('ataba', [...good.slice(0, 3), 'ما عاد إلي غير الصبر والسهر']);
  assert.strictEqual(r.ok, false);
});
t('غياب الجناس يُرفض', () => {
  const r = V.validate('ataba', ['يا طير روح عالبلد', 'وسلّم على أهلي', 'وقلّهم إني مشتاق', 'ما عاد إلي غير العتاب']);
  assert.strictEqual(r.ok, false);
});
t('عدد الأشطر', () => assert.strictEqual(V.validate('ataba', 'شطر واحد').ok, false));
t('تكرار جناس مستعمل', () => {
  const r = V.validate('ataba', good, { usedJinas: ['حامي'] });
  assert.ok(r.issues.some(i => /استُعملت/.test(i.msg)));
});
t('التطبيع يوحّد الهمزات والتاء المربوطة', () => assert.strictEqual(V.normalize('أَحِبَّةٌ'), 'احبه'));
t('تقدير المقاطع في المدى المعقول', () => good.forEach(l => { const s = V.estimateSyllables(l); assert.ok(s >= 9 && s <= 15, l + ' → ' + s); }));
t('الفصل بالشرطة المائلة', () => assert.strictEqual(V.splitLines('أ / ب / ج / د').length, 4));
console.log(`\n${n} اختبارات ناجحة`);
