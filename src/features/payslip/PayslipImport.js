/**
 * features/payslip/PayslipImport.js
 * 給与明細の確認・記録・取り込み履歴（PCの kyuyo_reader が読んだ明細を使う）
 * - コードの中身は「項目名・金額・日付」だけ（名前や職員番号は入っていない）
 * - 出入金には手取り（差引支給額）を収入として1件だけ記録する（税金・保険料は支出にしない）
 * - 控除の内訳は取り込み履歴に残し、年ごとの合計（所得税・社会保険など）を出す
 * - 給与天引きの借入返済は、返済管理の借入に充てられる（支出としては記録しない）
 * - PC連携（PcLink.js）から届いた明細は、この画面で確認して記録する
 * - 取り込み履歴は PC連携画面の「取り込んだ給与明細」から開く。コードでの取り込みは予備
 */

import {
  records, saveRecords, setRecords,
  payslips, savePayslips, setPayslips,
  debts, saveDebts, tabVisibility,
} from "../../store.js";
import { todayStr } from "../../utils/calendar.js";
import { escapeHtml } from "../../utils/html.js";
import { showToast } from "../../components/Modal.js";
import { goBack } from "../../components/Navigation.js";
import { splitPayment } from "../debt/debtCalc.js";

const APP_ID      = "kakeibo-payslip";
const CODE_PREFIX = "KKB1.";
const MAP_KEY     = "payslipMap";
const INCOME_CAT  = "income/給与";
const REPAY_CAT   = "cash/借入返済";

let _onChanged = () => {};
let _resolvedHook = null;  // PCから届いた明細を記録／見送りしたときに呼ぶ（PcLink.js が登録）
let draft = null;          // 取り込み途中のデータ

const yen = n => (n < 0 ? "-¥" : "¥") + Math.abs(Math.round(Number(n) || 0)).toLocaleString();

// ===================================
// コード／ファイルの読み込み
// ===================================
export function decodePayslip(text) {
  const t = String(text || "").trim();
  let json;
  if (t.startsWith(CODE_PREFIX)) {
    let b64 = t.slice(CODE_PREFIX.length).replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    let bin;
    try { bin = atob(b64); } catch { throw new Error("コードが途中で切れているようです。最初から最後まで全部コピーしてください。"); }
    json = new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  } else if (t.startsWith("{")) {
    json = t;
  } else {
    throw new Error("「KKB1.」で始まるコードを貼り付けてください。");
  }
  let obj;
  try { obj = JSON.parse(json); } catch { throw new Error("コードが壊れているようです。もう一度コピーしてください。"); }
  return normalizePayslip(obj);
}

/** 明細データ（オブジェクト）の中身をチェックしてそろえる（PC連携からも使う） */
export function normalizePayslip(obj) {
  if (!obj || obj.app !== APP_ID || !Array.isArray(obj.items)) throw new Error("給与明細のデータではありません。");
  if (obj.v > 1) throw new Error("新しい形式のコードです。アプリを更新してください。");

  const items = obj.items
    .filter(it => typeof it.name === "string" && Number.isFinite(Number(it.amount)))
    .map(it => ({
      name:   it.name.slice(0, 40),
      amount: Math.round(Number(it.amount)),
      sec:    ["pay", "ded"].includes(it.sec) ? it.sec : "unk",
    }));
  const totals = {};
  ["gross", "ded", "net"].forEach(k => {
    if (Number.isFinite(Number(obj.totals?.[k]))) totals[k] = Math.round(Number(obj.totals[k]));
  });
  const okDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  const okYm   = s => typeof s === "string" && /^\d{4}-\d{2}$/.test(s) ? s : null;
  return {
    kind:    obj.kind === "bonus" ? "bonus" : "salary",
    payDate: okDate(obj.payDate),
    month:   okYm(obj.month),
    items,
    totals,
  };
}

// ===================================
// 控除項目のカテゴリ（覚えたもの → 項目名から推測）
// ===================================
function loadMap() {
  try { return JSON.parse(localStorage.getItem(MAP_KEY)) || {}; } catch { return {}; }
}

