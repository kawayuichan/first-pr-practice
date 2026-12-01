// 模試モード: 今ある問題を、本試験(2級)と同じ5問構成・100点に組み合わせる。
// 配点は予備校などで一般に知られている 20/20/20/28(12+16)/12 点(公式の配点は未確認なので暫定。docs/scope.md 8章)。
// 第2問・第3問・第4問(2)・第5問は、本試験の大問のように、毎回1つのテーマ(分野)を選んでそこから出題する。

const range = (prefix, from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${String(from + i).padStart(2, '0')}`);

export const PASS_LINE = 70;

/**
 * 模試の設計図。
 * part: 大問(第4問は(1)(2)に分ける)。themes: テーマの候補(毎回1つを選ぶ)。
 * types: 使う問題の種類(省略はすべて)。count 問 × each 点。
 */
export const BLUEPRINT = [
  {
    id: 'q1',
    label: '第1問',
    note: '商業簿記の仕訳',
    themes: [{ name: '商業簿記の仕訳', topics: range('C', 1, 20) }],
    types: ['journal'],
    count: 5,
    each: 4,
  },
  {
    id: 'q2',
    label: '第2問',
    note: '個別論点',
    themes: [
      { name: '連結会計', topics: ['C26', 'C27', 'C28'], group: 'consolidation' },
      { name: '有価証券', topics: ['C08', 'C09'] },
      { name: '固定資産・リース', topics: ['C10', 'C11', 'C12', 'C13'] },
      { name: '株主資本', topics: ['C19', 'C23'] },
      { name: '収益認識・外貨・税効果', topics: ['C14', 'C15', 'C16', 'C18'] },
    ],
    count: 5,
    each: 4,
  },
  {
    id: 'q3',
    label: '第3問',
    note: '総合問題',
    themes: [
      { name: '決算整理と財務諸表', topics: ['C21', 'C22'] },
      { name: '製造業の決算', topics: ['C24'] },
      { name: '本支店会計', topics: ['C25'] },
      { name: '連結精算表', topics: ['C29'], group: 'consolidation' },
    ],
    count: 5,
    each: 4,
  },
  {
    id: 'q4a',
    label: '第4問(1)',
    note: '工業簿記の仕訳',
    themes: [{ name: '工業簿記の仕訳', topics: range('K', 1, 13) }],
    types: ['journal'],
    count: 3,
    each: 4,
  },
  {
    id: 'q4b',
    label: '第4問(2)',
    note: '原価計算',
    themes: [
      { name: '費目別計算', topics: ['K02', 'K03', 'K04', 'K05'] },
      { name: '部門別計算', topics: ['K06'] },
      { name: '個別原価計算', topics: ['K07'] },
      { name: '総合原価計算', topics: ['K08', 'K09'] },
    ],
    types: ['numeric', 'table', 'choice', 'multi'],
    count: 4,
    each: 4,
  },
  {
    id: 'q5',
    label: '第5問',
    note: '標準原価計算・直接原価計算',
    themes: [
      { name: '標準原価計算', topics: ['K10'] },
      { name: '直接原価計算・CVP分析', topics: ['K11', 'K12'] },
    ],
    types: ['numeric', 'table', 'choice', 'multi'],
    count: 3,
    each: 4,
  },
];

/** 模試で使う論点の一覧(問題を読み込むため) */
export function mockTopics(blueprint = BLUEPRINT) {
  return [...new Set(blueprint.flatMap((p) => p.themes.flatMap((t) => t.topics)))];
}

/** 再現できる乱数(テスト用に種を渡せる) */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** そのテーマで使える問題(すでに使った問題は除く) */
function pool(theme, part, byTopic, used) {
  return theme.topics
    .flatMap((t) => byTopic[t] ?? [])
    .filter((q) => !used.has(q.id) && (!part.types || part.types.includes(q.type)));
}

/**
 * 模試を1回分つくる。byTopic: { 論点ID: 問題の配列 }
 * なるべく違う論点から選ぶ(同じ論点ばかりにならないように、論点ごとに順番に1問ずつ取る)。
 * 第2問と第3問で、どちらも連結になることはない。
 */
export function buildMock(byTopic, rng = Math.random, blueprint = BLUEPRINT) {
  const used = new Set();
  const groups = new Set();
  const parts = [];
  for (const part of blueprint) {
    const themes = shuffle(part.themes, rng).filter(
      (t) => !(t.group && groups.has(t.group)) && pool(t, part, byTopic, used).length >= part.count,
    );
    if (!themes.length) throw new Error(`${part.label}: 問題が足りません`);
    const theme = themes[0];
    if (theme.group) groups.add(theme.group);
    // 論点ごとに並べ替えた列から、順番に1問ずつ取る
    const lists = shuffle(theme.topics, rng)
      .map((t) => shuffle(pool({ topics: [t] }, part, byTopic, used), rng))
      .filter((l) => l.length);
    const picked = [];
    while (picked.length < part.count) {
      for (const l of lists) {
        if (picked.length >= part.count) break;
        const q = l.shift();
        if (q) picked.push(q);
      }
    }
    for (const q of picked) used.add(q.id);
    parts.push({
      id: part.id,
      label: part.label,
      theme: theme.name,
      items: picked.map((q) => ({ id: q.id, topic: q.topic, points: part.each })),
    });
  }
  return { parts };
}

/** 満点(設計図から) */
export function fullScore(blueprint = BLUEPRINT) {
  return blueprint.reduce((s, p) => s + p.count * p.each, 0);
}

/** 採点。results: { 問題ID: true/false }(答えていない問題は0点) */
export function scoreMock(mock, results) {
  const parts = mock.parts.map((p) => {
    const max = p.items.reduce((s, it) => s + it.points, 0);
    const score = p.items.reduce((s, it) => s + (results[it.id] ? it.points : 0), 0);
    return { id: p.id, label: p.label, theme: p.theme, score, max };
  });
  const total = parts.reduce((s, p) => s + p.score, 0);
  const max = parts.reduce((s, p) => s + p.max, 0);
  return { parts, total, max, pass: total >= PASS_LINE };
}

/**
 * 苦手な論点: 解答数が minAnswered 以上の論点を、正答率の低い順に並べる。
 * belowRate を渡すと、正答率がそれより低い論点だけにする(例: 1 なら全問正解の論点を除く)。
 * stats は store.js の topicStats の結果。topics は [{ id, name }]
 */
export function weakTopics(stats, topics, { minAnswered = 3, limit = 5, belowRate = Infinity } = {}) {
  return topics
    .filter((t) => (stats[t.id]?.answered ?? 0) >= minAnswered && stats[t.id].rate < belowRate)
    .map((t) => ({ id: t.id, name: t.name, answered: stats[t.id].answered, rate: stats[t.id].rate }))
    .sort((a, b) => a.rate - b.rate || b.answered - a.answered || a.id.localeCompare(b.id))
    .slice(0, limit);
}
