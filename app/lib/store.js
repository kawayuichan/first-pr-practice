// 学習記録の保存(localStorage)。使えない環境(プライベートモードなど)ではメモリだけで動く。

const KEY = 'boki2.progress.v1';
const MAX_ATTEMPTS = 20000;
const MAX_MOCKS = 200;

export function emptyProgress() {
  return { version: 1, attempts: [], review: {}, mocks: [] };
}

/** 読み込んだデータの形を確かめる。おかしければ null */
export function validateProgress(p) {
  if (!p || typeof p !== 'object' || p.version !== 1) return null;
  if (!Array.isArray(p.attempts) || typeof p.review !== 'object' || p.review === null) return null;
  const attempts = p.attempts.filter(
    (a) => a && typeof a.q === 'string' && typeof a.t === 'string' && (a.c === 0 || a.c === 1),
  );
  const review = {};
  for (const [k, r] of Object.entries(p.review)) {
    if (r && typeof r.due === 'string' && typeof r.anchor === 'string' && Number.isInteger(r.stage)) review[k] = r;
  }
  // 模試の記録(あとから追加した項目。ない古いデータもそのまま読める)
  const mocks = Array.isArray(p.mocks)
    ? p.mocks.filter((m) => m && typeof m.d === 'string' && Number.isInteger(m.total) && Array.isArray(m.parts))
    : [];
  return { version: 1, attempts, review, mocks };
}

let memory = null;
let storageOk = true;

export function loadProgress() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = validateProgress(JSON.parse(raw));
      if (p) return p;
    }
  } catch {
    storageOk = false;
  }
  return memory ?? emptyProgress();
}

export function saveProgress(p) {
  if (p.attempts.length > MAX_ATTEMPTS) p.attempts = p.attempts.slice(-MAX_ATTEMPTS);
  if (p.mocks && p.mocks.length > MAX_MOCKS) p.mocks = p.mocks.slice(-MAX_MOCKS);
  memory = p;
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
    storageOk = true;
  } catch {
    storageOk = false;
  }
  return storageOk;
}

export function storageAvailable() {
  return storageOk;
}

/** 論点ごとの成績: { [論点ID]: { answered, correct, rate, solved: Set(一度でも正解した問題) } } */
export function topicStats(progress) {
  const stats = {};
  for (const a of progress.attempts) {
    const s = (stats[a.t] ??= { answered: 0, correct: 0, rate: 0, solved: new Set() });
    s.answered++;
    if (a.c) {
      s.correct++;
      s.solved.add(a.q);
    }
  }
  for (const s of Object.values(stats)) s.rate = s.answered ? s.correct / s.answered : 0;
  return stats;
}

// ---------- 解いている途中の模試(中断して、あとで続きから再開する) ----------

const MOCK_KEY = 'boki2.mock.v1';
let mockMemory = null;

/** 途中の模試の形を確かめる。おかしければ null */
export function validateMockRun(m) {
  if (!m || typeof m !== 'object' || !Array.isArray(m.parts) || !Number.isInteger(m.i)) return null;
  if (typeof m.results !== 'object' || m.results === null || typeof m.started !== 'string') return null;
  const ok = m.parts.every((p) => p && typeof p.label === 'string' && Array.isArray(p.items) && p.items.every((it) => it && typeof it.id === 'string' && Number.isInteger(it.points)));
  return ok ? m : null;
}

export function loadMockRun() {
  try {
    const raw = localStorage.getItem(MOCK_KEY);
    if (raw) return validateMockRun(JSON.parse(raw));
  } catch {
    /* 保存できない環境ではメモリだけ */
  }
  return mockMemory;
}

export function saveMockRun(m) {
  mockMemory = m;
  try {
    if (m) localStorage.setItem(MOCK_KEY, JSON.stringify(m));
    else localStorage.removeItem(MOCK_KEY);
  } catch {
    /* 保存できない環境ではメモリだけ */
  }
}
