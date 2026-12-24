// 「まちがった計算でも、たまたま正解と同じ数字になる問題」を探す。
// 正解の計算手順(calc)を、わざと1か所だけまちがえて計算し直し、答えが変わらない所を報告する。
//   - 手順を1つ飛ばす(引き忘れ、割り忘れなど)
//   - 足し算・引き算の項目を1つ落とす
//   - 問題文にある、同じ単位の別の数字を使う(実際操業度のところに基準操業度、など)
// 入力欄ではマイナスを打てないので、符号だけがちがうものも「同じ」とみなす。
// 2か所以上のまちがいや、方法そのもののちがい(平均法と先入先出法など)は見つけられない。
import { OPS } from '../../app/lib/calc.js';

const near = (a, b) => Math.abs(Math.abs(a) - Math.abs(b)) < 0.01;

/** 文の中の数字と単位 */
export function numbersIn(text) {
  const out = [];
  for (const m of text.matchAll(/(¥)?\s?(\d[\d,]*(?:\.\d+)?)\s*(時間|個|%|kg|kWh|人|株|年|か月|ドル|台|円|g|日)?/g)) {
    const unit = m[1] ? '円' : m[3];
    if (unit) out.push({ value: Number(m[2].replace(/,/g, '')), unit });
  }
  return out;
}

const answersOf = (q) =>
  q.type === 'numeric'
    ? [['答え', q.answer]]
    : (q.table?.rows ?? []).flatMap((row, i) =>
        row.filter((c) => c && typeof c === 'object' && typeof c.answer === 'number').map((c) => [typeof row[0] === 'string' && row[0] ? row[0] : `${i + 1}行目`, c.answer]),
      );

/** 1問を調べる。戻り値: [{ cell, answer, how }] */
export function coincidences(q, material = '') {
  const calc = (q.calc ?? []).filter((s) => !s.label.startsWith('誤答'));
  if (!['numeric', 'table'].includes(q.type) || !calc.length || calc.some((s) => !OPS[s.op])) return [];
  // 引数が前の手順の結果と同じ値なら、その手順の結果を使っているとみなす
  const refs = calc.map((s, i) =>
    s.args.map((a) => {
      for (let j = i - 1; j >= 0; j--) if (a !== 0 && Math.abs(calc[j].value) === Math.abs(a)) return { j, sign: calc[j].value === a ? 1 : -1 };
      return { lit: a };
    }),
  );
  const run = ({ at = -1, f, from, to } = {}) => {
    const v = [];
    calc.forEach((s, i) => {
      const args = refs[i].map((r) => ('j' in r ? r.sign * v[r.j] : from !== undefined && Math.abs(r.lit) === from ? Math.sign(r.lit) * to : r.lit));
      v[i] = i === at ? f(args) : OPS[s.op].run(args);
    });
    return v;
  };
  const base = run();
  const nums = numbersIn(`${material}\n${q.prompt}`);
  const found = new Map();
  for (const [cell, answer] of answersOf(q)) {
    const k = calc.findLastIndex((s) => s.value === answer);
    if (k < 0 || answer === 0) continue;
    const used = new Set([k]);
    const walk = (i) => refs[i].forEach((r) => 'j' in r && !used.has(r.j) && (used.add(r.j), walk(r.j)));
    walk(k);
    const same = (o) => near(run(o)[k], answer);
    const add = (how) => found.set(`${cell}|${how}`, { cell, answer, how });
    for (const i of used) {
      if (same({ at: i, f: () => base[i] * 1.37 + 11 })) continue; // もともと答えに関係しない手順
      const s = calc[i];
      s.args.forEach((a, n) => {
        const skip = { at: i, f: (args) => args[n] };
        if (!near(run(skip)[i], base[i]) && same(skip)) add(`「${s.label}」をせずに ${a} を使う`);
        const drop = { at: i, f: (args) => OPS[s.op].run(args.map((x, m) => (m === n ? 0 : x))) };
        if (['add', 'sub'].includes(s.op) && s.args.length > 2 && !near(run(drop)[i], base[i]) && same(drop)) add(`「${s.label}」で ${a} を忘れる`);
      });
    }
    const lits = new Set([...used].flatMap((i) => refs[i].filter((r) => 'lit' in r).map((r) => Math.abs(r.lit))));
    for (const from of lits) {
      if (same({ from, to: from * 1.37 + 11 })) continue;
      const units = new Set(nums.filter((x) => x.value === from).map((x) => x.unit));
      for (const x of nums) if (x.value !== from && units.has(x.unit) && same({ from, to: x.value })) add(`${from} の代わりに ${x.value}${x.unit} を使う`);
    }
  }
  return [...found.values()];
}
