/**
 * features/recurring/Recurring.js
 * くり返し入力（固定費・定期収入）
 * - 家賃・スマホ代・サブスク・給料など、毎月決まった日の収支を登録
 * - アプリを開いたときに、その日を過ぎていれば自動で出入金に記録する
 */

import {
  records, saveRecords,
  recurring, saveRecurring, setRecurring,
  accounts, childCategories, newId,
} from "../../store.js";
import { todayStr, currentYm, addMonths, daysInMonth } from "../../utils/calendar.js";
import { parseCategoryField, makeCategoryField, getParentName, getParentIcon, getParentColor } from "../../utils/category.js";
import { escapeHtml } from "../../utils/html.js";
import { openSheet, showToast } from "../../components/Modal.js";
import { updateParentSelect, updateChildSelect } from "../../components/CategorySelector.js";

let _onChanged = () => {};

// ===================================
// 自動記録（起動時に main.js から呼ぶ）
// @returns {number} 追加した件数
// ===================================
export function applyRecurring() {
  const today = todayStr();
  const curYm = today.slice(0, 7);
  const dd    = Number(today.slice(8, 10));
  let added = 0;

  recurring.forEach(item => {
    if (!item.active) return;
    let ym = item.lastYm ? addMonths(item.lastYm, 1) : item.startYm;
    let guard = 0;
    while (ym && ym <= curYm && guard++ < 120) {
      const day = Math.min(item.day, daysInMonth(ym));   // 31日指定 → 2月は28日など月末に合わせる
      if (ym === curYm && dd < day) break;               // 今月分はまだその日が来ていない
      records.push({
        date:        `${ym}-${String(day).padStart(2, "0")}`,
        amount:      item.amount,
        type:        item.type,
        category:    item.category,
        title:       item.title,
        accountId:   item.accountId ?? null,
        recurringId: item.id,
      });
      item.lastYm = ym;
      added++;
      ym = addMonths(ym, 1);
    }
  });

  if (added > 0) {
    saveRecords();
    saveRecurring();
  }
  return added;
}

// ===================================
// 一覧画面
// ===================================
export function renderRecurringView() {
  const view = document.getElementById("recurringView");
  if (!view) return;
  view.innerHTML = "";

  const desc = document.createElement("p");
  desc.className = "view-desc";
  desc.innerHTML = "家賃・スマホ代・サブスク・給料など、毎月決まった収支を登録しておくと、"
    + "その日を過ぎてからアプリを開いたときに自動で記録します。";
  view.appendChild(desc);

  const ul = document.createElement("ul");
  ul.className = "rec-list";

  if (recurring.length === 0) {
    const empty = document.createElement("li");
    empty.className = "rec-empty";
    empty.textContent = "まだ登録がありません";
    ul.appendChild(empty);
  }

  // 日付順に並べる
  [...recurring].sort((a, b) => a.day - b.day).forEach(item => {
    const li = document.createElement("li");
    li.className = "rec-item" + (item.active ? "" : " rec-item--off");

    const { parentId, childName } = parseCategoryField(item.category, childCategories);
    const icon = document.createElement("span");
    icon.className = "mf-cat-icon";
    const color = getParentColor(parentId);
    if (color) { icon.style.background = color; icon.textContent = getParentIcon(parentId); }
    else       { icon.classList.add("mf-cat-icon--outline"); icon.textContent = "?"; }

    const info = document.createElement("div");
    info.className = "rec-info";
    const dayLabel = item.day >= 31 ? "月末" : item.day + "日";
    info.innerHTML =
      `<span class="rec-title">${escapeHtml(item.title)}</span>` +
      `<span class="rec-sub">毎月${dayLabel}・${escapeHtml(childName || getParentName(parentId))}</span>`;

    const amount = document.createElement("span");
    amount.className = "mf-amount " + (item.type === "income" ? "mf-amount-income" : "mf-amount-expense");
    amount.textContent = (item.type === "income" ? "+" : "-") + "¥" + Number(item.amount).toLocaleString();

    // ON/OFF スイッチ
    const toggle = document.createElement("label");
    toggle.className = "toggle-switch";
    toggle.innerHTML = '<input type="checkbox"><span class="toggle-slider"></span>';
    const cb = toggle.querySelector("input");
    cb.checked = !!item.active;
    toggle.addEventListener("click", e => e.stopPropagation());
    cb.addEventListener("change", () => {
      item.active = cb.checked;
      // 再開したときに、止めていた間の分まで一気に記録しないようにする
      if (item.active) {
        const curYm = currentYm();
        const dd = Number(todayStr().slice(8, 10));
        const dueThisMonth = Math.min(item.day, daysInMonth(curYm)) <= dd;
        item.lastYm = dueThisMonth ? curYm : addMonths(curYm, -1);
      }
      saveRecurring();
      renderRecurringView();
    });

    li.append(icon, info, amount, toggle);
    li.addEventListener("click", () => openRecurringSheet(item));
    ul.appendChild(li);
  });
  view.appendChild(ul);

  const addBtn = document.createElement("button");
  addBtn.className = "btn-primary view-add-btn";
  addBtn.textContent = "＋ くり返しを追加";
  addBtn.addEventListener("click", () => openRecurringSheet(null));
  view.appendChild(addBtn);

  const note = document.createElement("p");
  note.className = "view-note";
  note.textContent = "※ 内容を変更しても、すでに記録された分は変わりません（次回の記録から反映）。";
  view.appendChild(note);
}

