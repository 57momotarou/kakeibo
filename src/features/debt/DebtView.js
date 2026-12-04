/**
 * features/debt/DebtView.js
 * 借入・返済管理（個人用。設定 → 表示/非表示 で「返済」タブをONにすると使える）
 * - 借入先ごとの残高・金利・毎月の返済額・返済日を管理
 * - 完済予定・利息の見込みを計算
 * - 繰上げ返済シミュレーション（今のまま／雪崩式／雪だるま式）
 * データは debts（localStorage）にだけ保存され、外部には送信しない
 */

import { debts, saveDebts, setDebts, records, saveRecords, accounts, newId } from "../../store.js";
import { todayStr, currentYm, addMonths, daysInMonth } from "../../utils/calendar.js";
import { escapeHtml } from "../../utils/html.js";
import { openSheet, showToast } from "../../components/Modal.js";
import {
  DEBT_KINDS, kindOf, monthlyInterest, rateWarning,
  simulateOne, simulatePlan, splitPayment,
} from "./debtCalc.js";

// 返済を出入金に記録するときのカテゴリ
const REPAY_CATEGORY = "cash/借入返済";

let _onChanged = () => {};

// ===================================
// 表示用ヘルパー
// ===================================
const yen = n => "¥" + Math.round(Number(n) || 0).toLocaleString();

function payoffLabel(months) {
  const ym = addMonths(currentYm(), months);
  const [y, m] = ym.split("-").map(Number);
  return `${y}年${m}月ごろ`;
}

function durationLabel(months) {
  if (!isFinite(months)) return "完済できません";
  if (months <= 0) return "完済";
  const y = Math.floor(months / 12), m = months % 12;
  return (y ? `${y}年` : "") + (m ? `${m}か月` : "");
}

function el(tag, className, html) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (html != null) e.innerHTML = html;
  return e;
}

// ===================================
// 画面全体
// ===================================
export function renderDebtView() {
  const view = document.getElementById("debtView");
  if (!view) return;
  view.innerHTML = "";

  if (debts.length === 0) {
    view.appendChild(buildEmpty());
  } else {
    view.appendChild(buildSummary());
    const schedule = buildSchedule();
    if (schedule) view.appendChild(schedule);
    view.appendChild(buildList());
    if (debts.some(d => d.balance > 0)) view.appendChild(buildSimulator());
  }
  view.appendChild(buildHelpCard());
}

// ===================================
// はじめての人向け
// ===================================
function buildEmpty() {
  const card = el("div", "debt-card debt-empty", `
    <div class="debt-empty-title">借入・返済をまとめて管理</div>
    <p>カードローン・リボ払い・奨学金などを登録すると、</p>
    <ul>
      <li>全部でいくら残っているか</li>
      <li>毎月いくら<strong>利息</strong>を払っているか</li>
      <li>このままだと<strong>いつ完済</strong>できるか</li>
      <li><strong>どれから返すと得か</strong></li>
    </ul>
    <p>がひと目でわかります。</p>
  `);
  const btn = el("button", "btn-primary", "＋ 借入先を追加");
  btn.addEventListener("click", () => openDebtSheet(null));
  card.appendChild(btn);
  card.appendChild(el("p", "debt-note", "この画面のデータはこの端末の中だけに保存され、外部には送信されません。"));
  return card;
}

