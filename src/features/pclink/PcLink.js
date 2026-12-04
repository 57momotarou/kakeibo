/**
 * features/pclink/PcLink.js
 * PC連携（Tailscale 経由で、自分のPCの kakeibo_server とつなぐ）
 * - PCで読み取った給与明細を、アプリを開いたときに受け取る
 * - スマホのデータを毎日PCにバックアップ／PCのバックアップから復元
 * 連携コード（URL＋合言葉）はこの端末だけに保存し、バックアップには含めない。
 */

import { navigate, viewStack } from "../../components/Navigation.js";
import { showToast } from "../../components/Modal.js";
import { escapeHtml } from "../../utils/html.js";
import { buildBackup, validateBackup, applyBackup } from "../settings/DataSettings.js";
import {
  normalizePayslip, openPayslipFromPc, autoRecordPayslip, onPayslipResolved,
} from "../payslip/PayslipImport.js";
import { payslips } from "../../store.js";

const CFG_KEY   = "pcLink";       // {url, token, autoImport, autoSave, autoBackup}
const STATE_KEY = "pcLinkState";  // {lastOkAt, lastBackupAt, lastError, errorsSeenAt, acked:[]}
const LINK_PREFIX = "KKBLINK1.";
const TIMEOUT_MS = 6000;
const BACKUP_INTERVAL = 20 * 60 * 60 * 1000;   // バックアップは20時間に1回
const AUTO_SYNC_GAP   = 60 * 1000;             // 自動の同期は1分に1回まで

let pending  = [];    // PCで読み取った、まだ取り込んでいない明細
let pcErrors = [];    // PCで読み取れなかった明細
let syncing  = false;
let lastAutoSync = 0;

// ===================================
// 設定・状態
// ===================================
function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
export function getPcConfig() {
  const c = readJson(CFG_KEY);
  return c && c.url && c.token ? c : null;
}
function saveConfig(c) { localStorage.setItem(CFG_KEY, JSON.stringify(c)); }
function getState()    { return readJson(STATE_KEY) || {}; }
function updateState(patch) {
  const st = { ...getState(), ...patch };
  localStorage.setItem(STATE_KEY, JSON.stringify(st));
  return st;
}

