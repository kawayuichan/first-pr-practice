// 簿記2級 参考書+問題集 アプリ本体。
// 画面: ホーム(#/)、参考書(#/topic/ID)、問題(#/quiz/ID)、復習(#/review)、模試(#/mock・#/mock/run)、弱点分析(#/weak)、記録(#/settings)

import { OPS } from './lib/calc.js';
import { fmt, parseAmount, withUnit } from './lib/format.js';
import { buildAccountIndex, gradeQuestion, SLIP_KINDS } from './lib/grading.js';
import { escapeHtml as esc, renderInline, renderMarkdown } from './lib/markdown.js';
import { BLUEPRINT, buildMock, fullScore, mockTopics, PASS_LINE, scoreMock, weakTopics } from './lib/mock.js';
import { applyAnswer, dueQids, INTERVALS, nextDue, todayStr } from './lib/srs.js';
import {
  emptyProgress,
  loadMockRun,
  loadProgress,
  saveMockRun,
  saveProgress,
  storageAvailable,
  topicStats,
  validateProgress,
} from './lib/store.js';

const $app = document.getElementById('app');
const MAX_ROWS = 6;
/** これより長い科目名は、スマホの選択欄で途中が切れるので、行を上下2段にする */
const LONG_ACCOUNT = 7;
const MAX_SLIPS = 4;

const S = {
  manifest: null,
  index: null,
  topics: new Map(), // 論点ID → manifest の論点
  questions: new Map(), // 問題ID → 問題
  loaded: new Map(), // 論点ID → 問題の配列
  textbooks: new Map(), // 論点ID → { html }
  progress: loadProgress(),
  session: null,
};

// ---------- 読み込み ----------

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} を読み込めませんでした(${r.status})`);
  return r.json();
}

async function getText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} を読み込めませんでした(${r.status})`);
  return r.text();
}

async function loadQuestions(topicId) {
  if (S.loaded.has(topicId)) return S.loaded.get(topicId);
  const t = S.topics.get(topicId);
  if (!t?.questions) return [];
  const data = await getJSON(t.questions);
  for (const q of data.questions) S.questions.set(q.id, q);
  S.loaded.set(topicId, data.questions);
  return data.questions;
}

