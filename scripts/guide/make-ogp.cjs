// 解説ページを LINE や X で共有したときに出る画像(guide/ogp.png)を作る。
//   node scripts/guide/make-ogp.cjs   … Playwright(Chromium)が必要
// 文字はアプリに同梱のフォントだけを使う。新しい漢字を入れたら npm run fonts を先に実行する。
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const b64 = (f) => fs.readFileSync(path.join(ROOT, f)).toString('base64');
const fonts = fs.readdirSync(path.join(ROOT, 'app/fonts')).filter((f) => f.endsWith('.woff2'));
const font = (weight) => b64(`app/fonts/${fonts.find((f) => f.includes(weight))}`);

const html = `<!doctype html><html lang="ja"><style>
@font-face { font-family: J; font-weight: 500; src: url(data:font/woff2;base64,${font('500')}); }
@font-face { font-family: J; font-weight: 700; src: url(data:font/woff2;base64,${font('700')}); }
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; padding: 72px 80px; background: #1f5fbf; color: #fff; font: 500 34px/1.5 J; display: flex; flex-direction: column; }
.name { display: flex; align-items: center; gap: 24px; font-weight: 700; font-size: 40px; }
.name img { width: 84px; height: 84px; border-radius: 20px; }
h1 { font-size: 72px; line-height: 1.35; margin: auto 0; }
.tags { display: flex; gap: 20px; font-size: 32px; font-weight: 700; }
.tags span { background: #fff; color: #1f5fbf; border-radius: 999px; padding: 10px 30px; }
</style><body>
<div class="name"><img src="data:image/png;base64,${b64('app/icons/icon-192.png')}">簿記2級問題集</div>
<h1>2027年4月からの<br>新しい範囲に対応</h1>
<div class="tags"><span>参考書つき</span><span>仕訳を入力して採点</span><span>模試つき</span></div>
</body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(ROOT, 'guide/ogp.png') });
  await browser.close();
  console.log('guide/ogp.png を作りました');
})();