// ===================================
// サマリー
// ===================================
function buildSummary() {
  const active   = debts.filter(d => d.balance > 0);
  const total    = active.reduce((s, d) => s + Number(d.balance), 0);
  const monthly  = active.reduce((s, d) => s + Number(d.payment), 0);
  const interest = active.reduce((s, d) => s + monthlyInterest(d), 0);
  const plan     = simulatePlan(debts, { strategy: "none" });
  const ratio    = monthly > 0 ? Math.min(interest / monthly, 1) : 0;

  const card = el("div", "debt-card debt-summary", `
    <div class="debt-summary-label">借入残高の合計</div>
    <div class="debt-summary-total">${yen(total)}</div>
    <div class="debt-ratio">
      <div class="debt-ratio-bar"><div style="width:${(ratio * 100).toFixed(1)}%"></div></div>
      <div class="debt-ratio-text">${interest >= monthly
        ? `毎月の返済 ${yen(monthly)} より、<b>利息（約${yen(interest)}）のほうが多い</b>状態です`
        : `毎月の返済 ${yen(monthly)} のうち、<b>利息が約${yen(interest)}</b>（${Math.round(ratio * 100)}%）`}</div>
    </div>
    <div class="debt-summary-grid">
      <div><span>完済予定</span><b>${plan.ok ? payoffLabel(plan.months) : "このままでは完済できません"}</b></div>
      <div><span>これから払う利息（見込み）</span><b class="${plan.ok ? "" : "debt-red"}">${plan.ok ? yen(plan.interest) : "—"}</b></div>
    </div>
  `);

  const stuck = active.filter(d => !simulateOne(d).ok);
  if (stuck.length) {
    card.appendChild(el("div", "debt-warn",
      `⚠️ <b>${stuck.map(d => escapeHtml(d.name)).join("・")}</b> は毎月の返済額が利息以下のため、返しても残高が減りません。返済額を増やすか、早めに相談窓口へ。`));
  }
  return card;
}

// ===================================
// 今月の返済予定
// ===================================
function buildSchedule() {
  const curYm = currentYm();
  const today = Number(todayStr().slice(8, 10));
  const items = debts
    .filter(d => d.balance > 0 && d.payment > 0)
    .sort((a, b) => a.payDay - b.payDay);
  if (items.length === 0) return null;

  const [, m] = curYm.split("-").map(Number);
  const total = items.reduce((s, d) => s + Number(d.payment), 0);
  const card = el("div", "debt-card");
  card.appendChild(el("div", "debt-card-head", `<span>${m}月の返済予定</span><span class="debt-card-head-sub">合計 ${yen(total)}</span>`));

  items.forEach(d => {
    const day     = Math.min(d.payDay, daysInMonth(curYm));
    const done    = d.lastPaidYm === curYm;
    const overdue = !done && day < today;
    const row = el("div", "debt-sched-row" + (done ? " is-done" : ""));
    row.appendChild(el("span", "debt-sched-day" + (overdue ? " debt-red" : day === today && !done ? " is-today" : ""),
      day === today && !done ? "今日" : `${day}日`));
    row.appendChild(el("span", "debt-sched-name", `${kindOf(d.kind).icon} ${escapeHtml(d.name)}`));
    row.appendChild(el("span", "debt-sched-amt", yen(d.payment)));
    const btn = el("button", "debt-pay-btn" + (done ? " is-done" : ""), done ? "✓ 済" : "返済した");
    btn.addEventListener("click", () => openPaySheet(d));
    row.appendChild(btn);
    card.appendChild(row);
  });
  return card;
}