const fmtTime = iso => {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

// ===================================
// 連携コード（PCの show_link.bat で表示される）
// ===================================
export function decodeLinkCode(text) {
  const t = String(text || "").replace(/\s+/g, "");
  if (!t.startsWith(LINK_PREFIX)) throw new Error("「KKBLINK1.」で始まる連携コードを貼り付けてください。");
  let b64 = t.slice(LINK_PREFIX.length).replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  let obj;
  try {
    const bin = atob(b64);
    obj = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch {
    throw new Error("連携コードが途中で切れているようです。最初から最後まで全部コピーしてください。");
  }
  const url = String(obj.url || "").replace(/\/+$/, "");
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url);   // 動作確認用
  if (!/^https:\/\/[^/\s]+$/.test(url) && !local) throw new Error("連携コードのアドレスが正しくありません。");
  if (typeof obj.token !== "string" || obj.token.length < 16) throw new Error("連携コードの合言葉が正しくありません。");
  return { url, token: obj.token };
}

// ===================================
// PCとの通信
// ===================================
async function api(path, { method = "GET", body } = {}) {
  const cfg = getPcConfig();
  if (!cfg) throw new Error("PC連携が設定されていません。");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(cfg.url + path, {
      method,
      headers: {
        "Authorization": "Bearer " + cfg.token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error("合言葉が違います。PCで show_link.bat を実行して、連携コードを貼り直してください。");
    if (!res.ok) throw new Error(data.error || `PCでエラーが起きました（${res.status}）`);
    return data;
  } catch (e) {
    if (e.name === "AbortError" || e instanceof TypeError) {
      throw new Error("PCにつながりません。PCの電源と、スマホのTailscaleの接続を確認してください。");
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** 取り込んだ（または見送った）明細をPCに伝える。届かなければ次回の同期で送り直す */
async function ack(id) {
  pending = pending.filter(p => p.id !== id);
  updateState({ acked: [...new Set([...(getState().acked || []), id])] });
  renderPcBanner();
  try {
    await api("/api/payslips/ack", { method: "POST", body: { ids: [id] } });
    updateState({ acked: (getState().acked || []).filter(x => x !== id) });
  } catch { /* 次回の同期で送り直す */ }
}

// ===================================
// 同期
// ===================================
export async function syncWithPc({ manual = false } = {}) {
  const cfg = getPcConfig();
  if (!cfg || syncing) return;
  syncing = true;
  const patch = {};
  try {
    // 前回PCに届かなかった「取り込みました」を送り直す
    const waiting = getState().acked || [];
    if (waiting.length) {
      await api("/api/payslips/ack", { method: "POST", body: { ids: waiting } });
      updateState({ acked: [] });
    }

    const res = await api("/api/payslips");
    pending  = Array.isArray(res.items) ? res.items : [];
    pcErrors = Array.isArray(res.errors) ? res.errors : [];

    // 確認せずに記録する設定なら、ここで記録してしまう
    if (cfg.autoImport !== false && cfg.autoSave) {
      for (const it of [...pending]) {
        let result;
        try { result = autoRecordPayslip(normalizePayslip(it.payload)); } catch { continue; }
        if (result.status === "empty") continue;   // 記録しなかったものは、お知らせから確認してもらう
        await ack(it.id);
        if (result.status === "saved") showToast(`${result.title}を自動で記録しました`);
      }
    }

    // バックアップ
    const last = Date.parse(getState().lastBackupAt || "") || 0;
    if (cfg.autoBackup !== false && (manual || Date.now() - last > BACKUP_INTERVAL)) {
      await api("/api/backup", { method: "POST", body: buildBackup() });
      patch.lastBackupAt = new Date().toISOString();
    }

    patch.lastOkAt = new Date().toISOString();
    patch.lastError = null;
    if (manual) showToast("PCと同期しました");
  } catch (e) {
    patch.lastError = e.message;
    if (manual) alert(e.message);
  } finally {
    updateState(patch);
    syncing = false;
    renderPcBanner();
    if (viewStack[viewStack.length - 1] === "pcLink") renderPcLinkView();
  }
}

function autoSync() {
  if (!getPcConfig()) return;
  if (Date.now() - lastAutoSync < AUTO_SYNC_GAP) return;
  lastAutoSync = Date.now();
  syncWithPc();
}

function openPending(item) {
  try {
    openPayslipFromPc(normalizePayslip(item.payload), item.id);
  } catch (e) {
    alert("この明細のデータを読めませんでした：" + e.message);
    return;
  }
  navigate("payslip");
}

// ===================================
// ホームのお知らせ
// ===================================
export function renderPcBanner() {
  const el = document.getElementById("pcBanner");
  if (!el) return;
  el.innerHTML = "";
  const cfg = getPcConfig();
  if (!cfg) { el.style.display = "none"; return; }

  const st = getState();
  const showPending = cfg.autoImport !== false && pending.length > 0;
  const newErrors = pcErrors.filter(e => !st.errorsSeenAt || String(e.at) > st.errorsSeenAt);
  if (!showPending && newErrors.length === 0) { el.style.display = "none"; return; }
  el.style.display = "";

  if (showPending) {
    const first = pending[0];
    const row = document.createElement("div");
    row.className = "pc-banner-row";
    row.innerHTML = `
      <span class="pc-banner-icon">📄</span>
      <span class="pc-banner-text"><b>PCから給与明細が届いています</b>
        <small>${escapeHtml(first.title || "給与明細")}${pending.length > 1 ? `　ほか${pending.length - 1}件` : ""}</small></span>
      <button class="pc-banner-btn">確認する</button>`;
    row.querySelector("button").addEventListener("click", () => openPending(first));
    el.appendChild(row);
  }
  if (newErrors.length) {
    const row = document.createElement("div");
    row.className = "pc-banner-row is-warn";
    row.innerHTML = `
      <span class="pc-banner-icon">⚠️</span>
      <span class="pc-banner-text"><b>PCで読み取れなかった明細があります</b>
        <small>${escapeHtml(newErrors[0].file)}</small></span>
      <button class="pc-banner-btn">見る</button>`;
    row.querySelector("button").addEventListener("click", () => navigate("pcLink"));
    el.appendChild(row);
  }
}

// ===================================
// 設定画面
// ===================================
export function renderPcLinkView() {
  const view = document.getElementById("pcLinkView");
  if (!view) return;
  view.innerHTML = "";
  const cfg = getPcConfig();
  if (!cfg) { view.appendChild(buildSetupCard()); view.appendChild(buildHistoryLink()); return; }

  const st = getState();
  const card = document.createElement("div");
  card.className = "data-card";
  const ok = !st.lastError && st.lastOkAt;
  const host = cfg.url.replace(/^https?:\/\//, "");
  card.innerHTML = `
    <div class="data-card-title">💻 PC連携</div>
    <div class="pc-status ${ok ? "is-ok" : st.lastError ? "is-ng" : ""}">
      ${ok ? `● つながっています（${fmtTime(st.lastOkAt)}）`
           : st.lastError ? `● ${escapeHtml(st.lastError)}` : "● まだ同期していません"}
    </div>
    <div class="pc-host">${escapeHtml(host)}</div>
  `;
  view.appendChild(card);

  // 受け取り待ちの明細
  if (pending.length) {
    const box = document.createElement("div");
    box.className = "data-card";
    box.innerHTML = `<div class="data-card-title">📄 届いている給与明細</div>`;
    pending.forEach(item => {
      const row = document.createElement("div");
      row.className = "pc-pending-row";
      row.innerHTML = `<span>${escapeHtml(item.title || "給与明細")}<small>${escapeHtml(item.file || "")}</small></span>
        <button class="pc-banner-btn">確認する</button>`;
      row.querySelector("button").addEventListener("click", () => openPending(item));
      box.appendChild(row);
    });
    view.appendChild(box);
  }

  // 読み取れなかった明細（見たら既読にする）
  if (pcErrors.length) {
    const box = document.createElement("div");
    box.className = "data-card";
    box.innerHTML = `<div class="data-card-title">⚠️ PCで読み取れなかった明細</div>` +
      pcErrors.slice(0, 5).map(e => `<div class="pc-error-row"><b>${escapeHtml(e.file)}</b><span>${escapeHtml(e.message)}</span><small>${escapeHtml(String(e.at || "").replace("T", " "))}</small></div>`).join("");
    view.appendChild(box);
    const newest = pcErrors.map(e => String(e.at || "")).sort().pop();
    if (newest && newest !== st.errorsSeenAt) { updateState({ errorsSeenAt: newest }); renderPcBanner(); }
  }

  // 設定のスイッチ
  const list = document.createElement("ul");
  list.className = "visibility-list pc-toggles";
  const toggles = [
    { key: "autoImport", icon: "📄", label: "給与明細を自動で受け取る", sub: "PCの「給与明細を入れる」フォルダに入れたPDF" },
    { key: "autoSave",   icon: "⚡", label: "確認せずに記録する", sub: "手取りを収入として、そのまま記録します", def: false },
    { key: "autoBackup", icon: "💾", label: "毎日PCにバックアップ", sub: `前回：${fmtTime(st.lastBackupAt)}` },
  ];
  toggles.forEach(t => {
    const li = document.createElement("li");
    li.className = "visibility-item";
    li.innerHTML = `
      <span class="visibility-icon">${t.icon}</span>
      <span class="visibility-label">${t.label}<small class="visibility-sub">${escapeHtml(t.sub)}</small></span>
      <label class="toggle-switch"><input type="checkbox"><span class="toggle-slider"></span></label>`;
    const cb = li.querySelector("input");
    cb.checked = cfg[t.key] ?? (t.def ?? true);
    cb.addEventListener("change", () => {
      saveConfig({ ...getPcConfig(), [t.key]: cb.checked });
      renderPcBanner();
    });
    list.appendChild(li);
  });
  view.appendChild(list);
  view.appendChild(buildHistoryLink());

  // ボタン
  const btns = document.createElement("div");
  btns.className = "data-card";
  btns.innerHTML = `
    <button class="btn-primary" id="pcSyncBtn">今すぐ同期</button>
    <button class="btn-blue" id="pcRestoreBtn">PCのバックアップから復元</button>
    <button class="btn-danger" id="pcUnlinkBtn">連携を解除</button>
    <p class="data-note">スマホのTailscaleがつながっていて、PCの電源が入っているときに同期します（アプリを開いたとき・戻ってきたときに自動で行います）。</p>
  `;
  btns.querySelector("#pcSyncBtn").addEventListener("click", () => syncWithPc({ manual: true }));
  btns.querySelector("#pcRestoreBtn").addEventListener("click", restoreFromPc);
  btns.querySelector("#pcUnlinkBtn").addEventListener("click", () => {
    if (!confirm("PC連携を解除しますか？（PCに保存されたバックアップは消えません）")) return;
    localStorage.removeItem(CFG_KEY);
    localStorage.removeItem(STATE_KEY);
    pending = [];
    pcErrors = [];
    renderPcBanner();
    renderPcLinkView();
    showToast("PC連携を解除しました");
  });
  view.appendChild(btns);
}

/** 「取り込んだ給与明細」の行（年ごとの合計・取り消し・コードでの取り込みは、この先の画面） */
function buildHistoryLink() {
  const olds = payslips.filter(p => p.mode !== "net").length;
  const sub = olds ? `収入だけの記録に直せる明細が${olds}件あります`
    : payslips.length ? `${payslips.length}件（年ごとの合計も見られます）` : "まだありません";
  const ul = document.createElement("ul");
  ul.className = "settings-menu pc-hist-menu";
  ul.innerHTML = `
    <li class="settings-menu-item" id="pcHistRow">
      <span class="settings-menu-icon">📄</span>
      <span class="settings-menu-label">取り込んだ給与明細<small class="pc-hist-sub${olds ? " is-warn" : ""}">${escapeHtml(sub)}</small></span>
      <span class="settings-menu-arrow">›</span>
    </li>`;
  ul.querySelector("#pcHistRow").addEventListener("click", () => navigate("payslip"));
  return ul;
}

function buildSetupCard() {
  const card = document.createElement("div");
  card.className = "data-card";
  card.innerHTML = `
    <div class="data-card-title">💻 PC連携</div>
    <p class="data-desc">PCで給与明細を読み取ると自動でこのアプリに届き、データも毎日PCにバックアップされます。<br>
      PCで <b>setup.bat</b> を実行すると表示される「連携コード」を貼り付けてください。</p>
    <textarea id="pcLinkCode" class="payslip-code" placeholder="KKBLINK1. で始まる連携コードを貼り付け" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
    <button class="btn-primary" id="pcLinkBtn">連携する</button>
    <p class="data-note">※ このスマホにもTailscaleアプリを入れて、PCと同じアカウントでログインしておいてください。<br>
      ※ 連携コードには合言葉が入っています。他の人に見せないでください。</p>
  `;
  card.querySelector("#pcLinkBtn").addEventListener("click", async () => {
    let link;
    try { link = decodeLinkCode(card.querySelector("#pcLinkCode").value); }
    catch (e) { alert(e.message); return; }
    saveConfig({ ...link, autoImport: true, autoSave: false, autoBackup: true });
    updateState({ lastError: null, lastOkAt: null, acked: [] });
    try {
      const info = await api("/api/ping");
      showToast(`PC（${info.name || "PC"}）とつながりました`);
    } catch (e) {
      alert("連携コードは保存しましたが、PCにつながりませんでした。\n" + e.message);
    }
    renderPcLinkView();
    syncWithPc({ manual: false });
  });
  return card;
}

// ===================================
// PCのバックアップから復元
// ===================================
async function restoreFromPc() {
  let res;
  try { res = await api("/api/backup/latest"); }
  catch (e) { alert(e.message); return; }
  const obj = res.backup;
  const err = validateBackup(obj);
  if (err) { alert(err); return; }
  let count = 0;
  try { count = JSON.parse(obj.data.records ?? "[]").length; } catch { /* チェック済み */ }
  const when = obj.exportedAt ? new Date(obj.exportedAt).toLocaleString("ja-JP") : "不明";
  if (!confirm(
    `PCにある最新のバックアップで復元しますか？\n\n作成日時：${when}\n出入金：${count}件\n\n`
    + "⚠️ 今このアプリに入っているデータはすべて置き換わります。"
  )) return;
  applyBackup(obj);
  alert("復元しました。アプリを再読み込みします。");
  location.reload();
}

// ===================================
// 初期化
// ===================================
export function initPcLinkEvents() {
  // PCから届いた明細を記録・見送りしたら、PCに伝える
  onPayslipResolved(src => {
    if (src?.type === "pc") ack(src.id);
  });
  // 起動したとき（スプラッシュのあと）と、アプリに戻ってきたときに同期
  setTimeout(autoSync, 1500);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") autoSync();
  });
}
