// =============================================
// ⚠️ GitHubにファイルをアップロードしたら
//    ここのバージョン番号を 1つ増やしてください
//    例: "kakeibo-v2" → "kakeibo-v3"
// =============================================
const CACHE_NAME = "kakeibo-v161";

// 最初にキャッシュしておくファイル
// （以前は存在しない style.css / script.js が入っていて、インストールが失敗していた）
const urlsToCache = [
  "./",
  "./index.html",
  "./manifest.json",
  "./src/main.js",
  "./src/store.js",
  "./src/styles/variables.css",
  "./src/styles/base.css",
  "./src/styles/components.css",
];

// インストール：新しいキャッシュを作成
self.addEventListener("install", event => {
  // 古いService Workerを待たず即座に有効化
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      // 1つ失敗しても全体が失敗しないよう、1件ずつ追加する
      Promise.all(urlsToCache.map(url => cache.add(url).catch(() => {})))
    )
  );
});

// アクティベート：古いキャッシュを全て削除
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE_NAME) // 今のバージョン以外を削除
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim()) // 全タブに即座に適用
  );
});

// フェッチ：ネットワーク優先、失敗時はキャッシュを使用
self.addEventListener("fetch", event => {
  const req = event.request;
  // GET 以外（Gemini への POST など）と、外部サイトへのリクエストは触らない
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then(response => {
        // 正常なレスポンスをキャッシュに保存して返す
        if (response && response.status === 200) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, responseClone));
        }
        return response;
      })
      .catch(() => {
        // オフライン時はキャッシュから返す
        return caches.match(req);
      })
  );
});