// ===================================
// 借入先一覧
// ===================================
function buildList() {
  const card = el("div", "debt-card");
  card.appendChild(el("div", "debt-card-head", "<span>借入先</span>"));

  // 完済したものは下へ
  const sorted = [...debts].sort((a, b) => (a.balance > 0 ? 0 : 1) - (b.balance > 0 ? 0 : 1));
  sorted.forEach(d => {
    const kind = kindOf(d.kind);
    const sim  = simulateOne(d);
    const item = el("div", "debt-item" + (d.balance > 0 ? "" : " is-paid"));

    let payoff;
    if (d.balance <= 0)  payoff = `<span class="debt-ok">🎉 完済しました</span>`;
    else if (!sim.ok)    payoff = `<span class="debt-red">返済額が利息以下のため、このままでは完済できません</span>`;
    else                 payoff = `完済まで <b>${durationLabel(sim.months)}</b>（${payoffLabel(sim.months)}）・利息 約${yen(sim.interest)}`;

    const init = Number(d.initialBalance) || 0;
    const paidPct = init > 0 ? Math.max(0, Math.min(1, (init - d.balance) / init)) : 0;

    item.innerHTML = `
      <div class="debt-item-top">
        <span class="debt-item-icon">${kind.icon}</span>
        <div class="debt-item-name">
          <span>${escapeHtml(d.name)}</span>
          <small>${escapeHtml(kind.label)}</small>
        </div>
        <span class="debt-item-bal">${yen(d.balance)}</span>
      </div>
      <div class="debt-item-sub">年利 ${Number(d.rate) || 0}%・毎月 ${yen(d.payment)}・${d.payDay >= 31 ? "月末" : d.payDay + "日"}払い</div>
      ${init > 0 && d.balance > 0 && paidPct > 0 ? `
        <div class="debt-progress"><div style="width:${(paidPct * 100).toFixed(1)}%"></div></div>
        <div class="debt-item-sub">返済済み ${Math.round(paidPct * 100)}%（登録時 ${yen(init)}）</div>` : ""}
      <div class="debt-item-payoff">${payoff}</div>
    `;
    const warn = d.balance > 0 ? rateWarning(d) : null;
    if (warn) item.appendChild(el("div", "debt-warn", "⚠️ " + escapeHtml(warn)));
    item.addEventListener("click", () => openDebtSheet(d));
    card.appendChild(item);
  });

  const add = el("button", "btn-primary debt-add-btn", "＋ 借入先を追加");
  add.addEventListener("click", () => openDebtSheet(null));
  card.appendChild(add);
  card.appendChild(el("p", "debt-note", "※ 利息は月単位の概算です。実際は日割りで計算されるため、明細と少しずれます。ときどき明細の残高に合わせて修正してください。"));
  return card;
}

