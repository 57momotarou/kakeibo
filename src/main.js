/**
 * main.js
 * アプリの起動口。全モジュールを初期化・接続する。
 */

// --- Store ---
import {
  themeColor, periodStartDay,
} from "./store.js";

// --- Utils ---
import { getDefaultMonth } from "./utils/calendar.js";

// --- Components ---
import { initSplash } from "./components/Splash.js";
import { applyThemeColor, renderColorPresets, initThemeEvents } from "./components/Theme.js";
import { initCategorySelectors } from "./components/CategorySelector.js";
import { showToast } from "./components/Modal.js";
import {
  initViewElements,
  initNavigationEvents,
  initMonthNavEvents,
  initSwipeGesture,
  updateMonthLabel,
  showCurrentView,
  setOnShowView,
  navigate,
  switchToTab,
  viewStack,
} from "./components/Navigation.js";
import { initFabEvents, applyFabVisibility } from "./components/FabMenu.js";

// --- Features ---
import { renderHome }                    from "./features/home/HomeView.js";
import { renderTxList, initTxSearch }    from "./features/transactions/TxList.js";
import { openAddModal, initAddModal, openEditModal, initEditModal } from "./features/transactions/TransactionModal.js";
import { renderCalendar }                from "./features/calendar/CalendarView.js";
import { renderGraph, initGraphEvents }  from "./features/graph/GraphView.js";
import { renderAccountView, initAccountEvents } from "./features/account/AccountView.js";
import { renderCategoryView, renderCategoryDetailView } from "./features/settings/CategorySettings.js";
import { initShareReport } from "./features/report/MonthlyReport.js";
import {
  renderPeriodView, renderVisibilityView, initVisibilityEvents,
  renderBudgetView, renderApiKeyView, initApiKeyEvents,
  renderResetView, initResetEvents,
} from "./features/settings/OtherSettings.js";
import { initScannerEvents, initImageScannerEvents } from "./features/scanner/Receipt.js";
import { renderDataView, initDataEvents } from "./features/settings/DataSettings.js";
import { applyRecurring, renderRecurringView, initRecurringEvents } from "./features/recurring/Recurring.js";
import { renderDebtView, initDebtEvents } from "./features/debt/DebtView.js";
import { renderPayslipView, initPayslipEvents } from "./features/payslip/PayslipImport.js";
import { renderPcLinkView, renderPcBanner, initPcLinkEvents } from "./features/pclink/PcLink.js";

