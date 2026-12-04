/**
 * utils/html.js
 * innerHTML に文字列を入れるときのエスケープ
 * （タイトル・口座名・カテゴリ名・AIの読み取り結果・バックアップから復元したデータなど、
 *   外から入ってくる文字に「<」や「"」が含まれていても表示が壊れないようにする）
 */

const MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/**
 * @param {*} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => MAP[c]);
}
