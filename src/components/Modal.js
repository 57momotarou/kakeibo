/**
 * components/Modal.js
 * モーダルの表示・非表示アニメーション（共通）
 */

export function showModal(modal, overlay) {
  modal.classList.remove("hidden");
  overlay.classList.remove("hidden");
  requestAnimationFrame(() => {
    modal.classList.add("show");
    overlay.classList.add("show");
  });
}

export function hideModal(modal, overlay) {
  modal.classList.remove("show");
  overlay.classList.remove("show");
  setTimeout(() => {
    modal.classList.add("hidden");
    overlay.classList.add("hidden");
  }, 250);
}

/**
 * 下から出てくるシート（その場で作るモーダル）
 * くり返し入力・返済管理などの入力フォームで使う
 * @param {object} opt
 * @param {string} opt.title       - 見出し
 * @param {Function} [opt.onDelete] - 指定すると左上に「削除」ボタンを出す
 * @returns {{ body: HTMLElement, close: Function }}
 */
export function openSheet({ title, onDelete = null }) {
  document.getElementById("dynSheetOverlay")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "dynSheetOverlay";
  overlay.className = "dyn-sheet-overlay";

  const sheet = document.createElement("div");
  sheet.className = "dyn-sheet";

  const header = document.createElement("div");
  header.className = "edit-modal-header";

  const delBtn = document.createElement("button");
  delBtn.className = "modal-delete-btn";
  delBtn.textContent = "🗑️ 削除";
  delBtn.style.visibility = onDelete ? "visible" : "hidden";

  const titleEl = document.createElement("span");
  titleEl.className = "modal-title";
  titleEl.textContent = title;

  const closeBtn = document.createElement("button");
  closeBtn.className = "modal-close";
  closeBtn.textContent = "✕";

  header.append(delBtn, titleEl, closeBtn);

  const body = document.createElement("div");
  body.className = "modal-body";

  sheet.append(header, body);
  overlay.appendChild(sheet);
  document.body.appendChild(overlay);

  const close = () => {
    overlay.classList.remove("show");
    setTimeout(() => overlay.remove(), 250);
  };
  closeBtn.addEventListener("click", close);
  overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
  if (onDelete) delBtn.addEventListener("click", () => onDelete(close));

  requestAnimationFrame(() => overlay.classList.add("show"));
  return { body, close };
}

/** トースト通知 */
export function showToast(msg) {
  const t = document.createElement("div");
  t.textContent = msg;
  t.style.cssText = `position:fixed;bottom:90px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.75);color:#fff;padding:10px 20px;border-radius:20px;font-size:14px;z-index:400;animation:fadeInOut 2.2s ease forwards;pointer-events:none;`;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}
