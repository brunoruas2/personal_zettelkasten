/// <reference lib="webworker" />
// Custom additions to the Workbox service worker.
// @ducanh2912/next-pwa prepends this file before the generated Workbox code,
// so our fetch handler takes precedence for navigation requests.

export {}; // make this a module so 'self' refers to ServiceWorkerGlobalScope
declare const self: ServiceWorkerGlobalScope;

const SHELL_CACHE = 'zettelkasten-shell-v1';
// Cache de HTML por rota da era das páginas por zettel (`/zettel/:id`). A
// galáxia é uma rota só (o shell); o activate apaga o que ficou em quem já
// tinha instalado.
const LEGACY_ROUTES_CACHE = 'zettelkasten-routes-v1';
// Cache do antigo editor de desenho (Excalidraw vendorizado, ~7 MB). O editor foi
// trocado por um canvas próprio; o activate apaga o que ficou em quem já instalou.
const LEGACY_EXCALIDRAW_CACHE = 'zettelkasten-excalidraw-v1';

// Soundfont de piano do abcjs: um mp3 por nota (88, ~2,2 MB). Cache próprio, fora do
// `zettelkasten-shell-` para o activate não apagá-lo a cada deploy.
const ABC_SOUND_CACHE = 'zettelkasten-abc-sound-v1';
const ABC_SOUND_PREFIX = '/vendor/abc-soundfont/acoustic_grand_piano-mp3/';
const ABC_SOUND_NOTES = (() => {
  const names = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const out: string[] = ['A0', 'Bb0', 'B0'];
  for (let oct = 1; oct <= 7; oct++) for (const n of names) out.push(`${n}${oct}`);
  out.push('C8');
  return out;
})();

// HTML das páginas de zettel público (`/publico/<token>`), para abrirem sem rede.
// Fora do prefixo do shell: o activate não o apaga. A página também grava aqui.
const PUBLIC_CACHE = 'zettelkasten-public-v1';

// Pre-cache the app shell on every SW install/update.
self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      // ~88 arquivos opcionais: falha de rede aqui não pode derrubar a instalação
      // do SW. O que faltar é completado pelo cache-first do `fetch` abaixo.
      caches
        .open(ABC_SOUND_CACHE)
        .then((cache) => cache.addAll(ABC_SOUND_NOTES.map((n) => `${ABC_SOUND_PREFIX}${n}.mp3`)))
        .catch(() => undefined),
      caches
        .open(SHELL_CACHE)
        .then((cache) => cache.addAll(['/', '/vendor/plantuml/plantuml.js', '/vendor/plantuml/viz-global.js'])),
      // Mermaid é grande (~5 MB) e opcional: uma falha de rede aqui não pode
      // derrubar a instalação do SW, então fica fora do addAll atômico acima.
      caches
        .open(SHELL_CACHE)
        .then((cache) => cache.add('/vendor/mermaid/mermaid.min.js'))
        .catch(() => undefined),
    ]),
  );
});

// Remove stale shell caches on activate (and the legacy Excalidraw and
// per-route caches).

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter(
            (k) =>
              (k.startsWith('zettelkasten-shell-') && k !== SHELL_CACHE) ||
              k === LEGACY_EXCALIDRAW_CACHE ||
              k === LEGACY_ROUTES_CACHE,
          )
          .map((k) => caches.delete(k)),
      ),
    ),
  );
});

// Intercept hard navigation requests (full page load, PWA launch, window.location.href).
//
// Strategy:
//   Online  → fetch from network. A successful load of `/` (ZK//OS, with
//             or without `?z=`) refreshes the shell copy, so the offline shell
//             follows deploys. Nothing is cached per URL — `?z=<id>` would
//             otherwise create one entry per zettel.
//   Offline → serve the shell (`/`) for any navigation; ZK//OS renders
//             from IndexedDB. If nothing is cached, serve a minimal HTML.
//
// Why we do NOT use Response.redirect('/', 302) as a fallback:
//   On iOS Safari in standalone PWA mode, the browser does NOT re-route the
//   redirect back through the service worker — it makes a bare network request
//   to '/' which fails in airplane mode and shows the native "Safari cannot
//   open the page because the iPhone is not connected to the internet" alert.
//   Serving the shell HTML directly avoids this iOS Safari bug entirely.
//
// Why we search only our own caches (not caches.match without a cacheName):
//   Workbox also caches requests at zettel URLs — in particular the RSC payload
//   (Content-Type: text/x-component) for soft navigation. A bare caches.match()
//   may return that RSC response instead of HTML, causing a blank/broken page.
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Stream SSE do tempo real: o Workbox (registrado depois deste listener) tem
  // NetworkFirst para todo GET /api/ e tentaria gravar no cache uma resposta
  // que nunca termina, retendo os eventos. Parar a propagação esconde o request
  // do Workbox; sem respondWith, o navegador faz o fetch nativo.
  if (request.method === 'GET' && new URL(request.url).pathname === '/api/events') {
    event.stopImmediatePropagation();
    return;
  }

  // API do zettel público: pelo mesmo caminho. O NetworkFirst do Workbox
  // devolveria resposta velha sem rede, e a página acharia que está online.
  if (new URL(request.url).pathname.startsWith('/api/public/')) {
    event.stopImmediatePropagation();
    return;
  }

  // Notas do soundfont: cache-first; o que não veio no precache entra no primeiro uso.
  if (request.method === 'GET' && new URL(request.url).pathname.startsWith(ABC_SOUND_PREFIX)) {
    event.respondWith(
      caches.open(ABC_SOUND_CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone()).catch(() => undefined);
        return response;
      }),
    );
    return;
  }

  if (request.mode !== 'navigate') return;

  const { pathname } = new URL(request.url);
  // Let API requests go through normally (they have their own error handling).
  if (pathname.startsWith('/api/')) return;

  // Zettel público: offline devolve a própria página guardada, nunca o shell do app.
  if (pathname.startsWith('/publico/')) {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response.ok && response.type === 'basic' && !response.redirected) {
            const cache = await caches.open(PUBLIC_CACHE);
            cache.put(pathname, response.clone()).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const hit = await caches.match(pathname, { cacheName: PUBLIC_CACHE });
          return (
            hit ??
            new Response('<!doctype html><meta charset="utf-8"><p>Sem sinal. Abra este link uma vez com internet.</p>', {
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            })
          );
        }),
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then(async (response) => {
        // Skip non-OK, redirects, and opaque (cross-origin) responses.
        if (pathname === '/' && response.ok && response.type === 'basic' && !response.redirected) {
          const cache = await caches.open(SHELL_CACHE);
          // Fire-and-forget: don't delay the response for caching
          cache.put('/', response.clone()).catch(() => {
            // ignore QuotaExceededError and other storage errors
          });
        }
        return response;
      })
      .catch(async () => {
        // Network failed (offline).
        // Search only our managed caches to avoid accidentally serving an RSC
        // payload (text/x-component) that Workbox cached at the same URL.
        // Any route offline → the app shell (old links like /zettel/:id
        // included: their redirect is server-side).
        const shell = await caches.match('/', { cacheName: SHELL_CACHE });
        if (shell) return shell;

        // Last resort: should never be reached if the install event succeeded.
        return new Response(
          '<!doctype html><html><body><p>Offline — abra o app quando estiver conectado para carregar o conteúdo.</p></body></html>',
          { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }),
  );
});
