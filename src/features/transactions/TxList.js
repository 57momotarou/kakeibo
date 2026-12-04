/**
 * features/transactions/TxList.js
 * 出入金リストの描画・検索
 */

import { records, childCategories } from "../../store.js";
import { displayCategory, parseCategoryField, getParentIcon, getParentColor, getParentName } from "../../utils/category.js";
import { WEEKDAY_NAMES } from "../../utils/calendar.js";
import { escapeHtml } from "../../utils/html.js";

// 検索キーワード
let searchQuery = "";

/**
 * カテゴリの大分類アイコンHTML（円形背景つき）を生成
 */
function buildIconEl(record) {
  const { parentId, childName } = parseCategoryField(record.category, childCategories);
  const icon  = getParentIcon(parentId);
  const color = getParentColor(parentId);

  const el = document.createElement("span");
  el.className = "mf-cat-icon";

  // 小分類名または大分類が「未分類」の場合は枠線のみ
  const isUnclassified = parentId === "unclassified" || childName === "未分類";

  if (!isUnclassified && color) {
    el.style.background = color;
    el.textContent = icon;
  } else {
    el.classList.add("mf-cat-icon--outline");
    el.textContent = "?";
  }
  return el;
}

/**
 * レコードを日付グループに変換（新しい順）
 * 同じ日付の中は「後から追加したものが上」
 */
function groupByDate(recs) {
  const order = new Map(records.map((r, i) => [r, i]));
  const sorted = [...recs].sort((a, b) => {
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return (order.get(b) ?? 0) - (order.get(a) ?? 0);
  });
  const groups = [];
  sorted.forEach(record => {
    const last = groups[groups.length - 1];
    if (last && last.date === record.date) last.records.push(record);
    else groups.push({ date: record.date, records: [record] });
  });
  return groups;
}

/**
 * 日付グループをDOMに追加（共通）
 */
export function appendGroupsToEl(container, groups, onClickRecord) {
  groups.forEach(group => {
    const d = new Date(group.date + "T00:00:00");
    const weekDay = WEEKDAY_NAMES[d.getDay()];
    const dateHeader = document.createElement("div");
    dateHeader.className = "list-date-header";
    dateHeader.textContent = `${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日（${weekDay}）`;
    container.appendChild(dateHeader);

    group.records.forEach(record => {
      const row = document.createElement("div");
      row.className = "mf-record-row";
      const isExpense = record.type === "expense";
      const catLabel  = displayCategory(record.category, childCategories);

      // アイコン
      const iconEl = buildIconEl(record);

      // 左側テキスト
      const leftEl = document.createElement("div");
      leftEl.className = "mf-row-left";
      leftEl.innerHTML = `
        <span class="mf-title">${escapeHtml(record.title || catLabel)}</span>
      `;

      // 金額
      const amountEl = document.createElement("span");
      amountEl.className = `mf-amount ${isExpense ? "mf-amount-expense" : "mf-amount-income"}`;
      amountEl.textContent = `${isExpense ? "-" : "+"}¥${record.amount.toLocaleString()}`;

      row.appendChild(iconEl);
      row.appendChild(leftEl);
      row.appendChild(amountEl);

      row.addEventListener("click", () => onClickRecord(record));
      container.appendChild(row);
    });
  });
}

/**
 * 検索に一致するか
 * - タイトル・小分類名・大分類名に含まれる
 * - 数字だけなら金額の一致も見る（「1500」「¥1,500」どちらでも可）
 */
function matches(record, q) {
  const lower = q.toLowerCase();
  const { parentId, childName } = parseCategoryField(record.category, childCategories);
  const text = [record.title, childName, getParentName(parentId), record.date].join(" ").toLowerCase();
  if (text.includes(lower)) return true;
  const digits = q.replace(/[¥￥,，円\s]/g, "");
  return /^\d+$/.test(digits) && record.amount === Number(digits);
}

/**
 * 出入金タブのリスト全体を描画
 */
export function renderTxList(onClickRecord) {
  const list = document.getElementById("list");
  list.innerHTML = "";

  if (records.length === 0) {
    const empty = document.createElement("p");
    empty.style.cssText = "text-align:center;color:#aaa;font-size:14px;margin-top:60px;";
    empty.textContent = "記録がありません";
    list.appendChild(empty);
    return;
  }

  const q = searchQuery.trim();
  const target = q ? records.filter(r => matches(r, q)) : records;

  if (q) {
    let inc = 0, exp = 0;
    target.forEach(r => (r.type === "income" ? (inc += r.amount) : (exp += r.amount)));
    const info = document.createElement("div");
    info.className = "tx-search-info";
    info.textContent = target.length === 0
      ? `「${q}」に一致する記録はありません`
      : `${target.length}件　支出 ¥${exp.toLocaleString()}　収入 ¥${inc.toLocaleString()}`;
    list.appendChild(info);
    if (target.length === 0) return;
  }

  appendGroupsToEl(list, groupByDate(target), onClickRecord);
}

/**
 * 検索ボックスの初期化
 */
export function initTxSearch(onClickRecord) {
  const input = document.getElementById("txSearch");
  if (!input) return;
  input.addEventListener("input", () => {
    searchQuery = input.value;
    renderTxList(onClickRecord);
  });
}