function guessDeductionCategory(name) {
  const map = loadMap();
  if (map[name]) {
    // 覚えていた借入が削除されていたら使わない
    if (!map[name].startsWith("debt:") || debts.some(d => "debt:" + d.id === map[name])) return map[name];
  }
  if (/所得税|住民税|市民税|県民税|町民税|村民税|都民税|府民税|道民税/.test(name)) return "tax/所得税・住民税";
  if (/雇用保険/.test(name))                    return "tax/その他税・社会保障";
  if (/生命|団体保険|団体生命|医療保険|傷害/.test(name)) return "insurance/生命保険";
  if (/健康|健保|介護|短期/.test(name))          return "tax/健康保険";
  if (/年金|厚生|長期|退職/.test(name))          return "tax/年金保険料";
  if (/財形|貯蓄|積立/.test(name))               return "skip";   // 貯金なので支出にしない
  if (/貸付|返済|ローン/.test(name))             return REPAY_CAT;
  return "tax/その他税・社会保障";
}

// ===================================
// 画面
// ===================================
export function renderPayslipView() {
  const view = document.getElementById("payslipView");
  if (!view) return;
  view.innerHTML = "";
  if (draft) { view.appendChild(buildPreview()); return; }   // 確認画面
  view.appendChild(buildConvertNotice());                     // 取り込み履歴
  view.appendChild(buildHistory());
  view.appendChild(buildInputCard());                         // 予備：コードで取り込む
}

function buildInputCard() {
  const card = document.createElement("div");
  card.className = "data-card";
  card.innerHTML = `
    <details class="payslip-code-box">
      <summary>コードで取り込む（PCにつながらないとき）</summary>
      <p class="data-desc">PCで kyuyo_reader.bat に給与明細のPDFをドラッグすると、コードがコピーされます。それをスマホに送って、ここに貼り付けてください。</p>
      <textarea id="payslipCode" class="payslip-code" placeholder="KKB1. で始まるコードを貼り付け" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
      <button class="btn-primary" id="payslipReadBtn">読み込む</button>
      <button class="btn-blue" id="payslipFileBtn">ファイルから読み込む</button>
      <input type="file" id="payslipFile" accept=".json,application/json" style="display:none">
      <p class="data-note">※ コードの中身は項目名・金額・日付だけです。名前や職員番号は入っていません。</p>
    </details>
  `;
  const area = card.querySelector("#payslipCode");
  const read = text => {
    try {
      startDraft(decodePayslip(text));
    } catch (e) {
      alert(e.message);
    }
  };
  card.querySelector("#payslipReadBtn").addEventListener("click", () => read(area.value));
  // 貼り付けたらそのまま読み込む
  area.addEventListener("input", () => {
    if (area.value.trim().startsWith(CODE_PREFIX) && area.value.trim().length > 40) read(area.value);
  });
  const fileIn = card.querySelector("#payslipFile");
  card.querySelector("#payslipFileBtn").addEventListener("click", () => fileIn.click());
  fileIn.addEventListener("change", async e => {
    const f = e.target.files[0];
    fileIn.value = "";
    if (f) read(await f.text());
  });
  return card;
}

function makeDraft(data, source = null) {
  return {
    ...data,
    source,   // { type: "pc", id } … PC連携から届いたもの
    date: data.payDate || todayStr(),
    items: data.items.map(it => ({
      ...it,
      // 種類が分からない項目はいったん控除にしておく（画面で切り替えられる）
      sec: it.sec === "unk" ? "ded" : it.sec,
      unknown: it.sec === "unk",
      cat: it.sec === "pay" ? null : guessDeductionCategory(it.name),
    })),
  };
}

function startDraft(data) {
  draft = makeDraft(data);
  renderPayslipView();
}

/** PC連携から届いた明細を確認画面に出す（画面の切り替えは呼び出し側） */
export function openPayslipFromPc(data, sourceId) {
  draft = makeDraft(data, { type: "pc", id: sourceId });
}

/** PCから届いた明細を記録・見送りしたときの通知先を登録 */
export function onPayslipResolved(fn) {
  _resolvedHook = fn;
}

