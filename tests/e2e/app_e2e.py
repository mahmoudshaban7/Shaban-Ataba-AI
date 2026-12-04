"""اختبار شامل للتطبيق في متصفح حقيقي (Chromium) مع مزوّدين وهميين:
   python3 tests/e2e/app_e2e.py
يتحقق من: الترحيل من 0.1 دون فقد بيانات، وتشفير المفاتيح، ووضع 0$، والاكتشاف،
والانتقال التلقائي عند 429، والتأليف، والمحاورة، والقياس، وعدم لمس Claude.
"""
import json, os, re, sys, threading, http.server, socketserver, functools, time
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'web')
PORT = int(os.environ.get("PORT", "8799"))
SHOTS = os.environ.get('SHOTS', '/tmp/ataba-shots')
os.makedirs(SHOTS, exist_ok=True)

Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
Handler = functools.partial(Quiet, directory=ROOT)
socketserver.TCPServer.allow_reuse_address = True
httpd = socketserver.TCPServer(('127.0.0.1', PORT), Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()

GOOD_LINES = ['يا طير اللي على غصن الزيتون حامي', 'سلّم على الأهل وقلبي بالشوق حامي', 'وقلّو لابن عمي ظلّك حا مي', 'ما عاد إلي غير الصبر والعتاب']
ROUND2 = ['يا ريت الدهر يرجع لي زمانه', 'وأشوف الأهل ونرجع زي زمانه', 'وأقول للي جفاني زي ما نه', 'عتابك يا خيي أحلى عتاب']
OR_MODELS = {'data': [
    {'id': 'qwen/qwen3-235b:free', 'name': 'Qwen3 235B (free)', 'pricing': {'prompt': '0', 'completion': '0'}, 'architecture': {'input_modalities': ['text'], 'output_modalities': ['text']}},
    {'id': 'openai/gpt-5.2', 'pricing': {'prompt': '0.000002', 'completion': '0.00001'}, 'architecture': {'input_modalities': ['text'], 'output_modalities': ['text']}},
]}
calls = []
fails = []

def check(cond, msg):
    print(('✓ ' if cond else '✗ ') + msg)
    if not cond: fails.append(msg)

def reply_for(prompt):
    if 'خطّط محاورة' in prompt:
        return {'title': 'الأرض والصبر', 'arc': 'تحدٍّ ثم مصالحة', 'rounds': [{'n': 1, 'poet': 0, 'idea': 'افتتاح'}, {'n': 2, 'poet': 1, 'idea': 'رد'}]}
    if 'أنت الآن' in prompt:
        second = 'الجولة 2 من' in prompt
        return {'lines': ROUND2 if second else GOOD_LINES, 'jinas': 'زمانه' if second else 'حامي', 'meanings': ['وقته', 'مثل وقته', 'زي ما هو'] if second else ['حارس', 'ساخن', 'كفى ماءً']}
    if 'قل: جاهز' in prompt:
        return None
    return {'verses': [{'lines': GOOD_LINES, 'jinas': 'حامي', 'meanings': ['حارس', 'ساخن', 'كفى ماءً']}]}

CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-expose-headers': '*'}

def handle(route, request):
    url = request.url
    if request.method == 'OPTIONS':
        return route.fulfill(status=204, headers=CORS)
    body = request.post_data_json if request.method == 'POST' else None
    calls.append({'url': url, 'body': body})
    if 'anthropic.com' in url:
        return route.fulfill(status=500, headers=CORS, body='{"error":{"message":"must never be called"}}')
    if 'openrouter.ai/api/v1/models' in url:
        return route.fulfill(status=200, headers={**CORS, 'content-type': 'application/json'}, body=json.dumps(OR_MODELS))
    if 'openrouter.ai/api/v1/key' in url:
        return route.fulfill(status=200, headers={**CORS, 'content-type': 'application/json'}, body=json.dumps({'data': {'is_free_tier': True, 'limit_remaining': None, 'usage': 0}}))
    if 'api.groq.com/openai/v1/models' in url:
        return route.fulfill(status=200, headers={**CORS, 'content-type': 'application/json'}, body=json.dumps({'data': [{'id': 'llama-3.3-70b-versatile'}, {'id': 'whisper-large-v3'}]}))
    if 'chat/completions' in url:
        if 'openrouter' in url and STATE['or429']:
            STATE['or429'] -= 1
            return route.fulfill(status=429, headers={**CORS, 'retry-after': '20'}, body='{"error":{"message":"Rate limit exceeded: free-models-per-min"}}')
        prompt = body['messages'][-1]['content']
        r = reply_for(prompt)
        content = 'جاهز' if r is None else json.dumps(r, ensure_ascii=False)
        h = {**CORS, 'content-type': 'application/json'}
        if 'groq' in url: h.update({'x-ratelimit-remaining-requests': '14399', 'x-ratelimit-limit-requests': '14400'})
        return route.fulfill(status=200, headers=h, body=json.dumps({'choices': [{'message': {'content': content}}], 'usage': {'prompt_tokens': 50, 'completion_tokens': 40}}, ensure_ascii=False))
    return route.fulfill(status=404, headers=CORS, body='{}')

STATE = {'or429': 0}

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 1180, 'height': 900}, locale='ar')
    errors = []
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    ctx.route(re.compile(r'https://(openrouter\.ai|api\.groq\.com|api\.anthropic\.com|api\.cohere\.(ai|com))/.*'), handle)
    page.on('dialog', lambda d: d.accept())

    # بيانات مستخدم من الإصدار 0.1
    page.goto(f'http://127.0.0.1:{PORT}/index.html')
    page.evaluate("""() => {
      localStorage.clear();
      localStorage.setItem('ataba.settings', JSON.stringify({provider:'anthropic', anthropicKey:'sk-ant-OLDKEY-123456', anthropicModel:'claude-sonnet-5-5'}));
      localStorage.setItem('ataba.library', JSON.stringify([{id:'L1', poet:'موسى الحافظ', form:'ataba', text:'بيت قديم موثق', added:1}]));
      localStorage.setItem('ataba.projects', JSON.stringify([{id:'P1', cfg:{topic:'قديم', form:'ataba', formName:'العتابا', rounds:2, dialect:'', challenge:'', poets:[{name:'شعبان',persona:''},{name:'أبو سليم',persona:''}]}, plan:null, rounds:[], created:1, updated:1}]));
      localStorage.setItem('ataba.voiceMap', JSON.stringify({'شعبان': {rate: 0.9, pitch: 1.1}}));
    }""")
    page.reload(); page.wait_for_timeout(1500)

    ls = page.evaluate('() => JSON.stringify(localStorage)')
    check('sk-ant-OLDKEY-123456' not in ls, 'المفتاح القديم لم يعد نصاً صريحاً في التخزين')
    check('ataba.secret.key.anthropic' in ls, 'المفتاح نُقل إلى الخزنة المشفرة')
    dec = page.evaluate("() => AtabaKeyStore.get('key.anthropic')")
    check(dec == 'sk-ant-OLDKEY-123456', 'فك التشفير يعيد المفتاح نفسه')
    keep = page.evaluate("() => [JSON.parse(localStorage['ataba.library']).length, JSON.parse(localStorage['ataba.projects']).length, JSON.parse(localStorage['ataba.voiceMap'])['شعبان'].rate]")
    check(keep == [1, 1, 0.9], 'المكتبة والمشاريع والأصوات محفوظة كما هي')
    check(page.locator('#status').inner_text().find('مجاني 100%') >= 0, 'شريط الحالة يعرض «مجاني 100%»')

    # الإعدادات
    page.click('button[data-tab=settings]'); page.wait_for_timeout(500)
    check('مجاني 100%' in page.inner_text('#eng-mode'), 'لافتة الوضع المجاني ظاهرة')
    claude = page.locator('.prov[data-p=anthropic] > summary').inner_text()
    check('محجوب' in claude, 'Claude معروض كمحجوب في الوضع المجاني')

    # OpenRouter
    page.click('.prov[data-p=openrouter] > summary')
    page.fill('.prov[data-p=openrouter] [data-f=key]', 'sk-or-v1-testkey-0001')
    page.click('.prov[data-p=openrouter] [data-a=savekey]'); page.wait_for_timeout(1200)
    txt = page.inner_text('.prov[data-p=openrouter]')
    check('1 مجاني' in txt or '(1 مجاني' in txt or 'مجاني · أُخفي 1 مدفوع' in txt, 'OpenRouter: اكتُشف النموذج المجاني وأُخفي المدفوع')
    check(page.evaluate("() => localStorage.getItem('ataba.engine').includes('sk-or-v1')") is False, 'مفتاح OpenRouter ليس في إعدادات المحرك')

    # Groq مع تأكيد الخطة المجانية
    page.click('.prov[data-p=groq] > summary')
    page.fill('.prov[data-p=groq] [data-f=key]', 'gsk_testkey_0002')
    page.click('.prov[data-p=groq] [data-a=savekey]'); page.wait_for_timeout(1000)
    if page.locator('.prov[data-p=groq]').get_attribute('open') is None:
        page.click('.prov[data-p=groq] > summary')
    page.check('.prov[data-p=groq] [data-f=attestFree]'); page.wait_for_timeout(600)
    check('جاهز' in page.locator('.prov[data-p=groq] > summary').inner_text(), 'Groq جاهز بعد التأكيد')
    page.click('.prov[data-p=groq] [data-a=test]'); page.wait_for_timeout(1500)
    gm = page.inner_text('.prov[data-p=groq] [data-msg]')
    check('يعمل' in gm, 'زر «اختبر الاتصال» ينجح مع Groq: ' + gm[:200])
    page.screenshot(path=f'{SHOTS}/settings.png', full_page=True)

    # التأليف مع 429 من OpenRouter ← انتقال تلقائي إلى Groq
    STATE['or429'] = 5
    page.click('button[data-tab=studio]')
    page.fill('#s-topic', 'الغربة')
    page.click('#s-go'); page.wait_for_selector('#s-out .verse', timeout=15000)
    out = page.inner_text('#s-out')
    check('حامي' in out, 'استوديو التأليف كتب البيت')
    check('groq' in out, 'انتقل تلقائياً إلى Groq بعد 429 من OpenRouter')
    STATE['or429'] = 0

    # المحاورة
    page.click('button[data-tab=arena]')
    page.fill('#a-topic', 'الأرض والصبر')
    page.fill('#a-rounds', '2')
    page.click('#a-start')
    page.wait_for_function("() => document.querySelectorAll('#d-rounds .verse').length >= 2", timeout=30000)
    check(page.locator('#d-rounds .verse').count() == 2, 'المحاورة اكتملت بجولتين')
    page.screenshot(path=f'{SHOTS}/arena.png', full_page=False)

    # القياس
    page.click('button[data-tab=settings]'); page.wait_for_timeout(400)
    page.fill('#eng-bench-n', '1')
    page.click('#eng-bench-run')
    page.wait_for_function("() => /اكتمل القياس/.test(document.querySelector('#eng-bench-msg').textContent)", timeout=30000)
    check(page.locator('#eng-bench-results tr').count() >= 2, 'جدول القياس يعرض النتيجة')
    log = page.inner_text('#eng-log')
    check('تجاوز حد الطلبات' in log, 'سجل الاستهلاك يعرض حالة 429')
    page.screenshot(path=f'{SHOTS}/bench.png', full_page=True)

    # النسخة الاحتياطية لا تحتوي أي مفتاح
    backup = page.evaluate("""() => JSON.stringify({engine: (function(){ const r=AtabaEngineUI.router.state; return r; })()})""")
    with page.expect_download() as dl:
        page.click('#bk-export')
    content = open(dl.value.path(), encoding='utf-8').read()
    check(all(k not in content for k in ['sk-or-v1-testkey', 'gsk_testkey', 'sk-ant-OLDKEY']), 'النسخة الاحتياطية خالية من المفاتيح')

    anth = [c for c in calls if 'anthropic' in c['url']]
    check(not anth, 'لم يُرسل أي طلب إلى Claude المدفوع' + (': ' + ', '.join(c['url'] for c in anth) if anth else ''))
    paid = [c for c in calls if c['body'] and c['body'].get('model') == 'openai/gpt-5.2']
    check(not paid, 'لم يُرسل أي طلب إلى نموذج OpenRouter مدفوع')
    orc = [c for c in calls if 'openrouter' in c['url'] and 'chat' in c['url']]
    check(all(c['body']['provider']['max_price'] == {'prompt': 0, 'completion': 0, 'request': 0, 'image': 0} for c in orc) and orc, 'كل طلبات OpenRouter تحمل سقف سعر 0')
    errs = [e for e in errors if 'favicon' not in e and '429' not in e and 'Failed to load resource' not in e]
    check(not errs, 'لا أخطاء JavaScript في الصفحة' + (': ' + ' | '.join(errs[:3]) if errs else ''))
    b.close()

httpd.shutdown()
print(f"\n{'نجح الكل' if not fails else str(len(fails)) + ' فشل'}")
sys.exit(1 if fails else 0)
