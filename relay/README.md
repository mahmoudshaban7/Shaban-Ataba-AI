# الوسيط (Cloudflare Worker) — مجاني

## لماذا؟
فحص فعلي من خوادم GitHub (ديسمبر 2026) أظهر أن **SambaNova وNVIDIA وCloudflare Workers AI** لا تسمح لصفحات الويب بالاتصال بها مباشرة (CORS). في Safari يظهر ذلك بالرسالة **«Load failed»**.
الوسيط عامل صغير على حسابك المجاني في Cloudflare يمرر الطلب إلى العنوان الرسمي فقط.

- لا يحفظ المفاتيح ولا المحتوى.
- يقبل فقط: عناوين المزوّدين الرسمية، ومسارَي الدردشة وقائمة النماذج، وصفحة تطبيقك، ورمزك السري.
- خطة Workers المجانية: 100,000 طلب يومياً، دون بطاقة.

لا يلزم الوسيط في **نسخة سطح المكتب** ولا في **تطبيق الآيباد الأصلي**، ولا لـ OpenRouter وGroq وCohere.

## النشر من لوحة Cloudflare (دون أدوات)
1. افتح https://dash.cloudflare.com وسجّل الدخول أو أنشئ حساباً مجانياً.
2. **Workers & Pages** → **Create** → **Create Worker** → سمّه `ataba-relay` → **Deploy**.
3. **Edit code** → احذف المحتوى والصق محتوى `relay/worker.js` كاملاً → **Deploy**.
4. **Settings** → **Variables and Secrets** → **Add**:
   - النوع **Secret**، الاسم `RELAY_TOKEN`، والقيمة كلمة سر طويلة تختارها (مثلاً 32 حرفاً عشوائياً).
5. انسخ عنوان العامل (مثل `https://ataba-relay.<اسمك>.workers.dev`).
6. في التطبيق: **المحركات والإعدادات** → **الوسيط** → الصق العنوان والرمز → **احفظ** ثم **اختبر الوسيط**.

## أو النشر من GitHub Actions
أضف في المستودع: **Settings → Secrets and variables → Actions**:
- `CLOUDFLARE_API_TOKEN`: رمز بقالب **Edit Cloudflare Workers**
- `CLOUDFLARE_ACCOUNT_ID`
- `RELAY_TOKEN`

ثم شغّل من **Actions** سير العمل «نشر الوسيط على Cloudflare».

## Cloudflare Workers AI نفسه
لاستعمال نماذج Cloudflare: أنشئ رمزاً بصلاحية **Workers AI: Read** من https://dash.cloudflare.com/profile/api-tokens، وأدخله مع رقم الحساب في بطاقة Cloudflare داخل التطبيق.
الخطة المجانية تمنح 10,000 «نيورون» يومياً وتتوقف عندها. على خطة **Workers Paid** يُحاسب ما زاد، فلا تؤكد «الخطة المجانية» في التطبيق إذا كان حسابك مدفوعاً.
