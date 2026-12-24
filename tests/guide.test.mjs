// 解説ページ(guide/)のテスト: 題名と説明・リンク切れ・はじめて読む人にわからない書き方がないか

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INDEX, PAGES, SITE } from '../scripts/guide/pages.mjs';
import { exists, list, read, topicIds } from './helpers.mjs';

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

for (const f of files) {
  test(`guide/${f}`, () => {
    const html = read(`guide/${f}`);
    const slug = f.replace('.html', '');
    const url = `${SITE}guide/${slug === 'index' ? '' : f}`;
    assert.ok(html.includes(`<link rel="canonical" href="${url}">`), '正式な URL');
    assert.ok(read('sitemap.xml').includes(`<loc>${url}</loc>`), 'sitemap.xml にある');
    assert.equal((html.match(/<h1>/g) ?? []).length, 1, '大見出しは1つ');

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
