/**
 * features/report/MonthlyReport.js
 * 月次レポートの生成・プレビュー・共有・画像保存
 */

import { records, budgets, childCategories } from "../../store.js";
import { getPeriodRange } from "../../utils/calendar.js";
import { parseCategoryField, getParentName } from "../../utils/category.js";
import { escapeHtml } from "../../utils/html.js";

// ===================================
// データ集計
// ===================================
function buildReportData(ym) {
  const periodStartDay = Number(localStorage.getItem("periodStartDay")) || 1;
  const { start, end } = getPeriodRange(ym, periodStartDay);
  const [y, m] = ym.split("-").map(Number);

  const period = { ym, year: y, month: m, start, end };
  const filtered = records.filter(r => r.date >= start && r.date <= end);

  let income = 0, expense = 0;
  filtered.forEach(r => {
    if (r.type === "income") income += r.amount;
    else                      expense += r.amount;
  });

  const catMap = {};
  filtered.filter(r => r.type === "expense").forEach(r => {
    const { parentId } = parseCategoryField(r.category, childCategories);
    const name = getParentName(parentId);
    catMap[name] = (catMap[name] || 0) + r.amount;
  });
  const topCategories = Object.entries(catMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const budgetStatus = [];
  const catSpendMap = {};
  filtered.filter(r => r.type === "expense").forEach(r => {
    const { childName, parentId } = parseCategoryField(r.category, childCategories);
    const label = childName || getParentName(parentId);
    catSpendMap[label] = (catSpendMap[label] || 0) + r.amount;
  });
  Object.entries(budgets).forEach(([catName, budget]) => {
    if (budget <= 0) return;
    const spent = catSpendMap[catName] || 0;
    budgetStatus.push({ catName, budget, spent, over: spent > budget });
  });

  return { period, income, expense, balance: income - expense, topCategories, budgetStatus };
}

// ===================================
// テキストレポート生成
// ===================================
function buildReportText(data) {
  const { period, income, expense, balance, topCategories, budgetStatus } = data;
  const sign = balance >= 0 ? "+" : "";
  const lines = [];
  lines.push(`${period.year}年${period.month}月 家計簿レポート`);
  lines.push(`（${period.start} 〜 ${period.end}）`);
  lines.push("");
  lines.push("━━━━━━━━━━━━━━━━━━");
  lines.push(`収入合計　　¥${income.toLocaleString()}`);
  lines.push(`支出合計　　¥${expense.toLocaleString()}`);
  lines.push(`収支差額　　${sign}¥${Math.abs(balance).toLocaleString()}`);
  lines.push("━━━━━━━━━━━━━━━━━━");
  if (topCategories.length > 0) {
    lines.push("");
    lines.push("支出カテゴリ TOP5");
    topCategories.forEach(([name, amount], i) => {
      const pct = expense > 0 ? Math.round(amount / expense * 100) : 0;
      lines.push(`${i + 1}. ${name}　¥${amount.toLocaleString()}（${pct}%）`);
    });
  }
  if (budgetStatus.length > 0) {
    lines.push("");
    lines.push("予算達成状況");
    budgetStatus.forEach(({ catName, budget, spent, over }) => {
      const pct = Math.round(spent / budget * 100);
      const mark = over ? "×" : pct >= 80 ? "△" : "○";
      lines.push(`${mark} ${catName}　¥${spent.toLocaleString()} / ¥${budget.toLocaleString()}（${pct}%）`);
    });
  }
  lines.push("");
  lines.push("家計簿アプリより");
  return lines.join("\n");
}

// ===================================
// Canvas で画像生成
// iPhoneの画面幅（440pt）を基準に描いて、3倍の解像度（1320px幅）で書き出す
// ===================================
function buildReportImage(data) {
  const { period, income, expense, balance, topCategories, budgetStatus } = data;
  const themeColor = getComputedStyle(document.documentElement)
    .getPropertyValue("--theme").trim() || "#4caf50";

  const SCALE   = 3;      // 書き出し倍率（440pt × 3 = 1320px）
  const W       = 440;    // 論理幅
  const MIN_H   = 956;    // 最低の高さ（1320×2868px＝iPhoneの画面サイズ）
  const PADDING = 16;
  const COL     = W - PADDING * 2;
  const FONT    = "-apple-system, 'Hiragino Sans', sans-serif";

  const HEADER_H  = 76;
  const GAP       = 16;
  const SUMMARY_H = 150;
  const ROW_CAT   = 44;
  const ROW_BUD   = 56;
  const catH = topCategories.length > 0 ? 46 + topCategories.length * ROW_CAT + 6 : 0;
  const budH = budgetStatus.length  > 0 ? 46 + budgetStatus.length  * ROW_BUD + 6 : 0;

  // 実際に描く内容から高さを計算（背景はこの高さ全体に塗る）
  const contentH = HEADER_H + GAP + SUMMARY_H
    + (catH ? GAP + catH : 0)
    + (budH ? GAP + budH : 0)
    + 40;
  const H = Math.max(contentH, MIN_H);

  const canvas = document.createElement("canvas");
  canvas.width  = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d");
  ctx.scale(SCALE, SCALE);

  // 背景（キャンバス全体）
  ctx.fillStyle = "#f5f5f5";
  ctx.fillRect(0, 0, W, H);

  // ヘッダーバー
  ctx.fillStyle = themeColor;
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = "bold 20px " + FONT;
  ctx.fillText(period.year + "年" + period.month + "月 家計簿レポート", W / 2, 38);
  ctx.font = "12px " + FONT;
  ctx.fillText(period.start + " 〜 " + period.end, W / 2, 60);

  let y = HEADER_H + GAP;

  // --- サマリーカード ---
  roundRect(ctx, PADDING, y, COL, SUMMARY_H, 12, "#fff");
  const inner = 14;
  const boxW  = (COL - inner * 2 - 10) / 2;
  const boxY  = y + inner;
  roundRect(ctx, PADDING + inner, boxY, boxW, 64, 8, "#f5f5f5");
  roundRect(ctx, PADDING + inner + boxW + 10, boxY, boxW, 64, 8, "#f5f5f5");

  ctx.textAlign = "left";
  ctx.font = "12px " + FONT;
  ctx.fillStyle = "#888";
  ctx.fillText("収入", PADDING + inner + 12, boxY + 22);
  ctx.fillText("支出", PADDING + inner + boxW + 22, boxY + 22);

  ctx.font = "bold 22px " + FONT;
  ctx.fillStyle = themeColor;
  ctx.fillText(fitText(ctx, "¥" + income.toLocaleString(), boxW - 24), PADDING + inner + 12, boxY + 50);
  ctx.fillStyle = "#e53935";
  ctx.fillText(fitText(ctx, "¥" + expense.toLocaleString(), boxW - 24), PADDING + inner + boxW + 22, boxY + 50);

  // 区切り線
  const lineY = boxY + 64 + 14;
  ctx.strokeStyle = "#f0f0f0";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PADDING + inner, lineY);
  ctx.lineTo(PADDING + COL - inner, lineY);
  ctx.stroke();

  // 収支差額
  ctx.font = "13px " + FONT;
  ctx.fillStyle = "#666";
  ctx.textAlign = "left";
  ctx.fillText("収支差額", PADDING + inner, lineY + 34);
  ctx.font = "bold 24px " + FONT;
  ctx.fillStyle = balance >= 0 ? themeColor : "#e53935";
  ctx.textAlign = "right";
  ctx.fillText((balance >= 0 ? "+" : "-") + "¥" + Math.abs(balance).toLocaleString(), PADDING + COL - inner, lineY + 36);

  y += SUMMARY_H;

  // --- カテゴリ TOP5 ---
  if (catH) {
    y += GAP;
    roundRect(ctx, PADDING, y, COL, catH, 12, "#fff");
    ctx.font = "bold 14px " + FONT;
    ctx.fillStyle = "#444";
    ctx.textAlign = "left";
    ctx.fillText("支出カテゴリ TOP5", PADDING + inner, y + 28);

    let rowY = y + 46;
    const barMax = COL - inner * 2;
    topCategories.forEach(([name, amount], i) => {
      const pct  = expense > 0 ? Math.round(amount / expense * 100) : 0;
      const barW = expense > 0 ? Math.floor((amount / expense) * barMax) : 0;

      ctx.font = "bold 13px " + FONT;
      ctx.fillStyle = "#555";
      ctx.textAlign = "right";
      const right = "¥" + amount.toLocaleString() + "  " + pct + "%";
      ctx.fillText(right, PADDING + COL - inner, rowY + 14);
      const rightW = ctx.measureText(right).width;

      ctx.font = "13px " + FONT;
      ctx.fillStyle = "#333";
      ctx.textAlign = "left";
      ctx.fillText(fitText(ctx, (i + 1) + ". " + name, barMax - rightW - 12), PADDING + inner, rowY + 14);

      roundRect(ctx, PADDING + inner, rowY + 22, barMax, 7, 3.5, "#eee");
      if (barW > 0) roundRect(ctx, PADDING + inner, rowY + 22, Math.max(barW, 7), 7, 3.5, themeColor);
      rowY += ROW_CAT;
    });
    y += catH;
  }

  // --- 予算達成状況 ---
  if (budH) {
    y += GAP;
    roundRect(ctx, PADDING, y, COL, budH, 12, "#fff");
    ctx.font = "bold 14px " + FONT;
    ctx.fillStyle = "#444";
    ctx.textAlign = "left";
    ctx.fillText("予算達成状況", PADDING + inner, y + 28);

    let rowY = y + 46;
    const barMax = COL - inner * 2;
    budgetStatus.forEach(({ catName, budget, spent, over }) => {
      const pct    = Math.round(spent / budget * 100);
      const warn   = !over && pct >= 80;
      const color  = over ? "#e53935" : warn ? "#ff9800" : themeColor;
      const barW   = Math.min(Math.floor((spent / budget) * barMax), barMax);

      ctx.beginPath();
      ctx.arc(PADDING + inner + 4, rowY + 9, 4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      ctx.font = "bold 13px " + FONT;
      ctx.fillStyle = over ? "#e53935" : "#555";
      ctx.textAlign = "right";
      ctx.fillText(pct + "%", PADDING + COL - inner, rowY + 14);

      ctx.font = "13px " + FONT;
      ctx.fillStyle = "#333";
      ctx.textAlign = "left";
      ctx.fillText(fitText(ctx, catName, barMax - 60), PADDING + inner + 14, rowY + 14);

      roundRect(ctx, PADDING + inner, rowY + 22, barMax, 7, 3.5, "#eee");
      if (barW > 0) roundRect(ctx, PADDING + inner, rowY + 22, Math.max(barW, 7), 7, 3.5, color);

      ctx.font = "11px " + FONT;
      ctx.fillStyle = "#aaa";
      ctx.textAlign = "right";
      ctx.fillText("¥" + spent.toLocaleString() + " / ¥" + budget.toLocaleString(), PADDING + COL - inner, rowY + 44);
      rowY += ROW_BUD;
    });
    y += budH;
  }

  return canvas;
}

// 幅に収まらない文字列を「…」で切る
function fitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t + "…";
}

