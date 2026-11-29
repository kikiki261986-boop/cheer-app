/* 応援トレーナー Service Worker
   ・全46ファイル（HTML・manifest・アイコン・BGM3曲・掛け声36本・おふとん体操）を1本ずつ確実にキャッシュ
   ・キャッシュファーストで圏外でも再生できる
   ・更新時は CACHE_VERSION を上げる（古いキャッシュは自動削除）
*/
'use strict';

var CACHE_VERSION = 'cheer-app-v8-2026-11-29';
var PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './audio/bgm.mp3',
  './audio/bgm2.mp3',
  './audio/bgm3.mp3',
  './audio/futon_stretch.mp3'
];
(function () {
  for (var i = 1; i <= 36; i++) {
    PRECACHE.push('./audio/v' + (i < 10 ? '0' + i : String(i)) + '.mp3');
  }
})();

function broadcast(msg) {
  if (!self.clients || !self.clients.matchAll) { return Promise.resolve(); }
  return self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      try { list[i].postMessage(msg); } catch (e) {}
    }
  }, function () {});
}

/* 1本ずつ取りに行ってキャッシュ。失敗したものは最後にもう一度だけ試す */
function precacheAll(cache) {
  var total = PRECACHE.length;
  var failed = [];
  var done = 0;

  function one(url) {
    return fetch(new Request(url, { cache: 'reload', credentials: 'same-origin' })).then(function (res) {
      if (!res || !res.ok) { throw new Error('status ' + (res ? res.status : 'none')); }
      return cache.put(url, res.clone());
    });
  }

  function step(i) {
    if (i >= total) { return Promise.resolve(); }
    return one(PRECACHE[i]).then(function () {
      failed = failed.filter(function (u) { return u !== PRECACHE[i]; });
    }, function () {
      if (failed.indexOf(PRECACHE[i]) === -1) { failed.push(PRECACHE[i]); }
    }).then(function () {
      done += 1;
      broadcast({ type: 'precache-progress', done: done, total: total, failed: failed.slice() });
      return step(i + 1);
    });
  }

  return step(0).then(function () {
    if (!failed.length) { return failed; }
    // 取りこぼしをもう一度だけ順に試す
    var retry = failed.slice();
    function again(i) {
      if (i >= retry.length) { return Promise.resolve(); }
      return one(retry[i]).then(function () {
        failed = failed.filter(function (u) { return u !== retry[i]; });
      }, function () {}).then(function () { return again(i + 1); });
    }
    return again(0).then(function () { return failed; });
  }).then(function (fails) {
    broadcast({ type: 'precache-done', total: total, failed: fails });
    return fails;
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      return precacheAll(cache);
    }).then(function () {
      return self.skipWaiting();
    }).catch(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE_VERSION) { return caches.delete(k); }
        return Promise.resolve(false);
      }));
    }).then(function () {
      return self.clients.claim();
    }).then(function () {
      broadcast({ type: 'cache-ready', cache: CACHE_VERSION });
    })
  );
});

/* キャッシュファースト。
   画面（ナビゲーション）だけは新しい版をすぐ受け取れるようネットワーク優先で、
   圏外ならキャッシュの index.html を返す。 */
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') { return; }

  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) { return; }
  var scopePath = new URL('./', self.location.href).pathname;
  if (url.pathname.indexOf(scopePath) !== 0) { return; }

  var isNav = (req.mode === 'navigate');

  event.respondWith(
    caches.open(CACHE_VERSION).then(function (cache) {
      if (isNav) {
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            cache.put(req, copy).catch(function () {});
            // 圏外で開いたときの画面も最新にしておく
            cache.put('./index.html', res.clone()).catch(function () {});
            return res;
          }
          throw new Error('bad status');
        }).catch(function () {
          return cache.match('./index.html', { ignoreSearch: true }).then(function (hit) {
            if (hit) { return hit; }
            return cache.match('./', { ignoreSearch: true }).then(function (root) {
              if (root) { return root; }
              return new Response('オフラインです。電波のある場所で一度開いてください。', {
                status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
              });
            });
          });
        });
      }

      return cache.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) { return hit; }
        return fetch(req).then(function (res) {
          if (res && res.ok) { cache.put(req, res.clone()).catch(function () {}); }
          return res;
        });
      });
    })
  );
});

self.addEventListener('message', function (event) {
  var data = event.data || {};
  if (data.type === 'ping') {
    broadcast({ type: 'cache-ready', cache: CACHE_VERSION });
  }
});