// ===================================
// 追加・編集シート
// ===================================
function openRecurringSheet(item) {
  const isEdit = !!item;
  const { body, close } = openSheet({
    title: isEdit ? "くり返しを編集" : "くり返しを追加",
    onDelete: isEdit ? (closeSheet) => {
      if (!confirm(`「${item.title}」を削除しますか？\n（すでに記録された出入金は消えません）`)) return;
      setRecurring(recurring.filter(r => r !== item));
      saveRecurring();
      closeSheet();
      renderRecurringView();
    } : null,
  });

  let type = item?.type || "expense";
  body.innerHTML = `
    <div class="type-toggle">
      <button class="type-toggle-btn" data-value="expense">支出</button>
      <button class="type-toggle-btn" data-value="income">収入</button>
    </div>
    <label class="field-label">タイトル</label>
    <input type="text" id="recTitle" placeholder="例：家賃、スマホ代、給料">
    <label class="field-label">金額</label>
    <input type="number" id="recAmount" inputmode="numeric" placeholder="例：60000">
    <label class="field-label">カテゴリ</label>
    <div class="cat-select-row">
      <select id="recParent" class="cat-select-parent"></select>
      <select id="recChild" class="cat-select-child"></select>
    </div>
    <label class="field-label">口座</label>
    <select id="recAccount"></select>
    <label class="field-label">毎月の日付</label>
    <select id="recDay"></select>
    <button class="btn-primary" id="recSave">保存する</button>
  `;

  const titleIn  = body.querySelector("#recTitle");
  const amountIn = body.querySelector("#recAmount");
  const parentSel = body.querySelector("#recParent");
  const childSel  = body.querySelector("#recChild");
  const accSel    = body.querySelector("#recAccount");
  const daySel    = body.querySelector("#recDay");

  titleIn.value  = item?.title  || "";
  amountIn.value = item?.amount || "";

  for (let d = 1; d <= 31; d++) {
    const opt = document.createElement("option");
    opt.value = d;
    opt.textContent = d === 31 ? "月末（31日）" : `${d}日`;
    daySel.appendChild(opt);
  }
  daySel.value = String(item?.day || 25);

  accSel.innerHTML = '<option value="">なし</option>';
  accounts.forEach(a => {
    const opt = document.createElement("option");
    opt.value = a.id;
    opt.textContent = a.name;
    accSel.appendChild(opt);
  });
  accSel.value = item?.accountId != null ? String(item.accountId) : "";

  function setType(t, keepCategory) {
    type = t;
    body.querySelectorAll(".type-toggle-btn").forEach(b => b.classList.toggle("active", b.dataset.value === t));
    const cur = keepCategory && item ? parseCategoryField(item.category, childCategories)
                                     : { parentId: t === "income" ? "income" : "housing", childName: "" };
    updateParentSelect(parentSel, t, cur.parentId);
    updateChildSelect(childSel, parentSel.value, cur.childName);
  }
  setType(type, true);

  body.querySelector(".type-toggle").addEventListener("click", e => {
    const btn = e.target.closest(".type-toggle-btn");
    if (btn) setType(btn.dataset.value, false);
  });
  parentSel.addEventListener("change", () => updateChildSelect(childSel, parentSel.value, ""));

  body.querySelector("#recSave").addEventListener("click", () => {
    const title  = titleIn.value.trim();
    const amount = Number(amountIn.value);
    const day    = Number(daySel.value);
    if (!amount || amount <= 0) { alert("金額を入力してください"); return; }
    const category  = makeCategoryField(parentSel.value, childSel.value);
    const accountId = accSel.value ? Number(accSel.value) : null;
    const finalTitle = title || childSel.value || getParentName(parentSel.value);

    if (isEdit) {
      Object.assign(item, { title: finalTitle, amount, type, category, accountId, day });
      saveRecurring();
      close();
      renderRecurringView();
      showToast("保存しました");
      return;
    }

    const curYm  = currentYm();
    const dd     = Number(todayStr().slice(8, 10));
    const dueDay = Math.min(day, daysInMonth(curYm));
    const newItem = { id: newId(), title: finalTitle, amount, type, category, accountId, day, active: true, startYm: curYm, lastYm: null };

    // 今月の日付をすでに過ぎている場合は、今月分を今すぐ記録するか確認
    if (dueDay <= dd) {
      const [, m] = curYm.split("-").map(Number);
      if (!confirm(`今月分（${m}/${dueDay}）も今すぐ記録しますか？\n\n「キャンセル」で来月から記録します。`)) {
        newItem.lastYm = curYm;
      }
    }
    recurring.push(newItem);
    saveRecurring();
    const added = applyRecurring();
    close();
    renderRecurringView();
    showToast(added > 0 ? "登録して今月分を記録しました" : "登録しました");
    if (added > 0) _onChanged();
  });
}

// ===================================
// 初期化
// ===================================
export function initRecurringEvents(onChanged) {
  _onChanged = onChanged || (() => {});
}
