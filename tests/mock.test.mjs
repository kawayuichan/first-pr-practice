// 模試モードと弱点分析の自動テスト
// - 設計図: 合計100点、使う論点がすべてある、どのテーマでも問題が足りる
// - 模試を何回つくっても: 問題の重複なし、大問ごとの問題数・論点・種類が設計図どおり、第2問と第3問の両方が連結にならない
// - 採点・苦手な論点の並び・記録の読み込み

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLUEPRINT, buildMock, fullScore, makeRng, mockTopics, PASS_LINE, scoreMock, weakTopics } from '../app/lib/mock.js';
import { validateMockRun, validateProgress } from '../app/lib/store.js';
import { readJSON, topicIds } from './helpers.mjs';

const byTopic = {};
for (const t of mockTopics()) byTopic[t] = readJSON(`data/questions/${t}.json`).questions;

test('設計図: 合計100点、合格ライン70点、第4問は(1)(2)で28点', () => {
  assert.equal(fullScore(), 100);
  assert.equal(PASS_LINE, 70);
  const pts = Object.fromEntries(BLUEPRINT.map((p) => [p.id, p.count * p.each]));
  assert.deepEqual(pts, { q1: 20, q2: 20, q3: 20, q4a: 12, q4b: 16, q5: 12 });
});

test('設計図の論点はすべて論点リストにあり、問題がある', () => {
  for (const t of mockTopics()) {
    assert.ok(topicIds.has(t), `${t} は論点リストにない`);
    assert.ok(byTopic[t].length > 0, `${t} の問題がない`);
  }
});

test('どのテーマでも、その大問に必要な数の問題がある', () => {
  for (const p of BLUEPRINT) {
    for (const th of p.themes) {
      const n = th.topics.flatMap((t) => byTopic[t]).filter((q) => !p.types || p.types.includes(q.type)).length;
      assert.ok(n >= p.count, `${p.label} ${th.name}: ${n}問しかない(${p.count}問必要)`);
    }
  }
});

test('模試を200回つくっても、設計図どおりで重複がない', () => {
  const qs = new Map(Object.values(byTopic).flat().map((q) => [q.id, q]));
  for (let seed = 1; seed <= 200; seed++) {
    const mock = buildMock(byTopic, makeRng(seed));
    const ids = mock.parts.flatMap((p) => p.items.map((it) => it.id));
    assert.equal(new Set(ids).size, ids.length, `seed ${seed}: 同じ問題が2回出ている`);
    assert.equal(mock.parts.length, BLUEPRINT.length);
    const themes = {};
    mock.parts.forEach((part, k) => {
      const bp = BLUEPRINT[k];
      assert.equal(part.id, bp.id);
      assert.equal(part.items.length, bp.count);
      const theme = bp.themes.find((t) => t.name === part.theme);
      assert.ok(theme, `seed ${seed}: ${part.label} のテーマ ${part.theme} が設計図にない`);
      themes[part.id] = theme;
      for (const it of part.items) {
        const q = qs.get(it.id);
        assert.ok(q, `seed ${seed}: ${it.id} がない`);
        assert.ok(theme.topics.includes(q.topic), `seed ${seed}: ${it.id} はテーマ ${part.theme} の論点ではない`);
        assert.equal(it.topic, q.topic);
        assert.equal(it.points, bp.each);
        if (bp.types) assert.ok(bp.types.includes(q.type), `seed ${seed}: ${it.id} の種類 ${q.type}`);
      }
    });
    assert.ok(!(themes.q2.group === 'consolidation' && themes.q3.group === 'consolidation'), `seed ${seed}: 第2問と第3問がどちらも連結`);
  }
});

test('同じ種なら同じ模試、違う種なら違う模試', () => {
  const a = buildMock(byTopic, makeRng(7));
  const b = buildMock(byTopic, makeRng(7));
  const c = buildMock(byTopic, makeRng(8));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('採点: 正解した問題の点数の合計、答えていない問題は0点', () => {
  const mock = buildMock(byTopic, makeRng(3));
  const ids = mock.parts.flatMap((p) => p.items.map((it) => it.id));
  assert.equal(scoreMock(mock, {}).total, 0);
  const all = Object.fromEntries(ids.map((id) => [id, true]));
  const full = scoreMock(mock, all);
  assert.equal(full.total, 100);
  assert.equal(full.pass, true);
  // 第1問を全部まちがえ、第2問を1問まちがえると 100 − 20 − 4 = 76点
  const r = { ...all };
  for (const it of mock.parts[0].items) r[it.id] = false;
  r[mock.parts[1].items[0].id] = false;
  const s = scoreMock(mock, r);
  assert.equal(s.total, 76);
  assert.equal(s.parts[0].score, 0);
  assert.equal(s.parts[1].score, 16);
  assert.equal(s.pass, true);
  // 合格ラインの境目: 69点は不合格、70点は合格(4点の問題だけなので、点数だけで判定を確かめる)
  assert.equal(scoreMock({ parts: [{ id: 'x', label: 'x', theme: 'x', items: [{ id: 'a', points: 69 }] }] }, { a: true }).pass, false);
  assert.equal(scoreMock({ parts: [{ id: 'x', label: 'x', theme: 'x', items: [{ id: 'a', points: 70 }] }] }, { a: true }).pass, true);
});

test('苦手な論点: 解答数がしきい値以上の論点を、正答率の低い順に並べる', () => {
  const topics = [
    { id: 'A01', name: 'あ' },
    { id: 'A02', name: 'い' },
    { id: 'A03', name: 'う' },
    { id: 'A04', name: 'え' },
  ];
  const stats = {
    A01: { answered: 10, rate: 0.9 },
    A02: { answered: 4, rate: 0.25 },
    A03: { answered: 2, rate: 0 }, // 少ないので除く
    A04: { answered: 8, rate: 0.25 }, // 同じ正答率なら解答数の多い方が先
  };
  assert.deepEqual(
    weakTopics(stats, topics, { minAnswered: 3, limit: 5 }).map((w) => w.id),
    ['A04', 'A02', 'A01'],
  );
  assert.deepEqual(weakTopics(stats, topics, { minAnswered: 3, limit: 1 }).map((w) => w.id), ['A04']);
  assert.deepEqual(weakTopics({}, topics), []);
  // belowRate: 正答率がそれ未満の論点だけ(全問正解の論点を除くなど)
  assert.deepEqual(weakTopics(stats, topics, { belowRate: 0.9 }).map((w) => w.id), ['A04', 'A02']);
});

test('記録: 模試の記録がない古いデータも読め、形のおかしい模試の記録は捨てる', () => {
  const old = validateProgress({ version: 1, attempts: [], review: {} });
  assert.deepEqual(old.mocks, []);
  const p = validateProgress({
    version: 1,
    attempts: [],
    review: {},
    mocks: [{ d: '2026-12-01T00:00:00Z', total: 72, parts: [] }, { d: 1, total: 'x' }, null],
  });
  assert.equal(p.mocks.length, 1);
  assert.equal(p.mocks[0].total, 72);
});

test('途中の模試: 形を確かめる', () => {
  const mock = buildMock(byTopic, makeRng(5));
  const run = { ...mock, i: 3, results: {}, started: '2026-12-01T00:00:00Z', ms: 0 };
  assert.ok(validateMockRun(JSON.parse(JSON.stringify(run))));
  assert.equal(validateMockRun({ ...run, i: 'x' }), null);
  assert.equal(validateMockRun({ ...run, parts: [{ label: 'x', items: [{ id: 1, points: 4 }] }] }), null);
  assert.equal(validateMockRun(null), null);
});