// ===================================
// 確認画面
// ===================================
function sums(d = draft) {
  const pay = d.items.filter(i => i.sec === "pay").reduce((s, i) => s + i.amount, 0);
  const ded = d.items.filter(i => i.sec === "ded").reduce((s, i) => s + i.amount, 0);
  const gross = d.totals.gross ?? pay;
  const dedT  = d.totals.ded ?? ded;
  const net   = d.totals.net ?? (gross - dedT);
  return { pay, ded, gross, dedT, net };
}

function titleOf(d) {
  const ym = (d.month || d.date || "").slice(0, 7);
  const m = ym ? Number(ym.slice(5, 7)) : "";
  return d.kind === "bonus" ? `${m}月 賞与` : `${m}月分給与`;
}

/** 給与天引きの返済を、返済管理の借入に充てられる項目か */
function canApplyDebt(item) {
  if (item.sec !== "ded" || !tabVisibility.debt || !debts.some(d => d.balance > 0)) return false;
  return (item.cat || "").startsWith("debt:") || /貸付|返済|ローン/.test(item.name);
}

function debtOptionsHtml(selected) {
  let html = `<option value="">返済管理には入れない</option>`;
  debts.filter(d => d.balance > 0).forEach(d => {
    const v = "debt:" + d.id;
    html += `<option value="${escapeHtml(v)}"${v === selected ? " selected" : ""}>📉 ${escapeHtml(d.name)} の返済に充てる</option>`;
  });
  return html;
}

/** 内訳を開いて見てもらったほうがいい明細か（合計が合わない・種類が分からない項目・借入に充てられる項目） */
function needsReview(d) {
  const s = sums(d);
  const off = (expect, actual) => expect != null && expect !== actual;
  return off(d.totals.gross, s.pay) || off(d.totals.ded, s.ded) || off(d.totals.net, s.gross - s.dedT)
    || d.items.some(i => i.unknown || canApplyDebt(i));
}

