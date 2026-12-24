// 解説ページ(guide/*.html)と sitemap.xml を作る。
// アプリは JavaScript で画面を作るため、検索から来た人がすぐ読めるように、文章だけのページを別に用意する。

import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml as esc, renderInline, renderMarkdown } from '../../app/lib/markdown.js';
import { INDEX, PAGES, SITE, UPDATED } from '../guide/pages.mjs';
import { renderTemplate } from './template.mjs';

const bySlugTopic = new Map(PAGES.map((p) => [p.topic, p]));
const urlOf = (slug) => `${SITE}guide/${slug === 'index' ? '' : `${slug}.html`}`;
const fileOf = (slug) => (slug === 'index' ? './' : `${slug}.html`);

/** 参考書の中のリンクを、解説ページ(なければアプリの参考書)に向ける */
function linkTo(href) {
  const m = /^([BCK]\d\d)\.md(?:#([\w-]+))?$/.exec(href);
  if (!m) return href;
  const page = bySlugTopic.get(m[1]);
  if (page) return `${page.slug}.html${m[2] ? `#${m[2]}` : ''}`;
  return `../#/topic/${m[1]}${m[2] ? `?a=${m[2]}` : ''}`;
}

/** 参考書の文章を、はじめて来た人向けに整える */
export function guideMarkdown(src, names) {
  let s = src.replace(/^# .*\n+/, '');
  // 確認問題の前書きはアプリの中での案内なので、短い文に置きかえる
  s = s.replace(/^アプリの「問題を解く」で.*$/m, '答えは、問題をタップすると出ます。');
  // 会社の買収の話は、受験する人には関係がないので出さない
  s = s.replace(/M&A[^\n]*$/gm, '');
  // 論点ID(B10 など)だけでは何のことかわからないので、論点の名前のリンクにする
  s = s.replace(/\[[^\]]*\]\([^)]*\)|`[^`]*`|\b([BCK]\d\d)\b/g, (m, id) => (id ? `[${names.get(id) ?? id}](${id}.md)` : m));
  return renderTemplate(s);
}

function shell({ slug, title, description, body }) {
  const url = urlOf(slug);
  return `<!doctype html>
<!-- 自動生成ファイルです。直接編集せず scripts/guide/ を編集して npm run build を実行してください -->
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:locale" content="ja_JP">
  <meta name="theme-color" content="#1f5fbf" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#0f1724" media="(prefers-color-scheme: dark)">
  <link rel="icon" href="../app/icons/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="../app/icons/apple-touch-icon.png">
  <link rel="stylesheet" href="../app/style.css">
</head>
<body>
  <header class="bar"><p class="guide-site"><a href="../">簿記2級 参考書と問題集</a></p><a class="bar-link" href="./">変更点の一覧</a></header>
  <main class="wrap guide">
${body}
    <footer class="muted small">
      <p>出題範囲は、日本商工会議所の <a href="https://www.kentei.ne.jp/bookkeeping/exam-list" target="_blank" rel="noopener">2027年度適用の出題区分表</a> にもとづいています。例題と文章はすべてオリジナルです。このサイトは日本商工会議所とは関係ありません。</p>
      <p>更新日: ${UPDATED.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日')}</p>
    </footer>
  </main>
</body>
</html>
`;
}

const pageList = (current) => `
    <section class="card">
      <h2>2027年4月から変わる論点</h2>
      <div class="tlist">${[{ slug: 'index', name: '変更点の一覧' }, ...PAGES]
        .filter((p) => p.slug !== current)
        .map((p) => `<a class="trow" href="${fileOf(p.slug)}"><span class="tname">${esc(p.name)}</span><span class="chev">›</span></a>`)
        .join('')}</div>
    </section>`;

/** 生成するファイル: [パス, 中身] の一覧 */
export function buildGuide(root, topics) {
  const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
  const names = new Map(topics.map((t) => [t.id, t.name]));
  const opts = { rewriteLink: linkTo };
  const out = [];

  out.push([
    'guide/index.html',
    shell({
      ...INDEX,
      body: `    <h1>${esc(INDEX.title)}</h1>
    <article class="textbook guide-index">${renderMarkdown(renderTemplate(read('scripts/guide/index.md')), opts).html}</article>
    <section class="card">
      <h2>新しい範囲の問題を解く</h2>
      <p>参考書と問題集、模試を、無料・登録なしで使えます。</p>
      <a class="btn primary" href="../">問題集を開く</a>
    </section>${pageList('index')}`,
    }),
  ]);

  for (const p of PAGES) {
    const src = guideMarkdown(read('textbook/src', `${p.topic}.md`), names);
    out.push([
      `guide/${p.slug}.html`,
      shell({
        ...p,
        body: `    <h1>${esc(p.title)}</h1>
    <section class="card guide-changed">
      <h2>2027年4月から変わったところ</h2>
      <ul>${p.changed.map((c) => `<li>${renderInline(c)}</li>`).join('')}</ul>
    </section>
    <article class="textbook">${renderMarkdown(src, opts).html}</article>
    <section class="card">
      <h2>この論点の問題を解く</h2>
      <p>仕訳を入力すると、その場で採点と解説が出ます。無料・登録なしで使えます。</p>
      <a class="btn primary" href="../#/topic/${p.topic}">${esc(p.name)}の問題を解く</a>
    </section>${pageList(p.slug)}`,
      }),
    ]);
  }

  const urls = [SITE, urlOf('index'), ...PAGES.map((p) => urlOf(p.slug))];
  out.push([
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map((u) => `  <url><loc>${u}</loc><lastmod>${UPDATED}</lastmod></url>`)
      .join('\n')}\n</urlset>\n`,
  ]);
  return out;
}