// 角丸矩形ユーティリティ
function roundRect(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

// ===================================
// プレビューシート表示
// ===================================
function showReportSheet(ym) {
  const existing = document.getElementById("reportSheetOverlay");
  if (existing) existing.remove();

  const data = buildReportData(ym);
  const text = buildReportText(data);
  const { period, income, expense, balance, topCategories, budgetStatus } = data;
  const sign = balance >= 0 ? "+" : "-";
  const balColor = balance >= 0 ? "var(--theme,#4caf50)" : "#e53935";

  const overlay = document.createElement("div");
  overlay.id = "reportSheetOverlay";
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:350;display:flex;align-items:flex-end;";

  const sheet = document.createElement("div");
  sheet.style.cssText = "background:#f5f5f5;width:100%;border-radius:20px 20px 0 0;max-height:85vh;display:flex;flex-direction:column;";

  // ヘッダー
  const header = document.createElement("div");
  header.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:16px 20px 12px;background:#fff;border-radius:20px 20px 0 0;border-bottom:1px solid #e0e0e0;flex-shrink:0;";
  header.innerHTML =
    '<div style="width:32px;"></div>' +
    '<span style="font-size:16px;font-weight:bold;">' + period.year + '年' + period.month + '月 レポート</span>' +
    '<button id="closeReportSheet" style="width:32px;height:32px;border-radius:50%;border:none;background:#f0f0f0;font-size:14px;cursor:pointer;">✕</button>';
  sheet.appendChild(header);

  // スクロールエリア
  const body = document.createElement("div");
  body.style.cssText = "overflow-y:auto;flex:1;padding:16px;";

  // サマリーカード
  const summary = document.createElement("div");
  summary.style.cssText = "background:#fff;border-radius:12px;padding:16px;margin-bottom:12px;";
  summary.innerHTML =
    '<div style="font-size:12px;color:#888;margin-bottom:10px;">' + period.start + ' 〜 ' + period.end + '</div>' +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">' +
      '<div style="background:#f5f5f5;border-radius:8px;padding:10px 12px;">' +
        '<div style="font-size:11px;color:#888;margin-bottom:4px;">収入</div>' +
        '<div style="font-size:18px;font-weight:bold;color:var(--theme,#4caf50);">¥' + income.toLocaleString() + '</div>' +
      '</div>' +
      '<div style="background:#f5f5f5;border-radius:8px;padding:10px 12px;">' +
        '<div style="font-size:11px;color:#888;margin-bottom:4px;">支出</div>' +
        '<div style="font-size:18px;font-weight:bold;color:#e53935;">¥' + expense.toLocaleString() + '</div>' +
      '</div>' +
    '</div>' +
    '<div style="border-top:1px solid #f0f0f0;padding-top:10px;display:flex;justify-content:space-between;align-items:center;">' +
      '<span style="font-size:13px;color:#666;">収支差額</span>' +
      '<span style="font-size:20px;font-weight:bold;color:' + balColor + ';">' + sign + '¥' + Math.abs(balance).toLocaleString() + '</span>' +
    '</div>';
  body.appendChild(summary);

  // カテゴリ別支出
  if (topCategories.length > 0) {
    const catCard = document.createElement("div");
    catCard.style.cssText = "background:#fff;border-radius:12px;padding:16px;margin-bottom:12px;";
    let catHtml = '<div style="font-size:13px;font-weight:bold;color:#444;margin-bottom:12px;">支出カテゴリ TOP5</div>';
    topCategories.forEach(([name, amount], i) => {
      const pct  = expense > 0 ? Math.round(amount / expense * 100) : 0;
      const barW = expense > 0 ? Math.min(amount / expense * 100, 100) : 0;
      catHtml +=
        '<div style="margin-bottom:10px;">' +
          '<div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">' +
            '<span style="color:#333;">' + (i + 1) + '. ' + escapeHtml(name) + '</span>' +
            '<span style="color:#555;font-weight:bold;">¥' + amount.toLocaleString() + ' <span style="font-weight:normal;color:#aaa;">(' + pct + '%)</span></span>' +
          '</div>' +
          '<div style="height:5px;background:#eee;border-radius:3px;overflow:hidden;">' +
            '<div style="height:100%;width:' + barW + '%;background:var(--theme,#4caf50);border-radius:3px;"></div>' +
          '</div>' +
        '</div>';
    });
    catCard.innerHTML = catHtml;
    body.appendChild(catCard);
  }

  // 予算達成状況
  if (budgetStatus.length > 0) {
    const budgetCard = document.createElement("div");
    budgetCard.style.cssText = "background:#fff;border-radius:12px;padding:16px;margin-bottom:12px;";
    let budHtml = '<div style="font-size:13px;font-weight:bold;color:#444;margin-bottom:12px;">予算達成状況</div>';
    budgetStatus.forEach(({ catName, budget, spent, over }) => {
      const pct      = Math.round(spent / budget * 100);
      const warn     = !over && pct >= 80;
      const barColor = over ? "#e53935" : warn ? "#ff9800" : "var(--theme,#4caf50)";
      const dotColor = over ? "#e53935" : warn ? "#ff9800" : "var(--theme,#4caf50)";
      budHtml +=
        '<div style="margin-bottom:10px;">' +
          '<div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">' +
            '<span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + dotColor + ';margin-right:6px;vertical-align:middle;"></span>' + escapeHtml(catName) + '</span>' +
            '<span style="color:' + (over ? "#e53935" : "#555") + ';font-weight:bold;">' + pct + '%</span>' +
          '</div>' +
          '<div style="height:5px;background:#eee;border-radius:3px;overflow:hidden;">' +
            '<div style="height:100%;width:' + Math.min(pct, 100) + '%;background:' + barColor + ';border-radius:3px;"></div>' +
          '</div>' +
          '<div style="font-size:11px;color:#aaa;margin-top:3px;text-align:right;">¥' + spent.toLocaleString() + ' / ¥' + budget.toLocaleString() + '</div>' +
        '</div>';
    });
    budgetCard.innerHTML = budHtml;
    body.appendChild(budgetCard);
  }

  sheet.appendChild(body);

  // ボタンエリア
  const btnArea = document.createElement("div");
  btnArea.style.cssText = "padding:12px 16px 32px;flex-shrink:0;display:flex;flex-direction:column;gap:8px;";

  // 画像として保存ボタン（メイン）
  const imgBtn = document.createElement("button");
  imgBtn.style.cssText = "width:100%;height:50px;background:var(--theme,#4caf50);color:#fff;border:none;border-radius:12px;font-size:16px;font-weight:bold;cursor:pointer;";
  imgBtn.textContent = "🖼️ 画像として保存";
  imgBtn.addEventListener("click", async () => {
    imgBtn.textContent = "生成中...";
    imgBtn.disabled = true;
    try {
      const canvas  = buildReportImage(data);
      const dataUrl = canvas.toDataURL("image/png");
      const fileName = period.year + "-" + String(period.month).padStart(2, "0") + "_report.png";

      // iPhoneでWeb Share APIが使える場合は画像共有シートを開く
      if (navigator.share && navigator.canShare) {
        const blob = await (await fetch(dataUrl)).blob();
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: period.year + "年" + period.month + "月 家計簿レポート" });
          return;
        }
      }
      // フォールバック：<a download> でダウンロード
      const a = document.createElement("a");
      a.href     = dataUrl;
      a.download = fileName;
      a.click();
    } catch (e) {
      if (e.name !== "AbortError") alert("画像の生成に失敗しました");
    } finally {
      imgBtn.textContent = "🖼️ 画像として保存";
      imgBtn.disabled = false;
    }
  });
  btnArea.appendChild(imgBtn);

  // テキスト共有ボタン
  const canShare = !!navigator.share;
  if (canShare) {
    const shareBtn = document.createElement("button");
    shareBtn.style.cssText = "width:100%;height:44px;background:#fff;color:#333;border:1.5px solid #ddd;border-radius:12px;font-size:15px;cursor:pointer;";
    shareBtn.textContent = "📤 テキストで共有";
    shareBtn.addEventListener("click", async () => {
      try {
        await navigator.share({
          title: period.year + "年" + period.month + "月 家計簿レポート",
          text:  text,
        });
      } catch (e) {
        if (e.name !== "AbortError") alert("共有に失敗しました");
      }
    });
    btnArea.appendChild(shareBtn);
  }

  // コピーボタン
  const copyBtn = document.createElement("button");
  copyBtn.style.cssText = "width:100%;height:44px;background:#fff;color:#333;border:1.5px solid #ddd;border-radius:12px;font-size:15px;cursor:pointer;";
  copyBtn.textContent = "📋 テキストをコピー";
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      copyBtn.textContent = "✅ コピーしました";
      setTimeout(() => { copyBtn.textContent = "📋 テキストをコピー"; }, 2000);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      copyBtn.textContent = "✅ コピーしました";
      setTimeout(() => { copyBtn.textContent = "📋 テキストをコピー"; }, 2000);
    }
  });
  btnArea.appendChild(copyBtn);

  sheet.appendChild(btnArea);
  overlay.appendChild(sheet);
  document.body.appendChild(overlay);

  header.querySelector("#closeReportSheet").addEventListener("click", () => overlay.remove());
  overlay.addEventListener("click", e => { if (e.target === overlay) overlay.remove(); });
}

// ===================================
// 初期化（main.jsから呼ぶ）
// ===================================
export function initShareReport(monthSelector) {
  const btn = document.getElementById("shareReportBtn");
  if (!btn) return;
  btn.addEventListener("click", () => showReportSheet(monthSelector.value));
}