function buildPreview() {
  const card = document.createElement("div");
  card.className = "data-card payslip-preview";
  const fromPc = draft.source?.type === "pc";
  card.innerHTML = `
    ${fromPc ? '<div class="payslip-from-pc">💻 PCから届いた明細です</div>' : ""}
    <div class="payslip-head">
      <div class="data-card-title">${escapeHtml(titleOf(draft))}</div>
      <button class="payslip-cancel" id="payslipCancel">${fromPc ? "あとで" : "やり直す"}</button>
    </div>
    <label class="field-label">支給日（記録する日付）</label>
    <input type="date" id="payslipDate">
    <div class="payslip-checks" id="payslipChecks"></div>
    <p class="field-hint">手取り（差引支給額）を収入として記録します。税金や保険料は記録しません。</p>
    <details class="payslip-detail" id="payslipDetail"${needsReview(draft) ? " open" : ""}>
      <summary>内訳を見る・直す（${draft.items.length}項目）</summary>
      <div id="payslipItems"></div>
    </details>
    <button class="btn-primary" id="payslipSave">出入金に記録する</button>
    ${fromPc ? '<button class="btn-danger" id="payslipSkip">この明細は取り込まない</button>' : ""}
  `;
  card.querySelector("#payslipDate").value = draft.date;
  card.querySelector("#payslipDate").addEventListener("change", e => { draft.date = e.target.value; });
  card.querySelector("#payslipCancel").addEventListener("click", () => {
    draft = null;
    if (fromPc) goBack();          // 「あとで」：受け取り待ちのまま前の画面へ
    else renderPayslipView();      // 「やり直す」：貼り付けからやり直す
  });

  const itemsEl  = card.querySelector("#payslipItems");
  const checksEl = card.querySelector("#payslipChecks");

  function renderChecks() {
    const s = sums();
    const row = (label, shown, expect, actual) => {
      const ok = expect == null || expect === actual;
      const note = expect == null ? "<small>（明細に合計欄なし）</small>"
        : ok ? '<span class="payslip-ok">✓</span>'
             : `<span class="payslip-ng">⚠ 項目の合計と ${yen(actual - expect)} ずれています</span>`;
      return `<div class="payslip-check-row"><span>${label}</span><b>${yen(shown)}</b>${note}</div>`;
    };
    checksEl.innerHTML =
      row("総支給額", s.gross, draft.totals.gross, s.pay) +
      row("控除合計", s.dedT,  draft.totals.ded,   s.ded) +
      row("差引支給額（手取り）", s.net, draft.totals.net, s.gross - s.dedT);
  }

  function renderItems() {
    itemsEl.innerHTML = "";
    [["pay", "支給"], ["ded", "控除"]].forEach(([sec, label]) => {
      const list = draft.items.filter(i => i.sec === sec);
      const head = document.createElement("div");
      head.className = "payslip-sec-head";
      head.textContent = label;
      itemsEl.appendChild(head);
      if (list.length === 0) {
        const p = document.createElement("div");
        p.className = "payslip-empty";
        p.textContent = "なし";
        itemsEl.appendChild(p);
      }
      list.forEach(item => itemsEl.appendChild(buildItemRow(item)));
    });
  }

  function buildItemRow(item) {
    const row = document.createElement("div");
    row.className = "payslip-item" + (item.unknown ? " is-unknown" : "");
    row.innerHTML = `
      <div class="payslip-item-top">
        <span class="payslip-item-name">${escapeHtml(item.name)}${item.unknown ? '<small>種類を確認</small>' : ""}</span>
        <input type="number" inputmode="numeric" class="payslip-amount">
      </div>
    `;
    const amountIn = row.querySelector(".payslip-amount");
    amountIn.value = item.amount;
    amountIn.addEventListener("input", () => {
      item.amount = Math.round(Number(amountIn.value) || 0);
      renderChecks();
    });

    // 種類が分からない項目：支給／控除の切り替え
    if (item.unknown) {
      const sw = document.createElement("div");
      sw.className = "payslip-sec-switch";
      sw.innerHTML = `
        <button data-sec="pay" class="${item.sec === "pay" ? "active" : ""}">支給</button>
        <button data-sec="ded" class="${item.sec === "ded" ? "active" : ""}">控除</button>`;
      sw.addEventListener("click", e => {
        const b = e.target.closest("button");
        if (!b) return;
        item.sec = b.dataset.sec;
        if (item.sec === "ded" && !item.cat) item.cat = guessDeductionCategory(item.name);
        renderItems();
        renderChecks();
      });
      row.appendChild(sw);
    }

    // 給与天引きの返済 → 返済管理の借入に充てる（返済管理を使っているときだけ）
    if (canApplyDebt(item)) {
      const sel = document.createElement("select");
      sel.className = "payslip-cat";
      sel.innerHTML = debtOptionsHtml(item.cat);
      sel.value = (item.cat || "").startsWith("debt:") ? item.cat : "";
      sel.addEventListener("change", () => {
        if (sel.value) { item.cat = sel.value; return; }
        const g = guessDeductionCategory(item.name);
        item.cat = g.startsWith("debt:") ? REPAY_CAT : g;
      });
      row.appendChild(sel);
    }
    return row;
  }

  renderItems();
  renderChecks();
  card.querySelector("#payslipSave").addEventListener("click", saveDraft);
  card.querySelector("#payslipSkip")?.addEventListener("click", () => {
    if (!confirm("この明細を取り込まずに、PCの受け取り待ちから外しますか？")) return;
    const src = draft.source;
    draft = null;
    _resolvedHook?.(src, "skipped");
    showToast("取り込みを見送りました");
    goBack();
  });
  return card;
}

// ===================================
// 保存
// ===================================
/**
 * 下書きを出入金に記録する（手取りを収入として1件）
 * @param {object} d - 下書き
 * @param {boolean} interactive - true：画面から（取り直しの確認を出す）／false：自動（同じ月があれば何もしない）
 * @returns {{status:"saved"|"exists"|"cancelled"|"empty", title:string, count:number}}
 */