// ===================================
// 繰上げ返済シミュレーション
// ===================================
function buildSimulator() {
  const savedExtra = localStorage.getItem("debtSimExtra");
  let extra = savedExtra == null ? 10000 : Number(savedExtra);   // 初回は1万円で比較
  if (!Number.isFinite(extra) || extra < 0) extra = 10000;

  const card = el("div", "debt-card");
  card.appendChild(el("div", "debt-card-head", "<span>返済シミュレーション</span>"));
  card.appendChild(el("p", "debt-desc", "毎月の返済に上乗せすると、完済がどれだけ早くなるか比べます。"));

  const inputRow = el("div", "debt-sim-input", `
    <span>毎月あと</span>
    <input type="number" inputmode="numeric" min="0" step="1000" id="debtSimExtra">
    <span>円 多く返すと…</span>
  `);
  card.appendChild(inputRow);
  const input = inputRow.querySelector("input");
  input.value = extra;

  const chips = el("div", "debt-chips");
  [0, 5000, 10000, 30000].forEach(v => {
    const c = el("button", "debt-chip", v === 0 ? "上乗せなし" : "+" + v.toLocaleString());
    c.addEventListener("click", () => { input.value = v; update(); });
    chips.appendChild(c);
  });
  card.appendChild(chips);

  const result = el("div", "debt-sim-result");
  card.appendChild(result);

  card.appendChild(el("div", "debt-note", `
    ・<b>雪崩式</b>：金利が高い借入から集中して返す方法。払う利息がいちばん少なくなります。<br>
    ・<b>雪だるま式</b>：残高が少ない借入から返す方法。1件ずつ早く片付くので続けやすい方法です。<br>
    ・どちらも「完済した借入の返済額を、次の借入に回す」のがポイントです（上乗せなしでも早くなります）。
  `));

  function update() {
    const v = Math.max(0, Number(input.value) || 0);
    localStorage.setItem("debtSimExtra", String(v));
    const base = simulatePlan(debts, { strategy: "none" });
    const ava  = simulatePlan(debts, { strategy: "avalanche", extra: v });
    const snow = simulatePlan(debts, { strategy: "snowball",  extra: v });

    const row = (label, p, isBase) => {
      const when = p.ok ? payoffLabel(p.months) : "完済できません";
      const dur  = p.ok ? durationLabel(p.months) : "";
      let diff = "";
      if (!isBase && p.ok) {
        if (base.ok) {
          const dm = base.months - p.months, di = base.interest - p.interest;
          diff = `<small class="debt-ok">${dm > 0 ? dm + "か月早く・" : ""}利息 ${di > 0 ? "-" + yen(di) : "±0"}</small>`;
        } else {
          diff = `<small class="debt-ok">完済できるようになります</small>`;
        }
      }
      return `<tr>
        <th>${label}</th>
        <td><b>${when}</b><small>${dur}</small></td>
        <td><b class="${p.ok ? "" : "debt-red"}">${p.ok ? yen(p.interest) : "—"}</b>${diff}</td>
      </tr>`;
    };

    const best = !ava.ok ? snow : !snow.ok ? ava : (ava.interest <= snow.interest ? ava : snow);
    const isAva = best === ava;
    const bestName = isAva ? "雪崩式" : "雪だるま式";
    // 上乗せ分・完済して浮いた分を回す優先順（＝何から集中して返すか）
    const priority = debts
      .filter(d => d.balance > 0)
      .sort(isAva ? (a, b) => b.rate - a.rate || a.balance - b.balance
                  : (a, b) => a.balance - b.balance || b.rate - a.rate);
    const doneAt = new Map(best.order.map(o => [o.id, o.month]));
    result.innerHTML = `
      <table class="debt-sim-table">
        <thead><tr><th></th><th>完済</th><th>利息の合計</th></tr></thead>
        <tbody>
          ${row("今のまま", base, true)}
          ${row("雪崩式<br><small>金利が高い順</small>", ava, false)}
          ${row("雪だるま式<br><small>残高が少ない順</small>", snow, false)}
        </tbody>
      </table>
      ${best.ok && priority.length > 1 ? `
        <div class="debt-order">
          <div class="debt-order-title">${bestName}：上乗せ分や完済して浮いた分を回す順番</div>
          <ol>${priority.map(d => `<li>${escapeHtml(d.name)}<small>${isAva ? `年利${Number(d.rate) || 0}%` : `残高${yen(d.balance)}`}・${payoffLabel(doneAt.get(d.id))}に完済</small></li>`).join("")}</ol>
        </div>` : ""}
      ${!ava.ok && !snow.ok ? `<div class="debt-warn">⚠️ この金額では完済できない計算です。上乗せを増やすか、相談窓口で返済計画を見直してもらいましょう。</div>` : ""}
    `;
  }
  input.addEventListener("input", update);
  update();
  return card;
}

// ===================================
// 相談先
// ===================================
function buildHelpCard() {
  return el("div", "debt-card debt-help", `
    <div class="debt-card-head"><span>返済が苦しいときは</span></div>
    <p>ひとりで抱え込まず、早めに無料の相談窓口へ。弁護士・司法書士に依頼して<b>債務整理（任意整理など）</b>をすると、利息の減免や返済額の見直しができる場合があり、依頼すると貸金業者からの取り立ても止まります。</p>
    <a class="debt-help-link" href="tel:0570078374">📞 法テラス（サポートダイヤル）0570-078374</a>
    <a class="debt-help-link" href="tel:188">📞 消費者ホットライン 188（近くの消費生活センターへ）</a>
    <a class="debt-help-link" href="https://www.fsa.go.jp/soudan/" target="_blank" rel="noopener">🔗 金融庁：多重債務の相談窓口</a>
  `);
}