// ===================================
// DOMContentLoaded
// ===================================
document.addEventListener("DOMContentLoaded", () => {

  // --- スプラッシュ ---
  initSplash(themeColor);

  // --- テーマ ---
  applyThemeColor(themeColor);
  initThemeEvents();

  // --- ビュー要素の初期化 ---
  initViewElements();

  // --- くり返し入力（固定費）の自動記録（描画より前に行う） ---
  const recurringAdded = applyRecurring();

  // --- 月セレクター ---
  const monthSelector = document.getElementById("monthSelector");
  monthSelector.value = getDefaultMonth(periodStartDay);
  updateMonthLabel(monthSelector);

  // ===================================
  // 描画関数をまとめる（showCurrentViewのコールバック用）
  // ===================================
  const onClickRecord = record => openEditModal(record, refresh);

  function renderAll(viewName) {
    if (viewName === "home")         { renderHome(monthSelector, onClickRecord); renderPcBanner(); }
    if (viewName === "transaction")    renderTxList(record => openEditModal(record, refresh));
    if (viewName === "calendar")       renderCalendar(monthSelector, record => openEditModal(record, refresh));
    if (viewName === "category")       renderCategoryView();
    if (viewName === "categoryDetail") renderCategoryDetailView();
    if (viewName === "theme")          renderColorPresets(themeColor);
    if (viewName === "graph")          renderGraph(monthSelector);
    if (viewName === "period")         renderPeriodView(monthSelector);
    if (viewName === "account")        renderAccountView();
    if (viewName === "visibility")     renderVisibilityView();
    if (viewName === "budget")         renderBudgetView(monthSelector);
    if (viewName === "apiKey")         renderApiKeyView();
    if (viewName === "reset")          renderResetView();
    if (viewName === "debt")           renderDebtView();
    if (viewName === "recurring")      renderRecurringView();
    if (viewName === "data")           renderDataView();
    if (viewName === "payslip")        renderPayslipView();
    if (viewName === "pcLink")         renderPcLinkView();
  }

  // ビュー切り替え時の描画コールバックを登録
  setOnShowView(renderAll);

  // ===================================
  // 全データ更新（追加・編集・削除後に呼ぶ）
  // ===================================
  function refresh() {
    const cur = viewStack[viewStack.length - 1];
    renderTxList(record => openEditModal(record, refresh));
    renderCalendar(monthSelector, record => openEditModal(record, refresh));
    renderHome(monthSelector, onClickRecord);
    if (cur === "graph")   renderGraph(monthSelector);
    if (cur === "account") renderAccountView();
    if (cur === "debt")    renderDebtView();
  }

  // ===================================
  // 月変更コールバック
  // ===================================
  function onMonthChange(currentView, _newVal) {
    if (currentView === "graph") renderGraph(monthSelector);
    else {
      renderTxList(record => openEditModal(record, refresh));
      renderCalendar(monthSelector, record => openEditModal(record, refresh));
      renderHome(monthSelector, onClickRecord);
    }
  }

  // ===================================
  // イベント初期化
  // ===================================
  initNavigationEvents();
  initMonthNavEvents(monthSelector, onMonthChange);
  initCategorySelectors();

  // 追加モーダル
  initAddModal(refresh);

  // 編集モーダル
  initEditModal(refresh);

  // FAB
  initFabEvents(
    () => openAddModal(null, refresh),
    () => document.getElementById("receiptInput").click(),
    () => document.getElementById("imageInput").click()
  );
  applyFabVisibility();

  // スキャナー
  initScannerEvents(refresh);
  initImageScannerEvents(refresh);

  // グラフトグル
  initGraphEvents(monthSelector);

  // 口座
  initAccountEvents();

  // 表示設定
  initVisibilityEvents();

  // APIキー
  initApiKeyEvents(applyFabVisibility);

  // リセット
  initResetEvents(refresh);

  // 月次レポート共有
  initShareReport(monthSelector);

  // 出入金の検索
  initTxSearch(onClickRecord);

  // バックアップ・書き出し
  initDataEvents();

  // くり返し入力（固定費）
  initRecurringEvents(refresh);

  // 返済管理
  initDebtEvents(refresh);

  // 給与明細の取り込み
  initPayslipEvents(refresh);

  // PC連携（PCで読み取った給与明細の受け取り・自動バックアップ）
  initPcLinkEvents();

  // スワイプジェスチャー
  const addModal  = document.getElementById("addModal");
  const editModal = document.getElementById("editModal");
  initSwipeGesture(addModal, editModal, monthSelector, onMonthChange);

  // ===================================
  // 初期表示
  // ===================================
  showCurrentView();
  if (recurringAdded > 0) {
    // スプラッシュが消えたあとに通知
    setTimeout(() => showToast(`くり返し入力を${recurringAdded}件記録しました`), 1400);
  }

  // ホーム画面のアプリは閉じずに復帰することが多いので、表に戻ったときにも固定費をチェック
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const n = applyRecurring();
    if (n > 0) {
      refresh();
      showToast(`くり返し入力を${n}件記録しました`);
    }
  });

  // ブラウザにデータを消されにくくする（対応ブラウザのみ）
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  // ===================================
  // Service Worker登録
  // ===================================
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./service-worker.js").then(reg => {
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        nw.addEventListener("statechange", () => {
          if (nw.state === "activated") window.location.reload();
        });
      });
    });
    navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload());
  }

}); // DOMContentLoaded end
