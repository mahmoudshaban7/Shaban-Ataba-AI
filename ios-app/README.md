# تطبيق الآيباد الأصلي (Capacitor)

يغلّف تطبيق الويب نفسه في تطبيق iPad أصلي، فيضيف:
- **سلسلة مفاتيح Apple (Keychain)** لحفظ مفاتيح API عبر `capacitor-secure-storage-plugin`.
- **شبكة أصلية** (`CapacitorHttp`) فلا يحجبها CORS: كل المزوّدين، ومنهم SambaNova وNVIDIA وCloudflare، يعملون دون وسيط.

كل الميزات والبيانات هي نفسها، لأن الكود هو `web/` نفسه.

## ما يُبنى تلقائياً
سير العمل «بناء تطبيق الآيباد الأصلي» في GitHub Actions يبني التطبيق للمحاكي **دون توقيع**، ليتأكد أنه يُترجم بعد كل تغيير.

## التثبيت على آيبادك
Apple لا تسمح بتثبيت تطبيق على جهاز حقيقي دون توقيع، والتوقيع يحتاج **Mac عليه Xcode**:
```bash
cd ios-app
npm install
npm run copy-web
npx cap add ios      # أول مرة فقط
npx cap sync ios
npx cap open ios     # يفتح Xcode
```
في Xcode: اختر فريقك من **Signing & Capabilities**، ثم وصّل الآيباد واضغط ▶.
- **Apple ID مجاني:** يعمل التطبيق 7 أيام، ثم تعيد تثبيته.
- **Apple Developer (99$ سنوياً):** تثبيت دائم وTestFlight. هذه تكلفة من Apple وليست من التطبيق؛ ولا تلزم إذا اكتفيت بتطبيق الويب.

## دون Mac
استعمل تطبيق الويب من الشاشة الرئيسية في Safari. يعمل بالكامل، والفرق:
- المفاتيح تُحفظ مشفرة بـ AES-256 بمفتاح غير قابل للاستخراج في المتصفح، بدلاً من Keychain.
- SambaNova وNVIDIA وCloudflare تحتاج الوسيط (`relay/README.md`).