// ===================================
// 借入先の追加・編集
// ===================================
function openDebtSheet(debt) {
  const isEdit = !!debt;
  const { body, close } = openSheet({
    title: isEdit ? "借入先を編集" : "借入先を追加",
    onDelete: isEdit ? (closeSheet) => {
      if (!confirm(`「${debt.name}」を削除しますか？\n（記録済みの出入金は消えません）`)) return;
      setDebts(debts.filter(d => d !== debt));
      saveDebts();
      closeSheet();
      renderDebtView();
    } : null,
  });

  body.innerHTML = `
    <label class="field-label">名前</label>
    <input type="text" id="debtName" placeholder="例：〇〇カード、〇〇ローン">
    <label class="field-label">種類</label>
    <select id="debtKind"></select>
    <label class="field-label">今の残高（円）</label>
    <input type="number" id="debtBalance" inputmode="numeric" placeholder="例：500000">
    <label class="field-label">金利（年率 %）</label>
    <input type="number" id="debtRate" inputmode="decimal" step="0.01" placeholder="例：15.0">
    <p class="field-hint">契約書や会員サイトに「実質年率」として書かれています。無利息なら 0。</p>
    <label class="field-label">毎月の返済額（円）</label>
    <input type="number" id="debtPayment" inputmode="numeric" placeholder="例：15000">
    <label class="field-label">返済日</label>
    <select id="debtPayDay"></select>
    <label class="field-label">メモ（任意）</label>
    <input type="text" id="debtMemo" placeholder="例：引き落とし口座、問い合わせ先など">
    <button class="btn-primary" id="debtSave">保存する</button>
    <div id="debtHistory"></div>
  `;

  const kindSel = body.querySelector("#debtKind");
  DEBT_KINDS.forEach(k => {
    const opt = document.createElement("option");
    opt.value = k.id;
    opt.textContent = `${k.icon} ${k.label}`;
    kindSel.appendChild(opt);
  });
  const daySel = body.querySelector("#debtPayDay");
  for (let d = 1; d <= 31; d++) {
    const opt = document.createElement("option");
    opt.value = d;
    opt.textContent = d === 31 ? "月末（31日）" : `${d}日`;
    daySel.appendChild(opt);
  }

  body.querySelector("#debtName").value    = debt?.name ?? "";
  kindSel.value                            = debt?.kind ?? "loan";
  body.querySelector("#debtBalance").value = debt?.balance ?? "";
  body.querySelector("#debtRate").value    = debt?.rate ?? "";
  body.querySelector("#debtPayment").value = debt?.payment ?? "";
  daySel.value                             = String(debt?.payDay ?? 27);
  body.querySelector("#debtMemo").value    = debt?.memo ?? "";

  // 返済の記録（直近5件）
  if (isEdit && debt.payments?.length) {
    const recent = [...debt.payments].slice(-5).reverse();
    body.querySelector("#debtHistory").innerHTML = `
      <div class="debt-history-title">最近の返済</div>
      ${recent.map(p => `<div class="debt-history-row"><span>${escapeHtml(p.date)}</span><span>${yen(p.amount)}<small>（利息 約${yen(p.interest)}）</small></span></div>`).join("")}
    `;
  }

  body.querySelector("#debtSave").addEventListener("click", () => {
    const name    = body.querySelector("#debtName").value.trim();
    const balance = Number(body.querySelector("#debtBalance").value);
    const rate    = Number(body.querySelector("#debtRate").value || 0);
    const payment = Number(body.querySelector("#debtPayment").value);
    if (!name)                                  { alert("名前を入力してください"); return; }
    if (!Number.isFinite(balance) || balance < 0) { alert("残高を正しく入力してください"); return; }
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) { alert("金利は 0〜100 の数字で入力してください"); return; }
    if (balance > 0 && (!Number.isFinite(payment) || payment <= 0)) { alert("毎月の返済額を入力してください"); return; }

    const values = {
      name,
      kind:    kindSel.value,
      balance: Math.round(balance),
      rate,
      payment: Math.round(payment || 0),
      payDay:  Number(daySel.value),
      memo:    body.querySelector("#debtMemo").value.trim(),
    };

    if (isEdit) {
      Object.assign(debt, values);
      // 追加で借りて残高が増えた場合は「登録時の残高」も更新
      if (values.balance > (Number(debt.initialBalance) || 0)) debt.initialBalance = values.balance;
    } else {
      debts.push({
        id: newId(), ...values,
        initialBalance: values.balance,
        createdAt: todayStr(),
        lastPaidYm: null,
        payments: [],
      });
    }
    saveDebts();
    close();
    renderDebtView();
    showToast("保存しました");
  });
}

