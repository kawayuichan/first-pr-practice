// 解説ページ(guide/)のテスト: 題名と説明・リンク切れ・はじめて読む人にわからない書き方がないか

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildGuide } from '../scripts/lib/guide.mjs';
import { INDEX, NAME, PAGES, SITE } from '../scripts/guide/pages.mjs';
import { exists, list, read, readJSON, topicIds } from './helpers.mjs';

const files = list('guide', '.html');
const textOf = (html) => html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ');

test('解説ページは、まとめ1枚と論点ごとの9枚', () => {
  assert.deepEqual(files, ['index', ...PAGES.map((p) => p.slug)].map((s) => `${s}.html`).sort());
  for (const p of PAGES) assert.ok(topicIds.has(p.topic), p.topic);
});

test('題名と説明はページごとにちがい、検索結果に収まる長さ', () => {
  const all = [INDEX, ...PAGES];
  assert.equal(new Set(all.map((p) => p.title)).size, all.length);
  assert.equal(new Set(all.map((p) => p.description)).size, all.length);
  for (const p of all) {
    assert.ok(p.title.length <= 45, `${p.slug}: 題名が長い(${p.title.length}字)`);
    assert.ok(p.description.length >= 50 && p.description.length <= 120, `${p.slug}: 説明の長さ ${p.description.length}字`);
  }
});

const updated = readJSON('scripts/guide/updated.json');

test('更新日は、中身が変わったページだけ新しくなる', () => {
  const root = new URL('..', import.meta.url).pathname;
  const dates = (today) => JSON.parse(new Map(buildGuide(root, readJSON('data/topics.json').topics, today)).get('scripts/guide/updated.json'));
  assert.deepEqual(dates('2099-01-01'), updated);
  for (const { date } of Object.values(updated)) assert.match(date, /^\d{4}-\d\d-\d\d$/);
});

test('トップのページ: 名前・正式な URL・共有用の部品がある', () => {
  const html = read('index.html');
  assert.equal(readJSON('manifest.webmanifest').name, NAME);
  assert.ok(html.includes(`<title>${NAME}|`));
  assert.ok(html.includes(`<link rel="canonical" href="${SITE}">`));
  assert.ok(html.includes(`<meta property="og:image" content="${SITE}guide/ogp.png">`));
  assert.ok(exists('guide/ogp.png'));
  // Search Console の確認用のタグ。消えると、検索の数字を見られなくなる
  assert.match(html.split('</head>')[0], /<meta name="google-site-verification" content="[\w-]{43}">/);
  const [title, og, desc, ogDesc] = [/<title>([^<]+)/, /og:title" content="([^"]+)/, /name="description" content="([^"]+)/, /og:description" content="([^"]+)/].map((re) => re.exec(html)[1]);
  assert.equal(og, title);
  assert.equal(ogDesc, desc);
  const { topics } = readJSON('data/manifest.json');
  assert.ok(desc.includes(`${topics.reduce((n, t) => n + t.count, 0)}問`), '問題の数');
});

for (const f of files) {
  test(`guide/${f}`, () => {
    const html = read(`guide/${f}`);
    const slug = f.replace('.html', '');
    const url = `${SITE}guide/${slug === 'index' ? '' : f}`;
    assert.ok(html.includes(`<link rel="canonical" href="${url}">`), '正式な URL');
    assert.ok(read('sitemap.xml').includes(`<loc>${url}</loc>`), 'sitemap.xml にある');
    assert.equal((html.match(/<h1>/g) ?? []).length, 1, '大見出しは1つ');

    // 検索と共有のための部品
    const page = [INDEX, ...PAGES].find((p) => p.slug === slug);
    const date = updated[slug].date;
    assert.ok(read('sitemap.xml').includes(`<loc>${url}</loc><lastmod>${date}</lastmod>`), 'サイトマップの更新日');
    assert.ok(html.includes(`<meta property="og:image" content="${SITE}guide/ogp.png">`), '共有したときの画像');
    const [crumbs, article] = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
    assert.equal(crumbs.itemListElement.at(-1).item, url);
    assert.deepEqual(crumbs.itemListElement.map((i) => i.position), crumbs.itemListElement.map((_, i) => i + 1));
    assert.ok(crumbs.itemListElement.every((i) => i.name));
    assert.deepEqual([article.headline, article.dateModified, article.author.name], [page.title, date, NAME]);

    const text = textOf(html);
    assert.doesNotMatch(text, /\b[BCK]\d\d\b/, '論点IDだけでは意味がわからない');
    assert.doesNotMatch(text, /M&(amp;)?A|買収/, '会社の買収の話は出さない');
    assert.doesNotMatch(text, /\{\{|\*\*|undefined|NaN/, '変換もれ');
    assert.doesNotMatch(text, /公認|合格保証|必ず合格|No\.1|日本一/, '言いすぎの宣伝');
    assert.match(text, /日本商工会議所とは関係ありません/);

    const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      if (/^https:\/\/www\.kentei\.ne\.jp\//.test(href) || href === '../' || href === './') continue;
      const app = /^\.\.\/#\/topic\/([BCK]\d\d)(?:\?a=([\w-]+))?$/.exec(href);
      if (app) {
        assert.ok(topicIds.has(app[1]), href);
        if (app[2]) assert.ok(read(`textbook/${app[1]}.md`).includes(`{#${app[2]}}`), href);
        continue;
      }
      const [page, anchor] = href.split('#');
      if (page) assert.ok(exists(`guide/${page}`), `リンク切れ: ${href}`);
      if (anchor) assert.ok(page ? read(`guide/${page}`).includes(` id="${anchor}"`) : ids.has(anchor), `リンク切れ: ${href}`);
    }
  });
}
