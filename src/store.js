/**
 * store.js
 * アプリ全体の状態（State）と永続化（localStorage）を一元管理する
 */

import { DEFAULT_CHILD_CATEGORIES } from "./constants/categories.js";

// ===================================
// localStorage から安全に読み込む（データが壊れていてもアプリが落ちないように）
// ===================================
function safeParse(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

// ===================================
// 小分類の初期化（localStorageから読み込み、なければデフォルト）
// ===================================
// カテゴリ定義を変更したら必ずバージョンを上げる
const CATEGORY_VERSION = "3";

function loadChildCategories() {
  const saved        = localStorage.getItem("childCategories");
  const savedVersion = localStorage.getItem("categoryVersion");
  const obj          = (saved && safeParse("childCategories", null)) || {};

  // バージョンが変わったときだけ、デフォルトに増えた小分類を補完する
  // （毎回補完すると、ユーザーが削除したデフォルト小分類が起動のたびに復活してしまう）
  const versionChanged = !saved || savedVersion !== CATEGORY_VERSION;
  let changed = versionChanged;

  Object.keys(DEFAULT_CHILD_CATEGORIES).forEach(pid => {
    if (!obj[pid]) {
      obj[pid] = DEFAULT_CHILD_CATEGORIES[pid].map(name => ({ name }));
      changed = true;
    } else if (versionChanged) {
      // デフォルトにあって既存データにない小分類を末尾に追加
      const existingNames = obj[pid].map(c => c.name);
      DEFAULT_CHILD_CATEGORIES[pid].forEach(name => {
        if (!existingNames.includes(name)) {
          obj[pid].push({ name });
          changed = true;
        }
      });
    }
  });

  if (changed) {
    localStorage.setItem("childCategories", JSON.stringify(obj));
    localStorage.setItem("categoryVersion", CATEGORY_VERSION);
  }
  return obj;
}

// ===================================
// State
// ===================================
export let records        = safeParse("records", []);
export let periodStartDay = Number(localStorage.getItem("periodStartDay"))  || 1;
export let themeColor     = localStorage.getItem("themeColor")              || "#4caf50";
export let budgets        = safeParse("budgets", {});
// 初回起動時は「財布」をデフォルト口座として追加
function loadAccounts() {
  const saved = safeParse("accounts", null);
  if (saved) return saved;
  const defaults = [{ id: 1, name: "財布", balance: 0, memo: "" }];
  localStorage.setItem("accounts", JSON.stringify(defaults));
  return defaults;
}
export let accounts = loadAccounts();
export let childCategories = loadChildCategories();

// タブ表示設定（debt＝返済管理タブ。個人用なので初期はオフ）
const DEFAULT_TAB_VISIBILITY = { calendar: false, account: true, debt: false };
export let tabVisibility = { ...DEFAULT_TAB_VISIBILITY, ...safeParse("tabVisibility", {}) };

// くり返し入力（固定費・定期収入）
// {id, title, amount, type, category, accountId, day, active, startYm, lastYm}
export let recurring = safeParse("recurring", []);

// 借入・返済管理
// {id, name, kind, balance, rate, payment, payDay, memo, initialBalance, createdAt, lastPaidYm, payments:[]}
export let debts = safeParse("debts", []);

// 取り込んだ給与明細の履歴
// {id, kind, date, title, mode, gross, ded, net, tax, social, items[], debtApplied[], importedAt}
export let payslips = safeParse("payslips", []);

// バックアップに含めるキー（※ geminiApiKey は秘密情報なので含めない）
export const BACKUP_KEYS = [
  "records", "accounts", "budgets", "childCategories", "categoryVersion",
  "tabVisibility", "themeColor", "periodStartDay", "receiptTaxMode",
  "recurring", "debts", "payslips", "payslipMap",
];

// ===================================
// 保存関数
// ===================================
export function saveRecords() {
  localStorage.setItem("records", JSON.stringify(records));
}

export function saveChildCategories() {
  localStorage.setItem("childCategories", JSON.stringify(childCategories));
}

export function saveTabVisibility() {
  localStorage.setItem("tabVisibility", JSON.stringify(tabVisibility));
}

export function saveBudgets() {
  localStorage.setItem("budgets", JSON.stringify(budgets));
}

export function saveAccounts() {
  localStorage.setItem("accounts", JSON.stringify(accounts));
}

export function saveRecurring() {
  localStorage.setItem("recurring", JSON.stringify(recurring));
}

export function saveDebts() {
  localStorage.setItem("debts", JSON.stringify(debts));
}

export function savePayslips() {
  localStorage.setItem("payslips", JSON.stringify(payslips));
}

// ===================================
// State更新関数
// ===================================
export function setRecords(newRecords) {
  records = newRecords;
}

export function setPeriodStartDay(day) {
  periodStartDay = day;
  localStorage.setItem("periodStartDay", day);
}

export function setThemeColor(color) {
  themeColor = color;
  localStorage.setItem("themeColor", color);
}

export function setAccounts(newAccounts) {
  accounts = newAccounts;
}

export function setRecurring(newList) {
  recurring = newList;
}

export function setDebts(newList) {
  debts = newList;
}

export function setPayslips(newList) {
  payslips = newList;
}

export function resetChildCategoriesToDefault() {
  const obj = {};
  Object.keys(DEFAULT_CHILD_CATEGORIES).forEach(pid => {
    obj[pid] = DEFAULT_CHILD_CATEGORIES[pid].map(name => ({ name }));
  });
  childCategories = obj;
  saveChildCategories();
}

export function getGeminiApiKey() {
  return localStorage.getItem("geminiApiKey") || "";
}

/** 新しいIDを作る（固定費・借入で使用） */
export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