// ===================================
// 返済を記録
// ===================================
function openPaySheet(debt) {
  const { body, close } = openSheet({ title: `${debt.name} の返済` });

  body.innerHTML = `
    <label class="field-label">返済した金額（円）</label>
    <input type="number" id="payAmount" inputmode="numeric">
    <label class="field-label">日付</label>
    <input type="date" id="payDate">
    <label class="field-label">支払った口座</label>
    <select id="payAccount"></select>
    <label class="debt-check">
      <input type="checkbox" id="payRecord" checked>
      <span>出入金にも支出として記録する（カテゴリ：借入返済）</span>
    </label>
    <div class="debt-pay-preview" id="payPreview"></div>
    <button class="btn-primary" id="paySave">記録する</button>
  `;

  const amountIn = body.querySelector("#payAmount");
  const dateIn   = body.querySelector("#payDate");
  const accSel   = body.querySelector("#payAccount");
  const preview  = body.querySelector("#payPreview");
  amountIn.value = debt.payment || "";
  dateIn.value   = todayStr();
  accSel.innerHTML = '<option value="">なし</option>';
  accounts.forEach(a => {
    const opt = document.createElement("option");
    opt.value = a.id;
    opt.textContent = a.name;
    accSel.appendChild(opt);
  });

  function updatePreview() {
    const amount = Number(amountIn.value) || 0;
    const s = splitPayment(debt, amount);
    preview.innerHTML = amount > 0
      ? `利息 約${yen(s.interest)} ／ 元本 ${yen(s.principal)}<br>→ 残高 <b>${yen(debt.balance)} → ${yen(s.newBalance)}</b>`
      : "";
  }
  amountIn.addEventListener("input", updatePreview);
  updatePreview();

  body.querySelector("#paySave").addEventListener("click", () => {
    const amount = Math.round(Number(amountIn.value));
    const date   = dateIn.value;
    if (!amount || amount <= 0) { alert("金額を入力してください"); return; }
    if (!date) { alert("日付を入力してください"); return; }

    const s = splitPayment(debt, amount);
    debt.balance = s.newBalance;
    debt.payments = debt.payments || [];
    debt.payments.push({ date, amount, interest: s.interest, principal: s.principal });
    if (debt.payments.length > 120) debt.payments.splice(0, debt.payments.length - 120);
    debt.lastPaidYm = date.slice(0, 7);
    saveDebts();

    if (body.querySelector("#payRecord").checked) {
      records.push({
        date,
        amount,
        type:      "expense",
        category:  REPAY_CATEGORY,
        title:     `${debt.name} 返済`,
        accountId: accSel.value ? Number(accSel.value) : null,
      });
      saveRecords();
    }

    close();
    renderDebtView();
    _onChanged();
    if (debt.balance <= 0)      showToast("🎉 完済です！おつかれさまでした");
    else if (s.principal <= 0)  showToast("今回の返済はすべて利息に充てられた計算です");
    else                        showToast(`記録しました（残高 ${yen(debt.balance)}）`);
  });
}

// ===================================
// 初期化
// ===================================
export function initDebtEvents(onChanged) {
  _onChanged = onChanged || (() => {});
}