function linkRewriter(topicId) {
  return (href) => {
    let m = /^#([\w-]+)$/.exec(href);
    if (m) return `#/topic/${topicId}?a=${m[1]}`;
    m = /^(?:\.\/)?([BCK]\d\d)\.md(?:#([\w-]+))?$/.exec(href);
    if (m) return `#/topic/${m[1]}${m[2] ? `?a=${m[2]}` : ''}`;
    return href;
  };
}

async function loadTextbook(topicId) {
  if (S.textbooks.has(topicId)) return S.textbooks.get(topicId);
  const t = S.topics.get(topicId);
  if (!t?.textbook) return null;
  const md = await getText(t.textbook);
  const tb = renderMarkdown(md, { idPrefix: 'tb-', rewriteLink: linkRewriter(topicId) });
  S.textbooks.set(topicId, tb);
  return tb;
}

/** 参考書の中の、ある見出しから次の同じ階層の見出しまでを取り出す */
function textbookSection(tb, anchor) {
  const box = document.createElement('div');
  box.innerHTML = tb.html;
  const h = box.querySelector(`#tb-${CSS.escape(anchor)}`);
  if (!h) return null;
  const level = Number(h.tagName.slice(1));
  const out = document.createElement('div');
  const title = h.textContent;
  let el = h.nextElementSibling;
  while (el && !(/^H[1-6]$/.test(el.tagName) && Number(el.tagName.slice(1)) <= level)) {
    out.appendChild(el.cloneNode(true));
    el = el.nextElementSibling;
  }
  out.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
  return { title, html: out.innerHTML };
}

// ---------- 共通の部品 ----------

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
function md(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${m}/${d}(${WEEK[new Date(y, m - 1, d).getDay()]})`;
}

const pct = (r) => `${Math.round(r * 100)}%`;

function page({ title, back, body }) {
  $app.innerHTML = `
    <header class="bar">
      ${back ? `<a class="back" href="${back}" aria-label="戻る">‹</a>` : '<span class="back-sp"></span>'}
      <h1>${esc(title)}</h1>
      <a class="bar-link" href="#/settings">記録</a>
    </header>
    <main class="wrap">${body}</main>`;
}

function renderError(e) {
  const fileHint =
    location.protocol === 'file:'
      ? '<p>ファイルを直接開くと読み込めません。リポジトリのフォルダで <code>python3 -m http.server</code> を実行し、ブラウザで <code>http://localhost:8000/</code> を開いてください。</p>'
      : '';
  page({
    title: 'エラー',
    back: '#/',
    body: `<section class="card"><p>${esc(e.message ?? String(e))}</p>${fileHint}</section>`,
  });
}

function stepHtml(s) {
  const sym = ` ${OPS[s.op].symbol} `;
  return `<li><span class="calc-label">${esc(s.label)}</span><span class="calc-expr">${s.args.map(fmt).join(sym)} = <strong>${fmt(s.value)}</strong></span></li>`;
}

function entryTable(entry, marks) {
  const n = Math.max(entry.debit.length, entry.credit.length, 1);
  const cell = (side, k) => {
    const l = entry[side][k];
    if (!l) return '<td></td><td></td>';
    const mk = marks ? (marks[side][k]?.ok ? '<span class="mk ok">✓</span>' : '<span class="mk ng">×</span>') : '';
    return `<td>${mk}${esc(l.account)}</td><td class="al-right">${fmt(l.amount)}</td>`;
  };
  let rows = '';
  for (let k = 0; k < n; k++) rows += `<tr>${cell('debit', k)}${cell('credit', k)}</tr>`;
  return `<div class="table-wrap"><table class="md-journal"><thead><tr><th>借方科目</th><th class="al-right">金額</th><th>貸方科目</th><th class="al-right">金額</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function entryInline(e) {
  const side = (ls) => ls.map((l) => `${esc(l.account)} ${fmt(l.amount)}`).join('・');
  return `(借)${side(e.debit)} /(貸)${side(e.credit)}`;
}

// ---------- ホーム ----------

function topicStatusText(t, st) {
  if (!t.questions && !t.textbook) return '<span class="tstat off">準備中</span>';
  if (!st) return `<span class="tstat">${t.count}問</span>`;
  return `<span class="tstat">正解 ${st.solved.size}/${t.count}・正答率 ${pct(st.rate)}</span>`;
}

function renderHome() {
  const today = todayStr();
  const due = dueQids(S.progress.review, today);
  const nd = nextDue(S.progress.review, today);
  const stats = topicStats(S.progress);
  const topics = S.manifest.topics;
  const available = topics.filter((t) => t.questions || t.textbook);
  const next =
    available.find((t) => (stats[t.id]?.solved.size ?? 0) < t.count) ?? available[0] ?? null;

  const reviewCard = `
    <section class="card review-card">
      <h2>今日の復習</h2>
      <p class="big-num">${due.length}<span>問</span></p>
      ${
        due.length
          ? '<a class="btn primary" href="#/review">復習を始める</a>'
          : `<p class="muted">今日の復習はありません。${nd ? `次は ${md(nd.date)} に ${nd.count}問。` : '間違えた問題は1日後・3日後・7日後に出題されます。'}</p>`
      }
    </section>`;

  const nextCard = next
    ? `<section class="card">
        <h2>次に学ぶ論点</h2>
        <a class="next-topic" href="#/topic/${next.id}"><span class="tid">${next.id}</span><span>${esc(next.name)}</span><span class="chev">›</span></a>
      </section>`
    : '';

  const phases = [...new Set(topics.map((t) => t.phase))];
  const phaseNames = ['Phase 0 3級の土台', 'Phase 1 2級商業簿記の個別論点', 'Phase 2 工業簿記', 'Phase 3 2級商業簿記の総合問題'];
  const lists = phases
    .map((ph) => {
      const ts = topics.filter((t) => t.phase === ph);
      const ready = ts.filter((t) => t.questions || t.textbook).length;
      const rows = ts
        .map((t) => {
          const inner = `<span class="tid">${t.id}</span><span class="tname">${esc(t.name)}</span>${topicStatusText(t, stats[t.id])}`;
          return t.questions || t.textbook
            ? `<a class="trow" href="#/topic/${t.id}">${inner}</a>`
            : `<div class="trow off">${inner}</div>`;
        })
        .join('');
      const open = next ? next.phase === ph : ph === 0;
      return `<details class="phase"${open ? ' open' : ''}><summary>${esc(phaseNames[ph] ?? `Phase ${ph}`)}<span class="muted small">${ready}/${ts.length}論点</span></summary><div class="tlist">${rows}</div></details>`;
    })
    .join('');

  const run = loadMockRun();
  const lastMock = S.progress.mocks?.at(-1);
  const mockCard = `
    <section class="card">
      <h2>模試と弱点分析</h2>
      <p class="muted small">${
        run ? `解いている途中の模試があります(${run.i} / ${run.parts.reduce((n, p) => n + p.items.length, 0)}問)。` : lastMock ? `前回の模試: ${lastMock.total}点(${md(lastMock.d.slice(0, 10))})` : '本試験と同じ5問構成・100点の模試を解けます。'
      }</p>
      <div class="stack"><a class="btn ghost" href="#/mock">模試を解く</a><a class="btn ghost" href="#/weak">弱点分析を見る</a></div>
    </section>`;

  page({
    title: '簿記2級問題集',
    back: null,
    body: `${reviewCard}${nextCard}${mockCard}<section><h2 class="sec-title">論点一覧</h2>${lists}</section>
      <p class="muted small">出題範囲: 2027年4月以降の日商簿記2級(公式の出題区分表にもとづく)。<a href="guide/">2027年4月から変わるところ</a></p>`,
  });
}

// ---------- 参考書 ----------

async function renderTopic(id, anchor) {
  const t = S.topics.get(id);
  if (!t) throw new Error(`論点 ${id} はありません`);
  const tb = await loadTextbook(id);
  const st = topicStats(S.progress)[id];
  const quizBtn = t.questions ? `<a class="btn primary" href="#/quiz/${id}">問題を解く(${t.count}問)</a>` : '';
  page({
    title: `${id} ${t.name}`,
    back: '#/',
    body: `
      <div class="topic-head">${topicStatusText(t, st)}${t.needs_review ? `<span class="tag warn">要確認 ${t.needs_review}問</span>` : ''}</div>
      ${quizBtn}
      <article class="textbook">${tb ? tb.html : '<p>この論点の参考書は準備中です。</p>'}</article>
      ${quizBtn ? `<div class="bottom-actions">${quizBtn}</div>` : ''}`,
  });
  if (anchor) {
    const el = document.getElementById(`tb-${anchor}`);
    if (el) {
      el.scrollIntoView({ block: 'start' });
      el.classList.add('flash');
    }
  } else {
    window.scrollTo(0, 0);
  }
}

// ---------- 問題 ----------

async function startQuiz(id, only) {
  const hash = location.hash;
  if (S.session && S.session.hash === hash && S.session.i < S.session.ids.length) {
    renderQuestion();
    return;
  }
  const t = S.topics.get(id);
  if (!t) throw new Error(`論点 ${id} はありません`);
  const qs = await loadQuestions(id);
  let ids = qs.map((q) => q.id);
  if (only) {
    const set = new Set(only.split(','));
    ids = ids.filter((x) => set.has(x));
  }
  if (!ids.length) throw new Error('この論点の問題はまだありません');
  S.session = { kind: 'learn', topic: id, ids, i: 0, results: [], title: `${id} ${t.name}`, back: `#/topic/${id}`, hash };
  renderQuestion();
}

async function startReview() {
  const hash = location.hash;
  if (S.session && S.session.hash === hash && S.session.i < S.session.ids.length) {
    renderQuestion();
    return;
  }
  const ids = dueQids(S.progress.review, todayStr());
  for (const topic of new Set(ids.map((x) => x.split('-')[0]))) {
    if (S.topics.has(topic)) await loadQuestions(topic);
  }
  const valid = ids.filter((x) => S.questions.has(x));
  if (!valid.length) {
    S.session = null;
    location.hash = '#/';
    return;
  }
  S.session = { kind: 'review', ids: valid, i: 0, results: [], title: '今日の復習', back: '#/', hash };
  renderQuestion();
}

function rowHtml(side, k, choices) {
  const label = side === 'debit' ? '借方' : '貸方';
  return `<div class="jrow">
    <select class="acc" aria-label="${label}の科目 ${k + 1}行目"><option value="">科目を選ぶ</option>${choices
      .map((c) => `<option>${esc(c)}</option>`)
      .join('')}</select>
    <input class="amt" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="done" placeholder="金額" aria-label="${label}の金額 ${k + 1}行目">
  </div>`;
}

function journalForm(q) {
  const side = (s, label) => `
    <fieldset class="side ${s}">
      <legend>${label}</legend>
      <div class="rows" data-side="${s}">${rowHtml(s, 0, q.choices)}${rowHtml(s, 1, q.choices)}</div>
      <button type="button" class="addrow" data-side="${s}">+ 行を追加</button>
    </fieldset>`;
  return `<div class="jform">${side('debit', '借方')}${side('credit', '貸方')}</div>
    <p class="muted small">科目は公式の勘定科目表から、この問題の選択肢の中で選びます。同じ科目は借方・貸方それぞれ1回まで。</p>`;
}

function choiceForm(q) {
  return `<div class="choices" role="radiogroup">${q.options
    .map(
      (o, k) =>
        `<label class="opt" data-k="${k}"><input type="radio" name="opt" value="${k}"><span>${renderInline(o)}</span></label>`,
    )
    .join('')}</div>`;
}

function numericForm(q) {
  return `<label class="numin"><input id="num" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="done" placeholder="答え" aria-label="答え"><span>${esc(q.unit)}</span></label>`;
}

function multiForm(q) {
  return `<div class="choices">${q.options
    .map(
      (o, k) =>
        `<label class="opt" data-k="${k}"><input type="checkbox" name="opt" value="${k}"><span>${renderInline(o)}</span></label>`,
    )
    .join('')}</div>
    <p class="muted small">当てはまるものを、すべて選びます。</p>`;
}

function slipCardHtml(kind, choices) {
  const title = SLIP_KINDS[kind];
  const opts = `<option value="">科目を選ぶ</option>${choices.map((c) => `<option>${esc(c)}</option>`).join('')}`;
  const row = (label, accCls, amtCls) => `
    <div class="slip-row">
      <span class="slip-side">${label}</span>
      <select class="${accCls}" aria-label="${title}の${label}の科目">${opts}</select>
      <input class="amt ${amtCls}" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="done" placeholder="金額" aria-label="${title}の${label}の金額">
    </div>`;
  const body = kind === 'transfer' ? row('借方', 's-dacc', 's-damt') + row('貸方', 's-cacc', 's-camt') : row('科目', 's-acc', 's-amt');
  return `<div class="slip slip-${kind}" data-kind="${kind}">
    <div class="slip-head"><span>${title}</span><button type="button" class="slip-del" aria-label="${title}を削除">削除</button></div>
    ${body}
  </div>`;
}

function slipsForm() {
  const add = (kind) => `<button type="button" class="add-slip slip-${kind}" data-kind="${kind}">+ ${SLIP_KINDS[kind]}</button>`;
  return `<div class="slip-add" role="group" aria-label="伝票を追加">${add('in')}${add('out')}${add('transfer')}</div>
    <div class="slips" id="slips"></div>
    <p class="muted small">必要な伝票を追加して記入します(最大${MAX_SLIPS}枚)。入金伝票・出金伝票の科目欄には相手の科目を書きます。</p>`;
}

function wireSlips(q) {
  const box = $app.querySelector('#slips');
  const update = () => {
    const full = box.querySelectorAll('.slip').length >= MAX_SLIPS;
    $app.querySelectorAll('.add-slip').forEach((b) => (b.disabled = full));
  };
  $app.querySelectorAll('.add-slip').forEach((b) =>
    b.addEventListener('click', () => {
      if (box.querySelectorAll('.slip').length >= MAX_SLIPS) return;
      box.insertAdjacentHTML('beforeend', slipCardHtml(b.dataset.kind, q.choices));
      box.lastElementChild.querySelector('select').focus();
      update();
    }),
  );
  box.addEventListener('click', (ev) => {
    const del = ev.target.closest('.slip-del');
    if (!del || del.disabled) return;
    del.closest('.slip').remove();
    update();
  });
}

function collectSlips() {
  return [...$app.querySelectorAll('#slips .slip')].map((el) => {
    const v = (cls) => el.querySelector(`.${cls}`)?.value ?? '';
    const kind = el.dataset.kind;
    if (kind === 'transfer') {
      return { kind, debit: { account: v('s-dacc'), amount: v('s-damt') }, credit: { account: v('s-cacc'), amount: v('s-camt') } };
    }
    return { kind, account: v('s-acc'), amount: v('s-amt') };
  });
}

function slipView(s, mark) {
  const mk = mark === undefined ? '' : mark ? '<span class="mk ok">✓</span>' : '<span class="mk ng">×</span>';
  const line = (label, acc, amt) =>
    `<tr><th>${label}</th><td>${esc(acc)}</td><td class="al-right">${fmt(amt)}</td></tr>`;
  const rows =
    s.kind === 'transfer'
      ? line('借方', s.debit.account, s.debit.amount) + line('貸方', s.credit.account, s.credit.amount)
      : line('科目', s.account, s.amount);
  return `<div class="slip-view slip-${s.kind}"><div class="slip-head">${mk}${SLIP_KINDS[s.kind]}</div><table>${rows}</table></div>`;
}

function slipsInline(slips) {
  return slips
    .map((s) =>
      s.kind === 'transfer'
        ? `${SLIP_KINDS[s.kind]}(${esc(s.debit.account)} ${fmt(s.debit.amount)} / ${esc(s.credit.account)} ${fmt(s.credit.amount)})`
        : `${SLIP_KINDS[s.kind]}(${esc(s.account)} ${fmt(s.amount)})`,
    )
    .join('、');
}

function tableForm(q) {
  const t = q.table;
  const right = (c) => (t.columns[c].align === 'right' ? ' class="al-right"' : '');
  const title = t.title ? `<div class="tb-title">${esc(t.title)}</div>` : '';
  const empty = t.rows.flat().some((cell) => cell?.blank && cell.answer == null); // 答えが「何も書かない」の欄がある
  const note = `<p class="muted small">空欄に記入します。${empty ? '何も書かない欄は、空けたままにします。' : ''}表が横に長いときは、横にスクロールできます。</p>`;
  // 100万円以上の金額がある表は、金額の欄を広げて「1,500,000」が切れないようにする(表ごとに決めるので、欄ごとの答えの桁はわからない)
  const big = t.rows.flat().some((cell) => {
    const v = cell && typeof cell === 'object' ? (cell.kind === 'number' ? cell.answer : null) : cell;
    return typeof v === 'number' && Math.abs(v) >= 1000000;
  });
  const tableCls = `md-table fill-table${big ? ' tb-big' : ''}`;
  const cellHtml = (cell, r, c) => {
    if (cell && typeof cell === 'object' && cell.blank) {
      const key = `${r},${c}`;
      const label = `${colName(t.columns[c])}(${r + 1}行目)`;
      if (cell.kind === 'select') {
        // 選択肢がすべて短い(番号など)ときは、欄を狭くして金額の欄が切れないようにする
        const short = cell.options.every((o) => String(o).length <= 4);
        return `<td class="tb-blank${short ? ' tb-short' : ''}"><select class="tcell" data-key="${key}" aria-label="${esc(label)}"><option value="">選ぶ</option>${cell.options
          .map((o) => `<option>${esc(o)}</option>`)
          .join('')}</select></td>`;
      }
      return `<td class="tb-blank"><input class="tcell amt" data-key="${key}" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="next" aria-label="${esc(label)}"></td>`;
    }
    const v = typeof cell === 'number' ? fmt(cell) : cell == null ? '' : renderInline(String(cell));
    return `<td${right(c)}>${v}</td>`;
  };

  // 左右に分かれた表(勘定式の損益計算書・貸借対照表): 左半分と右半分を別の表にする。
  // 広い画面では横に並び、スマホでは上下に並ぶ(横スクロールしなくてよい)
  if (t.layout === 'sides') {
    const half = t.columns.length / 2;
    const side = (offset) => {
      const headRow = t.columns
        .slice(offset, offset + half)
        .map((col, k) => `<th${right(offset + k)}>${esc(col.label)}</th>`)
        .join('');
      const rows = t.rows
        .map((row, r) => {
          const cells = row.slice(offset, offset + half);
          if (cells.every((v) => v == null || v === '')) return '';
          return `<tr>${cells.map((cell, k) => cellHtml(cell, r, offset + k)).join('')}</tr>`;
        })
        .join('');
      return `<div class="table-wrap"><table class="${tableCls} side-table"><thead><tr>${headRow}</tr></thead><tbody>${rows}</tbody></table></div>`;
    };
    return `${title}<div class="sides">${side(0)}${side(half)}</div>${note}`;
  }

  // 列に group(例: 試算表)があれば、2段の見出しにする(精算表など)
  let head;
  if (t.columns.some((col) => col.group)) {
    const top = [];
    const sub = [];
    for (let c = 0; c < t.columns.length; c++) {
      const col = t.columns[c];
      if (!col.group) {
        top.push(`<th rowspan="2"${right(c)}>${esc(col.label)}</th>`);
        continue;
      }
      let span = 1;
      while (c + span < t.columns.length && t.columns[c + span].group === col.group) span++;
      top.push(`<th colspan="${span}" class="al-center th-group">${esc(col.group)}</th>`);
      for (let k = c; k < c + span; k++) sub.push(`<th${right(k)}>${esc(t.columns[k].label)}</th>`);
      c += span - 1;
    }
    head = `<tr>${top.join('')}</tr><tr>${sub.join('')}</tr>`;
  } else {
    head = `<tr>${t.columns.map((col, c) => `<th${right(c)}>${esc(col.label)}</th>`).join('')}</tr>`;
  }
  const body = t.rows.map((row, r) => `<tr>${row.map((cell, c) => cellHtml(cell, r, c)).join('')}</tr>`).join('');
  return `${title}
    <div class="table-wrap"><table class="${tableCls}"><thead>${head}</thead><tbody>${body}</tbody></table></div>
    ${note}`;
}

function markTableCells(q, res) {
  for (const el of $app.querySelectorAll('.tcell')) {
    const x = res.cells[el.dataset.key];
    if (!x) continue;
    const td = el.closest('td');
    td.classList.add(x.ok ? 'cell-ok' : 'cell-ng');
    if (!x.ok) {
      const ans = x.answer == null ? '(空欄)' : typeof x.answer === 'number' ? fmt(x.answer) : esc(x.answer);
      td.insertAdjacentHTML('beforeend', `<div class="cell-ans">正: ${ans}</div>`);
    }
  }
}

// 表の行の呼び名: 「15日 売上」のように日付と摘要で呼ぶ。摘要のない続きの行は「15日 売上(2行目)」
function rowName(rows, r) {
  const row = rows[r] ?? [];
  const date = typeof row[0] === 'string' && /^\d+$/.test(row[0]) ? `${row[0]}日 ` : '';
  const name = row.find((v) => typeof v === 'string' && v && !/^[\d/]+$/.test(v));
  if (name) return `${date}${name}`;
  for (let k = r - 1; k >= 0; k--) {
    const above = rows[k].find((v) => typeof v === 'string' && v && !/^[\d/]+$/.test(v));
    if (above) return `${rowName(rows, k)}(${r - k + 1}行目)`;
  }
  return `${r + 1}行目`;
}

// 列の呼び名。say があればそれ(例: 「費用の金額」)、2段の見出しの列は「修正記入の借方」のように呼ぶ
function colName(col) {
  return col.say ?? (col.group ? `${col.group}の${col.label}` : col.label);
}

// 欄の呼び名。左右に分かれた表(勘定式の損益計算書など)は rowLabel: 'number' で「「資産」の3行目」と呼ぶ
function cellLabel(q, cell) {
  const [r, c] = cell;
  const col = colName(q.table.columns[c]);
  if (q.table.rowLabel === 'number') return `「${col}」の${r + 1}行目`;
  return `「${rowName(q.table.rows, r)}」の「${col}」`;
}

function collectAnswer(q) {
  if (q.type === 'table') {
    return Object.fromEntries([...$app.querySelectorAll('.tcell')].map((el) => [el.dataset.key, el.value]));
  }
  if (q.type === 'slips') return collectSlips();
  if (q.type === 'multi') return [...$app.querySelectorAll('input[name="opt"]:checked')].map((el) => Number(el.value));
  if (q.type === 'journal') {
    const out = { debit: [], credit: [] };
    for (const side of ['debit', 'credit']) {
      for (const row of $app.querySelectorAll(`.rows[data-side="${side}"] .jrow`)) {
        out[side].push({ account: row.querySelector('select').value, amount: row.querySelector('input').value });
      }
    }
    return out;
  }
  if (q.type === 'choice') {
    const el = $app.querySelector('input[name="opt"]:checked');
    return el ? Number(el.value) : null;
  }
  return $app.querySelector('#num').value;
}

function isEmptyAnswer(q, a) {
  if (q.type === 'table') return Object.values(a).every((v) => !String(v).trim());
  if (q.type === 'journal') return [...a.debit, ...a.credit].every((l) => !l.account && !String(l.amount).trim());
  if (q.type === 'slips') {
    const vals = a.flatMap((s) => (s.kind === 'transfer' ? [s.debit.account, s.debit.amount, s.credit.account, s.credit.amount] : [s.account, s.amount]));
    return vals.every((x) => !String(x).trim());
  }
  if (q.type === 'multi') return a.length === 0;
  if (q.type === 'choice') return a == null;
  return parseAmount(a) == null;
}

function renderQuestion() {
  const s = S.session;
  const q = S.questions.get(s.ids[s.i]);
  const t = S.topics.get(q.topic);
  const progress = Math.round((s.i / s.ids.length) * 100);
  const mockItem = s.kind === 'mock' ? mockItemOf(s.run, q.id) : null;
  s.shownAt = Date.now();
  const forms = {
    journal: journalForm,
    choice: choiceForm,
    numeric: numericForm,
    slips: slipsForm,
    multi: multiForm,
    table: tableForm,
  };
  const form = forms[q.type](q);
  page({
    title: s.title,
    back: s.back,
    body: `
      <div class="qmeta">
        <span>${s.i + 1} / ${s.ids.length}</span>
        ${
          mockItem
            ? `<span class="tag">${esc(mockItem.part.label)} ${esc(mockItem.part.theme)}</span><span class="muted small">${mockItem.item.points}点</span>`
            : `<span class="tag">${q.topic} ${esc(t?.name ?? '')}</span>
        <span class="stars" aria-label="難易度 ${q.difficulty}">${'★'.repeat(q.difficulty)}${'☆'.repeat(3 - q.difficulty)}</span>`
        }
        ${q.needs_review ? '<span class="tag warn">要確認</span>' : ''}
      </div>
      <div class="pbar"><div style="width:${progress}%"></div></div>
      <section class="card qcard">
        <div class="prompt">${renderMarkdown(q.prompt).html}</div>
        ${form}
        <p class="form-msg" id="form-msg" role="alert"></p>
        <button class="btn primary" id="submit" type="button">${s.kind === 'mock' ? '解答して次へ' : '採点する'}</button>
        ${s.kind === 'mock' ? '<button class="btn ghost" id="skip" type="button">わからないので、とばす(0点)</button><p class="muted small">正解と解説は、最後にまとめて見られます。途中でアプリを閉じても、続きから再開できます。</p>' : ''}
      </section>
      <div id="result"></div>`,
  });
  window.scrollTo(0, 0);

  $app.querySelectorAll('.addrow').forEach((b) =>
    b.addEventListener('click', () => {
      const rows = $app.querySelector(`.rows[data-side="${b.dataset.side}"]`);
      const n = rows.querySelectorAll('.jrow').length;
      if (n >= MAX_ROWS) return;
      rows.insertAdjacentHTML('beforeend', rowHtml(b.dataset.side, n, q.choices));
      if (n + 1 >= MAX_ROWS) b.disabled = true;
    }),
  );
  // 長い科目名を選んだ行は、スマホでは科目と金額を上下に並べる(科目名が途中で切れて、似た名前と見分けられなくなるのを防ぐ)
  $app.querySelectorAll('.rows').forEach((rows) =>
    rows.addEventListener('change', (ev) => {
      const sel = ev.target;
      if (!(sel instanceof HTMLSelectElement) || !sel.classList.contains('acc')) return;
      sel.closest('.jrow')?.classList.toggle('long', sel.value.length > LONG_ACCOUNT);
    }),
  );
  if (q.type === 'slips') wireSlips(q);
  $app.querySelector('#submit').addEventListener('click', () => submit(q));
  $app.querySelector('#skip')?.addEventListener('click', () => answerMock(q, false));
}

function formatAmountOnBlur(ev) {
  const el = ev.target;
  if (!(el instanceof HTMLInputElement) || !(el.classList.contains('amt') || el.id === 'num')) return;
  const n = parseAmount(el.value);
  if (n != null) el.value = fmt(n);
}

async function submit(q) {
  const answer = collectAnswer(q);
  const msg = $app.querySelector('#form-msg');
  if (isEmptyAnswer(q, answer)) {
    msg.textContent =
      q.type === 'choice' || q.type === 'multi'
        ? '選択肢を選んでください。'
        : q.type === 'slips'
          ? '伝票を追加して記入してください。'
          : q.type === 'table'
            ? '表の空欄に記入してください。'
            : '解答を入力してください。';
    return;
  }
  msg.textContent = '';
  const res = gradeQuestion(q, answer, S.index);
  if (S.session.kind === 'mock') {
    answerMock(q, res.correct);
    return;
  }
  record(q, res.correct);
  $app
    .querySelectorAll('.qcard select, .qcard input, .qcard .addrow, .qcard .add-slip, .qcard .slip-del')
    .forEach((el) => (el.disabled = true));
  $app.querySelector('#submit').remove();
  if (q.type === 'choice') {
    $app.querySelectorAll('.opt').forEach((el) => {
      const k = Number(el.dataset.k);
      if (k === q.answer) el.classList.add('is-answer');
      else if (k === answer) el.classList.add('is-wrong');
    });
  }
  if (q.type === 'table') markTableCells(q, res);
  if (q.type === 'multi') {
    const sel = new Set(answer);
    const ans = new Set(q.answer);
    $app.querySelectorAll('.opt').forEach((el) => {
      const k = Number(el.dataset.k);
      if (ans.has(k) && sel.has(k)) el.classList.add('is-answer');
      else if (ans.has(k)) el.classList.add('is-missed');
      else if (sel.has(k)) el.classList.add('is-wrong');
    });
  }
  const box = $app.querySelector('#result');
  box.innerHTML = await resultHtml(q, res, answer);
  box.querySelector('#next').addEventListener('click', nextQuestion);
  const refBtn = box.querySelector('#ref-open');
  if (refBtn) refBtn.addEventListener('click', () => toggleRef(q, box));
  box.querySelector('.verdict').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function record(q, correct) {
  const today = todayStr();
  S.progress.attempts.push({ q: q.id, t: q.topic, c: correct ? 1 : 0, d: new Date().toISOString(), m: S.session.kind });
  S.progress.review = applyAnswer(S.progress.review, q.id, correct, today);
  saveProgress(S.progress);
  S.session.results.push({ id: q.id, correct });
}

async function resultHtml(q, res, answer) {
  const parts = [];
  parts.push(
    res.correct
      ? '<div class="verdict ok"><span>○</span>正解</div>'
      : '<div class="verdict ng"><span>×</span>不正解</div>',
  );
  if (res.issues?.length) parts.push(`<ul class="issues">${res.issues.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
  if (q.type === 'table' && res.mistakes?.length) {
    parts.push(
      `<div class="mistake-hit"><h3>よくある間違いです</h3><ul>${res.mistakes
        .map((m) => `<li><strong>${esc(cellLabel(q, m.cell))}</strong>: ${renderInline(m.why)}</li>`)
        .join('')}</ul></div>`,
    );
  } else if (res.mistake) {
    parts.push(`<div class="mistake-hit"><h3>よくある間違いです</h3><p>${renderInline(res.mistake.why)}</p></div>`);
  }
  if (q.type === 'table') {
    parts.push(
      `<p>${res.okCount} / ${res.total} 欄 正解。${res.correct ? '' : '表の赤い欄の下に正解を表示しています。'}</p>`,
    );
  }

  if (q.type === 'journal') {
    if (!res.correct) {
      const marks = { debit: res.sides.debit.marks, credit: res.sides.credit.marks };
      parts.push(`<h3>あなたの解答</h3>${entryTable(res.entry, marks)}`);
    }
    parts.push(`<h3>正解</h3>${entryTable(q.answer)}`);
  } else if (q.type === 'numeric') {
    parts.push(
      `<div class="numres">${res.correct ? '' : `<p>あなたの答え: ${res.value == null ? '―' : withUnit(res.value, q.unit)}</p>`}<p>正解: <strong>${withUnit(q.answer, q.unit)}</strong></p></div>`,
    );
  } else if (!res.correct && q.type === 'choice') {
    parts.push(`<p>正解: <strong>${renderInline(q.options[q.answer])}</strong></p>`);
  } else if (q.type === 'multi') {
    parts.push(
      `<p>正解: <strong>${q.answer.map((k) => renderInline(q.options[k])).join('・')}</strong></p>${
        res.correct ? '' : '<p class="muted small">緑 = 正しく選べた、オレンジ = 選び忘れ、赤 = 選ばなくてよいもの</p>'
      }`,
    );
  } else if (q.type === 'slips') {
    if (!res.correct && res.slips.length) {
      parts.push(`<h3>あなたの伝票</h3><div class="slip-list">${res.marks.map((m) => slipView(m, m.ok)).join('')}</div>`);
    }
    parts.push(`<h3>正解の伝票</h3><div class="slip-list">${q.answer.map((s) => slipView(s)).join('')}</div>`);
    parts.push(`<h3>この取引の仕訳</h3>${entryTable(q.entry)}`);
  }

  parts.push(`<div class="explain"><h3>解説</h3>${renderMarkdown(q.explanation).html}</div>`);
  if (q.calc?.length) parts.push(`<div class="calc"><h3>計算</h3><ul>${q.calc.map(stepHtml).join('')}</ul></div>`);

  const matched = new Set(res.mistakes ?? (res.mistake ? [res.mistake] : []));
  const others = (q.mistakes ?? []).filter((m) => !matched.has(m));
  if (others.length) {
    const item = (m) => {
      const what =
        m.cell !== undefined
          ? `${esc(cellLabel(q, m.cell))}に「${m.value == null ? '(空欄)' : typeof m.value === 'number' ? fmt(m.value) : esc(m.value)}」`
          : m.entry !== undefined
          ? entryInline(m.entry)
          : m.slips !== undefined
            ? slipsInline(m.slips)
            : m.options !== undefined
              ? m.options.map((k) => renderInline(q.options[k])).join('・')
              : m.option !== undefined
                ? renderInline(q.options[m.option])
                : m.value !== undefined
                  ? withUnit(m.value, q.unit)
                  : '';
      return `<li><div class="m-what">${what}</div><div class="m-why">${renderInline(m.why)}</div></li>`;
    };
    parts.push(
      `<details class="mistakes"><summary>よくある誤答とその理由(${others.length})</summary><ul>${others.map(item).join('')}</ul></details>`,
    );
  }

  if (q.ref) {
    const t = S.topics.get(q.ref.topic);
    let label = `${q.ref.topic} ${t?.name ?? ''}`;
    try {
      const tb = await loadTextbook(q.ref.topic);
      const sec = tb && textbookSection(tb, q.ref.anchor);
      if (sec) label += `「${sec.title}」`;
    } catch {
      /* 参考書が読めなくても結果は表示する */
    }
    parts.push(`<div class="ref">
      <button type="button" class="btn ghost" id="ref-open" aria-expanded="false">参考書を見る: ${esc(label)}</button>
      <div class="ref-body" hidden></div>
      <a class="small" href="#/topic/${q.ref.topic}?a=${q.ref.anchor}">参考書のページを開く ›</a>
    </div>`);
  }

  if (!res.correct) {
    const r = S.progress.review[q.id];
    if (r) {
      parts.push(
        `<p class="muted small">この問題は ${md(r.due)} にもう一度出題されます(間違えた日から ${INTERVALS.join('・')}日後)。</p>`,
      );
    }
  }
  const last = S.session.i + 1 >= S.session.ids.length;
  parts.push(`<button class="btn primary" id="next" type="button">${last ? '結果を見る' : '次の問題へ'}</button>`);
  return `<section class="card result">${parts.join('')}</section>`;
}

async function toggleRef(q, box) {
  const btn = box.querySelector('#ref-open');
  const body = box.querySelector('.ref-body');
  if (!body.hidden) {
    body.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    return;
  }
  if (!body.innerHTML) {
    const tb = await loadTextbook(q.ref.topic);
    const sec = tb && textbookSection(tb, q.ref.anchor);
    body.innerHTML = sec ? `<div class="textbook">${sec.html}</div>` : '<p class="muted">該当箇所が見つかりません。</p>';
  }
  body.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
}

function nextQuestion() {
  const s = S.session;
  s.i++;
  if (s.i >= s.ids.length) {
    if (s.kind === 'mock') finishMock();
    else renderSummary();
  } else renderQuestion();
}

function renderSummary() {
  const s = S.session;
  const n = s.results.length;
  const ok = s.results.filter((r) => r.correct).length;
  const wrong = s.results.filter((r) => !r.correct).map((r) => r.id);
  const list = s.results
    .map((r) => {
      const q = S.questions.get(r.id);
      const head = q.prompt.split('\n')[0];
      return `<li class="${r.correct ? 'ok' : 'ng'}"><span class="mk ${r.correct ? 'ok' : 'ng'}">${r.correct ? '○' : '×'}</span><span>${renderInline(head.length > 40 ? `${head.slice(0, 40)}…` : head)}</span></li>`;
    })
    .join('');
  const retryWrong =
    s.kind === 'learn' && wrong.length
      ? `<button class="btn primary" id="retry-wrong" type="button">間違えた ${wrong.length}問をもう一度</button>`
      : '';
  const retryAll = s.kind === 'learn' ? '<button class="btn ghost" id="retry-all" type="button">全問もう一度</button>' : '';
  page({
    title: s.title,
    back: s.back,
    body: `<section class="card summary">
        <h2>結果</h2>
        <p class="big-num">${ok}<span>/ ${n}問 正解</span></p>
        ${wrong.length ? '<p class="muted">間違えた問題は1日後・3日後・7日後に「今日の復習」で出題されます。</p>' : '<p>全問正解です。</p>'}
        <ul class="sum-list">${list}</ul>
        <div class="stack">${retryWrong}${retryAll}<a class="btn ghost" href="${s.back}">${s.kind === 'learn' ? '参考書に戻る' : 'ホームへ'}</a></div>
      </section>`,
  });
  window.scrollTo(0, 0);
  const restart = (only) => {
    S.session = null;
    const target = `#/quiz/${s.topic}${only ? `?only=${only.join(',')}` : ''}`;
    if (location.hash !== target) location.hash = target;
    else startQuiz(s.topic, only ? only.join(',') : null).catch(renderError);
  };
  $app.querySelector('#retry-all')?.addEventListener('click', () => restart(null));
  $app.querySelector('#retry-wrong')?.addEventListener('click', () => restart(wrong));
}

// ---------- 模試 ----------

/** 模試の中で、その問題がどの大問の何点の問題か */
function mockItemOf(run, id) {
  for (const part of run.parts) {
    const item = part.items.find((it) => it.id === id);
    if (item) return { part, item };
  }
  return null;
}

const mockIds = (run) => run.parts.flatMap((p) => p.items.map((it) => it.id));
const minutes = (ms) => Math.max(1, Math.round(ms / 60000));

function renderMockStart() {
  const run = loadMockRun();
  const rows = BLUEPRINT.map(
    (p) => `<tr><td>${esc(p.label)}</td><td>${esc(p.note)}</td><td class="al-right">${p.count * p.each}点</td></tr>`,
  ).join('');
  const history = (S.progress.mocks ?? [])
    .slice(-5)
    .reverse()
    .map((m) => `<li><span>${md(m.d.slice(0, 10))}</span><span><strong>${m.total}点</strong>${m.total >= PASS_LINE ? ' 合格ライン到達' : ''}</span></li>`)
    .join('');
  page({
    title: '模試',
    back: '#/',
    body: `
      <section class="card">
        <h2>本試験と同じ構成の模試</h2>
        <p>今ある問題から、本試験(2級)と同じ5問構成・100点満点の模試を毎回つくります。第2問・第3問・第4問(2)・第5問は、本試験のように1つの分野から出題します。合格ラインは${PASS_LINE}点です。</p>
        <div class="table-wrap"><table class="md-table"><thead><tr><th>問</th><th>内容</th><th class="al-right">配点</th></tr></thead><tbody>${rows}<tr><td>合計</td><td></td><td class="al-right">${fullScore()}点</td></tr></tbody></table></div>
        <p class="muted small">配点は予備校などで一般に知られているもので、公式の資料では確認できていません(暫定)。時間制限はなく、かかった時間を記録します(本試験は90分)。</p>
        <div class="stack">
          ${run ? `<button class="btn primary" id="resume" type="button">続きから解く(${run.i} / ${mockIds(run).length}問)</button>` : ''}
          <button class="btn ${run ? 'ghost' : 'primary'}" id="new-mock" type="button">${run ? 'やめて新しい模試を始める' : '模試を始める'}</button>
        </div>
      </section>
      ${history ? `<section class="card"><h2>これまでの模試</h2><ul class="mock-hist">${history}</ul></section>` : ''}`,
  });
  window.scrollTo(0, 0);
  $app.querySelector('#resume')?.addEventListener('click', () => {
    S.session = null;
    location.hash = '#/mock/run';
  });
  $app.querySelector('#new-mock').addEventListener('click', async () => {
    if (run && !confirm('解いている途中の模試をやめて、新しい模試を始めます。よろしいですか?(途中までの解答の記録は残ります)')) return;
    try {
      const byTopic = {};
      for (const t of mockTopics()) if (S.topics.has(t)) byTopic[t] = await loadQuestions(t);
      const mock = buildMock(byTopic);
      saveMockRun({ ...mock, i: 0, results: {}, started: new Date().toISOString(), ms: 0 });
      S.session = null;
      location.hash = '#/mock/run';
    } catch (e) {
      renderError(e);
    }
  });
}

async function runMock() {
  const run = loadMockRun();
  if (!run) {
    location.hash = '#/mock';
    return;
  }
  for (const t of new Set(run.parts.flatMap((p) => p.items.map((it) => it.topic)))) {
    if (S.topics.has(t)) await loadQuestions(t);
  }
  const ids = mockIds(run);
  if (!ids.every((x) => S.questions.has(x))) {
    // 問題が作り直されて見つからないとき(データの版が変わったなど)は、この模試をやめる
    saveMockRun(null);
    throw new Error('この模試の問題が見つかりません。お手数ですが、新しい模試を始めてください。');
  }
  if (run.i >= ids.length) {
    finishMock(run);
    return;
  }
  S.session = { kind: 'mock', ids, i: run.i, results: [], title: '模試', back: '#/mock', hash: '#/mock/run', run };
  renderQuestion();
}

/** 模試で1問に答えた(とばしたときは correct = false)。正解は見せずに次へ進む */
function answerMock(q, correct) {
  const s = S.session;
  const run = s.run;
  record(q, correct);
  run.results[q.id] = correct;
  run.i = s.i + 1;
  run.ms = (run.ms ?? 0) + Math.min(Date.now() - (s.shownAt ?? Date.now()), 30 * 60000);
  saveMockRun(run);
  nextQuestion();
}

function finishMock(given) {
  const run = given ?? S.session.run;
  const sc = scoreMock(run, run.results);
  const now = new Date().toISOString();
  S.progress.mocks ??= [];
  S.progress.mocks.push({ d: now, total: sc.total, min: minutes(run.ms ?? 0), parts: sc.parts.map((p) => ({ label: p.label, theme: p.theme, score: p.score, max: p.max })) });
  saveProgress(S.progress);
  saveMockRun(null);
  renderMockResult(run, sc);
}

function renderMockResult(run, sc) {
  const partRows = sc.parts
    .map((p) => `<tr><td>${esc(p.label)}</td><td>${esc(p.theme)}</td><td class="al-right">${p.score} / ${p.max}</td></tr>`)
    .join('');
  const lists = run.parts
    .map((p) => {
      const items = p.items
        .map((it, k) => {
          const q = S.questions.get(it.id);
          const ok = !!run.results[it.id];
          const head = q ? q.prompt.split('\n')[0] : it.id;
          const short = head.length > 36 ? `${head.slice(0, 36)}…` : head;
          return `<li class="${ok ? 'ok' : 'ng'}"><span class="mk ${ok ? 'ok' : 'ng'}">${ok ? '○' : '×'}</span><span>${k + 1}. ${renderInline(short)}<br><a class="small" href="#/quiz/${it.topic}?only=${it.id}">解き直して解説を見る ›</a></span></li>`;
        })
        .join('');
      return `<h3>${esc(p.label)} ${esc(p.theme)}</h3><ul class="sum-list">${items}</ul>`;
    })
    .join('');
  // この模試で間違えた問題の論点(参考書へ)
  const missed = [...new Set(run.parts.flatMap((p) => p.items.filter((it) => !run.results[it.id]).map((it) => it.topic)))];
  const missedLinks = missed
    .map((id) => `<a class="next-topic" href="#/topic/${id}"><span class="tid">${id}</span><span>${esc(S.topics.get(id)?.name ?? '')}</span><span class="chev">›</span></a>`)
    .join('');
  page({
    title: '模試の結果',
    back: '#/',
    body: `
      <section class="card summary">
        <h2>結果</h2>
        <p class="big-num">${sc.total}<span>/ ${sc.max}点</span></p>
        <p>${sc.pass ? '合格ライン(70点)に届きました。' : `合格ライン(70点)まで、あと${PASS_LINE - sc.total}点です。`}かかった時間は約${minutes(run.ms ?? 0)}分(本試験は90分)。</p>
        <div class="table-wrap"><table class="md-table"><thead><tr><th>問</th><th>分野</th><th class="al-right">点数</th></tr></thead><tbody>${partRows}</tbody></table></div>
        <p class="muted small">間違えた問題は、1日後・3日後・7日後に「今日の復習」にも出ます。</p>
      </section>
      ${missedLinks ? `<section class="card"><h2>見直す論点</h2>${missedLinks}</section>` : ''}
      <section class="card">${lists}</section>
      <div class="stack"><a class="btn primary" href="#/mock">もう一度模試を解く</a><a class="btn ghost" href="#/weak">弱点分析を見る</a></div>`,
  });
  window.scrollTo(0, 0);
}

// ---------- 弱点分析 ----------

function renderWeak() {
  const stats = topicStats(S.progress);
  const topics = S.manifest.topics.filter((t) => t.questions);
  const weak = weakTopics(stats, topics, { minAnswered: 3, limit: 3, belowRate: 1 });
  const all = weakTopics(stats, topics, { minAnswered: 1, limit: topics.length });
  const untouched = topics.filter((t) => !stats[t.id]);
  const total = S.progress.attempts.length;
  const correct = S.progress.attempts.filter((a) => a.c).length;
  const bar = (r) => `<span class="rate-bar"><span style="width:${Math.round(r * 100)}%"></span></span>`;
  const weakCards = weak
    .map(
      (w) => `<div class="weak-item">
        <div><span class="tid">${w.id}</span> ${esc(w.name)}</div>
        <div class="muted small">正答率 ${pct(w.rate)}(${w.answered}回)</div>
        <div class="stack row"><a class="btn ghost" href="#/topic/${w.id}">参考書</a><a class="btn primary" href="#/quiz/${w.id}">問題を解く</a></div>
      </div>`,
    )
    .join('');
  const rows = all
    .map((w) => `<tr><td><a href="#/topic/${w.id}">${w.id} ${esc(w.name)}</a></td><td class="al-right">${pct(w.rate)}${bar(w.rate)}</td><td class="al-right">${w.answered}</td></tr>`)
    .join('');
  const untouchedLinks = untouched
    .map((t) => `<a class="next-topic" href="#/topic/${t.id}"><span class="tid">${t.id}</span><span>${esc(t.name)}</span><span class="chev">›</span></a>`)
    .join('');
  page({
    title: '弱点分析',
    back: '#/',
    body: `
      <section class="card">
        <h2>次に復習する論点</h2>
        <p class="muted small">3回以上解いた論点のうち、正答率が低い順です。解答 ${total}回・全体の正答率 ${total ? pct(correct / total) : '―'}。</p>
        ${weakCards || (all.some((w) => w.answered >= 3) ? '<p>3回以上解いた論点は、すべて全問正解です。まだ解いていない論点に進みましょう。</p>' : '<p class="muted">まだ記録が少ないので、苦手な論点は出せません。問題や模試を解くと、ここに表示されます。</p>')}
      </section>
      ${rows ? `<section class="card"><h2>論点ごとの正答率(低い順)</h2><div class="table-wrap"><table class="md-table weak-table"><thead><tr><th>論点</th><th class="al-right">正答率</th><th class="al-right">回</th></tr></thead><tbody>${rows}</tbody></table></div></section>` : ''}
      ${untouched.length ? `<details class="card untouched"><summary>まだ解いていない論点(${untouched.length})</summary>${untouchedLinks}</details>` : ''}`,
  });
  window.scrollTo(0, 0);
}

// ---------- 記録とバックアップ ----------

function renderSettings() {
  const stats = topicStats(S.progress);
  const total = S.progress.attempts.length;
  const correct = S.progress.attempts.filter((a) => a.c).length;
  const waiting = Object.keys(S.progress.review).length;
  const rows = S.manifest.topics
    .filter((t) => stats[t.id])
    .map((t) => {
      const st = stats[t.id];
      return `<tr><td>${t.id} ${esc(t.name)}</td><td class="al-right">${st.answered}</td><td class="al-right">${pct(st.rate)}</td></tr>`;
    })
    .join('');
  page({
    title: '記録とバックアップ',
    back: '#/',
    body: `
      <section class="card">
        <h2>学習の記録</h2>
        <p>解答 ${total}回・正答率 ${total ? pct(correct / total) : '―'}・復習待ち ${waiting}問</p>
        ${rows ? `<div class="table-wrap"><table class="md-table"><thead><tr><th>論点</th><th class="al-right">解答</th><th class="al-right">正答率</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">まだ記録はありません。</p>'}
        <p class="muted small">${storageAvailable() ? '記録はこの端末のブラウザに保存しています。' : '今はブラウザに保存できません(プライベートモードなど)。アプリを閉じると記録が消えます。'}</p>
      </section>
      <section class="card">
        <h2>バックアップ</h2>
        <p class="muted small">ブラウザのデータを消すと記録も消えます。ときどきファイルに保存しておくと安心です。</p>
        <div class="stack">
          <button class="btn ghost" id="export" type="button">記録をファイルに保存</button>
          <label class="btn ghost file-btn">ファイルから記録を戻す<input type="file" id="import" accept="application/json,.json" hidden></label>
          <button class="btn danger" id="reset" type="button">記録をすべて消す</button>
        </div>
        <p class="form-msg" id="io-msg" role="status"></p>
      </section>
      <section class="card">
        <h2>復習のしくみ</h2>
        <p>間違えた問題は、間違えた日から ${INTERVALS.join('日後・')}日後に「今日の復習」に出ます。復習で正解すると次の回へ進み、${INTERVALS[INTERVALS.length - 1]}日後の回で正解すると卒業です。復習で間違えたら、その日から数え直します。</p>
      </section>
      <section class="card">
        <h2>このアプリについて</h2>
        <p class="small">出題範囲は 2027年4月以降の日商簿記2級(日本商工会議所の出題区分表 2027年度適用版)。勘定科目は公式の商業簿記標準・許容勘定科目表から選びます。問題と参考書はすべてオリジナルです。</p>
        <p class="muted small">データ版: ${esc(S.manifest.version)}</p>
      </section>`,
  });
  window.scrollTo(0, 0);
  const msg = $app.querySelector('#io-msg');
  $app.querySelector('#export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(S.progress)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `boki2-kiroku-${todayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    msg.textContent = 'ファイルに保存しました。';
  });
  $app.querySelector('#import').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const p = validateProgress(JSON.parse(await file.text()));
      if (!p) throw new Error('形式が違います');
      if (!confirm(`解答 ${p.attempts.length}回分の記録で、今の記録を置き換えます。よろしいですか?`)) return;
      S.progress = p;
      saveProgress(p);
      renderSettings();
    } catch (e) {
      msg.textContent = `読み込めませんでした: ${e.message}`;
    }
  });
  $app.querySelector('#reset').addEventListener('click', () => {
    if (!confirm('学習の記録と復習の予定をすべて消します。元に戻せません。よろしいですか?')) return;
    S.progress = emptyProgress();
    saveProgress(S.progress);
    renderSettings();
  });
}

// ---------- 画面の切り替え ----------

function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [p, qs] = h.split('?');
  return { parts: p.split('/').filter(Boolean), params: new URLSearchParams(qs ?? '') };
}

