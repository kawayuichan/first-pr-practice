// 解説ページ(guide/*.html)と sitemap.xml を作る。
// アプリは JavaScript で画面を作るため、検索から来た人がすぐ読めるように、文章だけのページを別に用意する。

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml as esc, renderInline, renderMarkdown } from '../../app/lib/markdown.js';
import { INDEX, NAME, PAGES, SITE } from '../guide/pages.mjs';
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

/** 検索の結果に、ページの場所(パンくず)と記事の情報を伝える */
function structured({ slug, title, description, name }, updated) {
  const org = { '@type': 'Organization', name: NAME, url: SITE };
  const crumbs = [[NAME, SITE], ['2027年4月からの変更点', urlOf('index')], ...(slug === 'index' ? [] : [[name, urlOf(slug)]])];
  const data = [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map(([n, item], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: title,
      description,
      image: `${SITE}guide/ogp.png`,
      inLanguage: 'ja',
      dateModified: updated,
      author: org,
      publisher: org,
      mainEntityOfPage: urlOf(slug),
    },
  ];
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function shell(page, updated) {
  const { slug, title, description, name, body } = page;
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
  <meta property="og:site_name" content="${NAME}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${SITE}guide/ogp.png">
  <meta property="og:locale" content="ja_JP">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="theme-color" content="#1f5fbf" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#0f1724" media="(prefers-color-scheme: dark)">
  <link rel="icon" href="../app/icons/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="../app/icons/apple-touch-icon.png">
  <link rel="stylesheet" href="../app/style.css">
  <script type="application/ld+json">${structured(page, updated)}</script>
</head>
<body>
  <header class="bar"><p class="guide-site"><a href="../">${NAME}</a></p><a class="bar-link" href="./">変更点の一覧</a></header>
  <main class="wrap guide">
    <nav class="crumbs small" aria-label="今の場所"><a href="../">${NAME}</a> › ${slug === 'index' ? '変更点の一覧' : `<a href="./">変更点の一覧</a> › ${esc(name)}`}</nav>
${body}
    <footer class="muted small">
      <p>出題範囲は、日本商工会議所の <a href="https://www.kentei.ne.jp/bookkeeping/exam-list" target="_blank" rel="noopener">2027年度適用の出題区分表</a> にもとづいています。例題と文章はすべてオリジナルで、例題の金額はプログラムで計算し、貸借が合うかを自動で確かめています。このサイトは日本商工会議所とは関係ありません。</p>
      <p>更新日: ${updated.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日')}</p>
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

/** 生成するファイル: [パス, 中身] の一覧。today は中身が変わったページにつける更新日 */
export function buildGuide(root, topics, today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)) {
  const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
  const names = new Map(topics.map((t) => [t.id, t.name]));
  const opts = { rewriteLink: linkTo };
  const out = [];
  // 更新日は、題名・説明・文章が変わったページだけ新しくする(検索に正しい更新日を伝えるため)。記録は scripts/guide/updated.json
  const RECORD = 'scripts/guide/updated.json';
  const old = fs.existsSync(path.join(root, RECORD)) ? JSON.parse(read(RECORD)) : {};
  const record = {};
  const add = (page, article, rest) => {
    const hash = createHash('sha256').update([page.title, page.description, article].join('\0')).digest('hex').slice(0, 16);
    const date = old[page.slug]?.hash === hash ? old[page.slug].date : today;
    record[page.slug] = { date, hash };
    out.push([`guide/${page.slug}.html`, shell({ ...page, body: `${article}\n${rest}` }, date)]);
  };

  add(
    INDEX,
    `    <h1>${esc(INDEX.title)}</h1>
    <article class="textbook guide-index">${renderMarkdown(renderTemplate(read('scripts/guide/index.md')), opts).html}</article>`,
    `    <section class="card">
      <h2>新しい範囲の問題を解く</h2>
      <p>参考書と問題集、模試を、無料・登録なしで使えます。</p>
      <a class="btn primary" href="../">問題集を開く</a>
    </section>${pageList('index')}`,
  );

  for (const p of PAGES) {
    const src = guideMarkdown(read('textbook/src', `${p.topic}.md`), names);
    add(
      p,
      `    <h1>${esc(p.title)}</h1>
    <section class="card guide-changed">
      <h2>2027年4月から変わったところ</h2>
      <ul>${p.changed.map((c) => `<li>${renderInline(c)}</li>`).join('')}</ul>
    </section>
    <article class="textbook">${renderMarkdown(src, opts).html}</article>`,
      `    <section class="card">
      <h2>この論点の問題を解く</h2>
      <p>仕訳を入力すると、その場で採点と解説が出ます。無料・登録なしで使えます。</p>
      <a class="btn primary" href="../#/topic/${p.topic}">${esc(p.name)}の問題を解く</a>
    </section>${pageList(p.slug)}`,
    );
  }

  out.push([RECORD, `${JSON.stringify(record, null, 2)}\n`]);
  // トップはアプリの画面なので、更新日は書かない
  const urls = [[SITE], [urlOf('index'), record.index.date], ...PAGES.map((p) => [urlOf(p.slug), record[p.slug].date])];
  out.push([
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map(([u, d]) => `  <url><loc>${u}</loc>${d ? `<lastmod>${d}</lastmod>` : ''}</url>`)
      .join('\n')}\n</urlset>\n`,
  ]);
  return out;
}
