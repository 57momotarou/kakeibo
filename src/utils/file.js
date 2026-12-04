/**
 * utils/file.js
 * ファイルの保存（iPhone：共有シート → 「"ファイル"に保存」 / PC：ダウンロード）
 */

/**
 * @param {Blob} blob
 * @param {string} fileName
 * @param {string} title - 共有シートに出るタイトル
 * @returns {Promise<"shared"|"downloaded"|"cancelled">}
 */
export async function saveFile(blob, fileName, title) {
  try {
    const file = new File([blob], fileName, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title });
      return "shared";
    }
  } catch (e) {
    if (e.name === "AbortError") return "cancelled";
    // 共有に失敗した場合はダウンロードに切り替える
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}
