/**
 * features/settings/DataSettings.js
 * バックアップ（保存・復元）と CSV 書き出し
 * - データはこの端末（localStorage）にしかないので、機種変更や誤削除に備えて保存できるようにする
 * - Gemini APIキーはバックアップに含めない
 */

import { records, accounts, childCategories, BACKUP_KEYS } from "../../store.js";
import { parseCategoryField, getParentName } from "../../utils/category.js";
import { todayStr } from "../../utils/calendar.js";
import { saveFile } from "../../utils/file.js";
import { showToast } from "../../components/Modal.js";

const APP_ID = "kakeibo-pwa";
const BACKUP_FORMAT = 1;

// ===================================
// 画面描画
// ===================================
export function renderDataView() {
  const countEl = document.getElementById("dataRecordCount");
  if (countEl) countEl.textContent = `出入金 ${records.length.toLocaleString()}件・口座 ${accounts.length}件`;

  const lastEl = document.getElementById("dataLastBackup");
  if (!lastEl) return;
  const last = localStorage.getItem("lastBackupAt");
  if (!last) {
    lastEl.textContent = "まだバックアップしていません";
    lastEl.className = "data-last data-last--warn";
    return;
  }
  const d = new Date(last);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  lastEl.textContent = `前回のバックアップ：${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
    + (days > 0 ? `（${days}日前）` : "（今日）");
  lastEl.className = "data-last" + (days >= 30 ? " data-last--warn" : "");
}

// ===================================
// バックアップを作る
// ===================================
export function buildBackup() {
  const data = {};
  BACKUP_KEYS.forEach(key => { data[key] = localStorage.getItem(key); });
  return { app: APP_ID, format: BACKUP_FORMAT, exportedAt: new Date().toISOString(), data };
}

// ===================================
// バックアップの中身をチェック
// ===================================
export function validateBackup(obj) {
  if (!obj || obj.app !== APP_ID || typeof obj.data !== "object" || obj.data === null) {
    return "この家計簿アプリのバックアップファイルではありません";
  }
  if (obj.format > BACKUP_FORMAT) {
    return "新しいバージョンのアプリで作られたバックアップです。アプリを更新してからお試しください";
  }
  try {
    const recs = JSON.parse(obj.data.records ?? "[]");
    if (!Array.isArray(recs)) return "出入金データの形式が正しくありません";
    // 保存されている値はすべて JSON として読めるか（themeColor など文字列のものは除く）
    ["accounts", "budgets", "childCategories", "tabVisibility", "recurring", "debts", "payslips", "payslipMap"].forEach(k => {
      if (obj.data[k] != null) JSON.parse(obj.data[k]);
    });
  } catch {
    return "ファイルが壊れているため読み込めません";
  }
  return null;
}

// ===================================
// バックアップの中身を書き戻す（このあと location.reload() する）
// ===================================
export function applyBackup(obj) {
  BACKUP_KEYS.forEach(key => {
    const v = obj.data[key];
    if (v == null) localStorage.removeItem(key);
    else           localStorage.setItem(key, v);
  });
}

// ===================================
// CSV（Excel で開けるように BOM 付き UTF-8）
// ===================================
function buildCsv() {
  const q = v => {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const accName = id => accounts.find(a => String(a.id) === String(id))?.name || "";
  const rows = [["日付", "収支", "大分類", "小分類", "タイトル", "金額", "口座"]];
  [...records]
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach(r => {
      const { parentId, childName } = parseCategoryField(r.category, childCategories);
      rows.push([
        r.date,
        r.type === "income" ? "収入" : "支出",
        getParentName(parentId),
        childName,
        r.title || "",
        r.amount,
        accName(r.accountId),
      ]);
    });
  return "﻿" + rows.map(row => row.map(q).join(",")).join("\r\n");
}

// ===================================
// イベント
// ===================================
export function initDataEvents() {
  // --- バックアップを保存 ---
  document.getElementById("backupBtn")?.addEventListener("click", async () => {
    const json = JSON.stringify(buildBackup());
    const blob = new Blob([json], { type: "application/json" });
    const fileName = `kakeibo-backup-${todayStr().replace(/-/g, "")}.json`;
    const result = await saveFile(blob, fileName, "家計簿のバックアップ");
    if (result === "cancelled") return;
    localStorage.setItem("lastBackupAt", new Date().toISOString());
    renderDataView();
    showToast(result === "shared" ? "バックアップを共有しました" : "バックアップを保存しました");
  });

  // --- バックアップから復元 ---
  const restoreInput = document.getElementById("restoreInput");
  document.getElementById("restoreBtn")?.addEventListener("click", () => restoreInput?.click());
  restoreInput?.addEventListener("change", async e => {
    const file = e.target.files[0];
    restoreInput.value = "";
    if (!file) return;
    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch {
      alert("ファイルを読み込めませんでした（JSONファイルを選んでください）");
      return;
    }
    const err = validateBackup(obj);
    if (err) { alert(err); return; }

    let count = 0;
    try { count = JSON.parse(obj.data.records ?? "[]").length; } catch { /* validate済み */ }
    const when = obj.exportedAt ? new Date(obj.exportedAt).toLocaleString("ja-JP") : "不明";
    if (!confirm(
      `このバックアップで復元しますか？\n\n作成日時：${when}\n出入金：${count}件\n\n`
      + "⚠️ 今このアプリに入っているデータはすべて置き換わります。"
    )) return;

    applyBackup(obj);
    alert("復元しました。アプリを再読み込みします。");
    location.reload();
  });

  // --- CSV 書き出し ---
  document.getElementById("csvBtn")?.addEventListener("click", async () => {
    if (records.length === 0) { alert("書き出す出入金がありません"); return; }
    const blob = new Blob([buildCsv()], { type: "text/csv" });
    const result = await saveFile(blob, `kakeibo-${todayStr().replace(/-/g, "")}.csv`, "家計簿（CSV）");
    if (result !== "cancelled") showToast("CSVを書き出しました");
  });
}
