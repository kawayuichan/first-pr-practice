// まちがった計算でも、たまたま正解と同じ数字になる問題がないか(K05-004 で起きた)。
// 見つかったら、数字を変える。ふつうはしない計算なら、下の一覧に理由を書いて残す。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coincidences } from '../scripts/lib/coincidence.mjs';
import { questionFiles } from './helpers.mjs';

// 人が見て「受験生はこの計算をしない」と確かめたもの
const REVIEWED = {
  'B09-011': '償却しない・1年で償却すると、期末の帳簿価額がマイナスになる',
};

const q = (over) => ({ id: 'X', type: 'numeric', prompt: '', calc: [], ...over });

test('同じ数字になるまちがいを見つけられる(基準操業度を使っても、差が同じ1万円)', () => {
  const bad = q({
    prompt: '変動費率は1時間 ¥200、固定費は ¥300,000、基準操業度は 1,500時間、実際操業度は 1,400時間、実際発生額は ¥590,000。',
    answer: 10000,
    calc: [
      { label: '変動費の予算', op: 'mul', args: [200, 1400], value: 280000 },
      { label: '予算許容額', op: 'add', args: [280000, 300000], value: 580000 },
      { label: '予算差異', op: 'sub', args: [590000, 580000], value: 10000 },
    ],
  });
  assert.deepEqual(coincidences(bad).map((x) => x.how), ['1400 の代わりに 1500時間 を使う']);
  const good = q({ ...bad, answer: 12000, calc: [bad.calc[0], bad.calc[1], { label: '予算差異', op: 'sub', args: [592000, 580000], value: 12000 }] });
  assert.deepEqual(coincidences(good), []);
});

test('同じ数字になるまちがいを見つけられる(引き忘れ)', () => {
  const bad = q({
    prompt: '資産 ¥6,800,000、買掛金 ¥1,600,000、交付した株式 ¥6,000,000。',
    answer: 800000,
    calc: [
      { label: '純資産', op: 'sub', args: [6800000, 1600000], value: 5200000 },
      { label: 'のれん', op: 'sub', args: [6000000, 5200000], value: 800000 },
    ],
  });
  assert.deepEqual(coincidences(bad).map((x) => x.how), ['「純資産」をせずに 6800000 を使う']);
});

test('全問題: まちがった計算で正解と同じ数字にならない', () => {
  const bad = [];
  const hit = new Set();
  for (const { data: d } of questionFiles()) {
    const material = new Map((d.sets ?? []).flatMap((s) => s.items.map((id) => [id, s.material])));
    for (const question of d.questions) {
      const list = coincidences(question, material.get(question.id));
      if (!list.length) continue;
      hit.add(question.id);
      if (!REVIEWED[question.id]) bad.push(...list.map((x) => `${question.id} ${x.cell}(${x.answer}): ${x.how}`));
    }
  }
  assert.deepEqual(bad, [], '数字を変えるか、ふつうはしない計算なら REVIEWED に理由を書く');
  assert.deepEqual(Object.keys(REVIEWED).filter((id) => !hit.has(id)), [], 'もう当てはまらない問題は REVIEWED から消す');
});