async function route() {
  const { parts, params } = parseHash();
  try {
    if (parts[0] === 'topic' && parts[1]) return await renderTopic(parts[1], params.get('a'));
    if (parts[0] === 'quiz' && parts[1]) return await startQuiz(parts[1], params.get('only'));
    if (parts[0] === 'review') return await startReview();
    if (parts[0] === 'settings') return renderSettings();
    if (parts[0] === 'mock' && parts[1] === 'run') return await runMock();
    if (parts[0] === 'mock') return renderMockStart();
    if (parts[0] === 'weak') return renderWeak();
    renderHome();
    window.scrollTo(0, 0);
  } catch (e) {
    renderError(e);
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker
    .register('sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then((reg) => reg.active?.postMessage({ type: 'precache' }))
    .catch(() => {
      /* オフライン対応が使えない環境でもアプリは動く */
    });
}

async function boot() {
  try {
    S.manifest = await getJSON('data/manifest.json');
    for (const t of S.manifest.topics) S.topics.set(t.id, t);
    const [official, supplement] = await Promise.all([
      getJSON('data/official/accounts_2027.json'),
      getJSON('data/accounts_supplement.json').catch(() => null),
    ]);
    S.index = buildAccountIndex(official, supplement);
  } catch (e) {
    renderError(e);
    return;
  }
  navigator.storage?.persist?.().catch(() => {});
  $app.addEventListener('focusout', formatAmountOnBlur);
  window.addEventListener('hashchange', route);
  await route();
  registerServiceWorker();
}

boot();