function saveCore(d, interactive) {
  const s = sums(d);
  const id = `${d.kind}-${d.date.slice(0, 7)}`;
  const title = titleOf({ ...d, month: d.month || d.date.slice(0, 7) });
  if (s.net <= 0) return { status: "empty", title, count: 0 };
  const prev = payslips.find(p => p.id === id);
  let prevApplied = [];
  if (prev) {
    if (!interactive) return { status: "exists", title, count: 0 };
    if (!confirm(`「${title}」はすでに取り込み済みです。\n前回の記録を消して、取り込み直しますか？`)) {
      return { status: "cancelled", title, count: 0 };
    }
    prevApplied = prev.debtApplied || [];
    setRecords(records.filter(r => r.payslipId !== id));
    setPayslips(payslips.filter(p => p.id !== id));
  }

  const date = d.date;
  const debtApplied = [...prevApplied];
  const map = loadMap();
  // 出入金には手取りだけ（税金・保険料などの控除は支出にしない）
  const newRecords = [{ date, amount: s.net, type: "income", category: INCOME_CAT, title, payslipId: id }];

  d.items.filter(i => i.sec === "ded").forEach(item => {
    const cat = item.cat || "tax/その他税・社会保障";
    map[item.name] = cat;  // 次回のために覚える（年間の合計の分類にも使う）
    if (!cat.startsWith("debt:")) return;
    // 給与天引きの返済 → 返済管理の残高を減らす（取り直しのときは二重に減らさない）
    const debt = debts.find(x => "debt:" + x.id === cat);
    if (debt && !prevApplied.some(a => a.debtId === debt.id)) {
      const sp = splitPayment(debt, item.amount);
      debt.balance = sp.newBalance;
      debt.payments = debt.payments || [];
      debt.payments.push({ date, amount: item.amount, interest: sp.interest, principal: sp.principal });
      debt.lastPaidYm = date.slice(0, 7);
      debtApplied.push({ debtId: debt.id, amount: item.amount });
    }
  });

  records.push(...newRecords);
  saveRecords();
  if (debtApplied.length > prevApplied.length) saveDebts();
  localStorage.setItem(MAP_KEY, JSON.stringify(map));

  const sumByCat = c => d.items.filter(i => i.sec === "ded" && i.cat === c).reduce((t, i) => t + i.amount, 0);
  payslips.push({
    id, kind: d.kind, date, title,
    mode: "net",
    gross: s.gross, ded: s.dedT, net: s.net,
    tax:    sumByCat("tax/所得税・住民税"),
    social: sumByCat("tax/健康保険") + sumByCat("tax/年金保険料"),
    items: d.items.map(i => ({ name: i.name, amount: i.amount, sec: i.sec, cat: i.cat || null })),
    debtApplied,
    source: d.source?.type || "code",
    importedAt: new Date().toISOString(),
  });
  payslips.sort((a, b) => b.date.localeCompare(a.date));
  savePayslips();
  return { status: "saved", title, count: newRecords.length };
}

/** 画面の「出入金に記録する」 */
function saveDraft() {
  if (!draft.date) { alert("支給日を入力してください"); return; }
  if (sums().net <= 0) { alert("手取り（差引支給額）が0円です。内訳の金額を確認してください。"); return; }
  const src = draft.source;
  const result = saveCore(draft, true);
  if (result.status !== "saved") return;
  draft = null;
  renderPayslipView();
  _onChanged();
  _resolvedHook?.(src, "saved");
  showToast(`${result.title}を記録しました`);
}

/**
 * 確認なしで記録する（PC連携の「確認せずに記録」）
 * 手取りを収入として記録。借入への充当は前回選んだもの（覚えているもの）を使う。
 * 同じ月の明細がすでにあるとき・手取りが0円のときは何もしない。
 */
export function autoRecordPayslip(data) {
  const d = makeDraft(data);
  // 種類が分からない項目は、合計が合う側（なければ控除）として扱う
  const result = saveCore(d, false);
  if (result.status === "saved") _onChanged();
  return result;
}

