// Tenta a internet primeiro (pega atualizações); sem internet usa a cópia salva.
const CACHE = "despensa-v1";
const ARQUIVOS = ["./","index.html","familia.js","manifest.json","icon-192.png","icon-512.png",
  "https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS))));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).hostname.endsWith(".supabase.co")) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
