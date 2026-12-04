/* التشغيل المحلي داخل المتصفح عبر WebLLM ‏(WebGPU): بلا إنترنت بعد التنزيل، وبلا مفتاح، وبلا تكلفة.
 * المكتبة تُحمّل عند الطلب فقط (من jsDelivr)، والنموذج يُنزّل مرة واحدة ويُخزّن في المتصفح.
 * لا يُنزّل أي نموذج تلقائياً: التنزيل بقرار من المستخدم في الإعدادات.
 */
(function (root) {
  'use strict';
  const LIB = ['https://esm.run/@mlc-ai/web-llm@0.2', 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2/+esm'];
  // عائلات أقدر على العربية أولاً، ثم الأصغر حجماً
  const PREFERRED = /qwen3|qwen2\.5|gemma-?3|gemma-2|llama-3\.2|phi-4|ministral|smollm2/i;
  let libP = null, engine = null, engineModel = null, loading = null;

  function available() { return !!(root.navigator && navigator.gpu); }

  async function lib() {
    if (!libP) {
      libP = (async () => {
        let err;
        for (const u of LIB) { try { return await import(u); } catch (e) { err = e; } }
        libP = null;
        throw new Error('تعذر تحميل مكتبة WebLLM (يلزم اتصال في أول مرة): ' + (err && err.message));
      })();
    }
    return libP;
  }

  async function gpuInfo() {
    if (!available()) return { ok: false, why: 'المتصفح لا يدعم WebGPU. على الآيباد يلزم iPadOS 26 أو أحدث مع Safari.' };
    try {
      const a = await navigator.gpu.requestAdapter();
      if (!a) return { ok: false, why: 'لم يُعثر على معالج رسوميات متوافق.' };
      return { ok: true, maxBuffer: a.limits && a.limits.maxBufferSize, f16: a.features && a.features.has && a.features.has('shader-f16') };
    } catch (e) { return { ok: false, why: e.message }; }
  }

  async function list() {
    if (!available()) return [];
    const w = await lib();
    const all = (w.prebuiltAppConfig && w.prebuiltAppConfig.model_list) || [];
    const picks = all.filter(m => PREFERRED.test(m.model_id) && /q4f16|q4f32/.test(m.model_id) && !/coder|math|vision|-vl|r1-distill/i.test(m.model_id))
      .filter(m => !m.vram_required_MB || m.vram_required_MB < 7000);
    const out = [];
    for (const m of picks) {
      let cached = false;
      try { cached = await w.hasModelInCache(m.model_id); } catch { /* */ }
      out.push({ id: m.model_id, name: m.model_id.replace(/-MLC$/, ''), sizeMB: m.vram_required_MB ? Math.round(m.vram_required_MB) : null, lowResource: !!m.low_resource_required, cached });
    }
    out.sort((a, b) => (b.cached - a.cached) || (/qwen3/i.test(b.id) - /qwen3/i.test(a.id)) || ((a.sizeMB || 9e9) - (b.sizeMB || 9e9)));
    return out;
  }

  async function load(model, onProgress) {
    if (engine && engineModel === model) return engine;
    if (loading) await loading.catch(() => {});
    const w = await lib();
    loading = (async () => {
      if (engine) { try { await engine.unload(); } catch { /* */ } }
      engine = await w.CreateMLCEngine(model, { initProgressCallback: p => onProgress && onProgress(p) });
      engineModel = model;
      return engine;
    })();
    try { return await loading; } finally { loading = null; }
  }

  async function chat({ model, system, prompt, maxTokens, temperature }) {
    const e = await load(model);
    const r = await e.chat.completions.create({
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      max_tokens: Math.min(maxTokens || 800, 1500), temperature
    });
    const u = r.usage || {};
    return { text: r.choices[0].message.content || '', usage: { in: u.prompt_tokens, out: u.completion_tokens } };
  }

  async function remove(model) {
    const w = await lib();
    if (engineModel === model && engine) { try { await engine.unload(); } catch { /* */ } engine = null; engineModel = null; }
    await w.deleteModelAllInfoInCache(model);
  }

  root.AtabaLocal = { available, gpuInfo, list, load, chat, remove };
})(window);