// ===================================
// 取り込んだ明細（年ごとの合計）
// ===================================
function buildHistory() {
  const wrap = document.createElement("div");
  if (payslips.length === 0) {
    wrap.className = "data-card";
    wrap.innerHTML = `<div class="data-card-title">取り込んだ給与明細</div>
      <p class="data-desc">まだありません。PCの「給与明細を入れる」フォルダにPDFを入れると、ここに貯まっていきます。</p>`;
    return wrap;
  }

  const years = [...new Set(payslips.map(p => p.date.slice(0, 4)))].sort().reverse();
  years.forEach(y => {
    const list = payslips.filter(p => p.date.startsWith(y));
    const total = k => list.reduce((s, p) => s + (p[k] || 0), 0);
    const card = document.createElement("div");
    card.className = "data-card payslip-year";
    card.innerHTML = `
      <div class="data-card-title">${y}年の給与・賞与</div>
      <div class="payslip-year-grid">
        <div><span>総支給</span><b>${yen(total("gross"))}</b></div>
        <div><span>手取り</span><b>${yen(total("net"))}</b></div>
        <div><span>所得税・住民税</span><b>${yen(total("tax"))}</b></div>
        <div><span>社会保険（健康・年金）</span><b>${yen(total("social"))}</b></div>
      </div>
    `;
    list.forEach(p => {
      const row = document.createElement("div");
      row.className = "payslip-hist-row";
      row.innerHTML = `
        <span class="payslip-hist-date">${Number(p.date.slice(5, 7))}/${Number(p.date.slice(8, 10))}</span>
        <span class="payslip-hist-title">${escapeHtml(p.title)}</span>
        <span class="payslip-hist-net">手取り ${yen(p.net)}</span>
        <button class="payslip-hist-del" aria-label="削除">🗑️</button>
      `;
      row.querySelector(".payslip-hist-del").addEventListener("click", () => {
        const msg = `「${p.title}」の取り込みを取り消しますか？\nこの明細から記録した出入金も削除されます。`
          + (p.debtApplied?.length ? "\n（返済管理の残高は元に戻りません）" : "");
        if (!confirm(msg)) return;
        setRecords(records.filter(r => r.payslipId !== p.id));
        saveRecords();
        setPayslips(payslips.filter(x => x !== p));
        savePayslips();
        renderPayslipView();
        _onChanged();
        showToast("取り消しました");
      });
      card.appendChild(row);
    });
    wrap.appendChild(card);
  });
  return wrap;
}

// ===================================
// 以前「内訳ごと」で記録した明細を、収入（手取り）だけの記録に直す
// ===================================
function buildConvertNotice() {
  const wrap = document.createElement("div");
  const olds = payslips.filter(p => p.mode !== "net");
  if (olds.length === 0) return wrap;
  wrap.className = "data-card payslip-convert";
  wrap.innerHTML = `
    <p class="data-desc">税金・保険料などを支出として記録した明細が <b>${olds.length}件</b> あります。収入（手取り）だけの記録に直せます。</p>
    <button class="btn-primary" id="payslipToNet">収入だけに直す</button>
  `;
  wrap.querySelector("#payslipToNet").addEventListener("click", () => {
    const list = olds.map(p => "・" + p.title).join("\n");
    if (!confirm(`${list}\n\n税金・保険料などの支出の記録を消して、収入を手取りの金額にします。よろしいですか？`)) return;
    convertToNetOnly(olds);
    renderPayslipView();
    _onChanged();
    showToast("収入だけの記録に直しました");
  });
  return wrap;
}

/** 控除の支出を消し、収入を手取りの金額にする（返済管理への充当はそのまま） */
export function convertToNetOnly(list) {
  list.forEach(p => {
    setRecords(records.filter(r => !(r.payslipId === p.id && r.type === "expense")));
    const inc = records.find(r => r.payslipId === p.id && r.type === "income");
    if (inc) { inc.amount = p.net; inc.title = p.title; }
    else records.push({ date: p.date, amount: p.net, type: "income", category: INCOME_CAT, title: p.title, payslipId: p.id });
    p.mode = "net";
  });
  saveRecords();
  savePayslips();
}

// ===================================
// 初期化
// ===================================
export function initPayslipEvents(onChanged) {
  _onChanged = onChanged || (() => {});
}
