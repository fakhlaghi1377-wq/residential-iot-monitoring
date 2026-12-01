const PREFIX = "residential-iot-monitoring-surveys-";
const CACHE = PREFIX + "v3";
const ASSETS = [
  "index.html",
  "daily.html",
  "survey.css",
  "daily.css",
  "survey.js",
  "daily.js",
  "survey-config.js",
  "cloud-survey.js",
  "register-sw.js",
  "window-open.png",
  "icons/activity-high.png",
  "icons/activity-low.png",
  "icons/activity-medium.png",
  "icons/air-fresh.png",
  "icons/air-normal.png",
  "icons/air-stuffy.png",
  "icons/airflow-no.png",
  "icons/airflow-yes.png",
  "icons/bedroom.png",
  "icons/claim-no.png",
  "icons/claim-unsure.png",
  "icons/claim-yes.png",
  "icons/clothing-light.png",
  "icons/clothing-normal.png",
  "icons/clothing-very-light.png",
  "icons/clothing-very-warm.png",
  "icons/clothing-warm.png",
  "icons/comfort-bad.png",
  "icons/comfort-comfortable.png",
  "icons/comfort-good.png",
  "icons/comfort-neutral.png",
  "icons/comfort-uncomfortable.png",
  "icons/hero-window.png",
  "icons/home-office.png",
  "icons/hvac-vent.png",
  "icons/kitchen.png",
  "icons/light-high.png",
  "icons/light-low.png",
  "icons/light-suitable.png",
  "icons/living-room.png",
  "icons/one-person.png",
  "icons/other.png",
  "icons/preference-cooler.png",
  "icons/preference-no-change.png",
  "icons/preference-same.png",
  "icons/preference-warmer.png",
  "icons/reason-cold.png",
  "icons/reason-fresh-air.png",
  "icons/reason-habit.png",
  "icons/reason-humidity.png",
  "icons/reason-hvac.png",
  "icons/reason-noise.png",
  "icons/reason-odor.png",
  "icons/reason-other.png",
  "icons/reason-outdoors.png",
  "icons/reason-pollution.png",
  "icons/reason-privacy.png",
  "icons/reason-security.png",
  "icons/reason-temperature-comfortable.png",
  "icons/reason-warm.png",
  "icons/reason-weather.png",
  "icons/satisfaction-dissatisfied.png",
  "icons/satisfaction-neutral.png",
  "icons/satisfaction-satisfied.png",
  "icons/sleep-alert.png",
  "icons/sleep-high.png",
  "icons/sleep-low.png",
  "icons/sleep-medium.png",
  "icons/source-fan.png",
  "icons/source-hvac.png",
  "icons/source-multiple.png",
  "icons/source-unknown.png",
  "icons/source-window.png",
  "icons/temperature-cold.png",
  "icons/temperature-neutral.png",
  "icons/temperature-warm.png",
  "icons/three-people.png",
  "icons/two-people.png",
  "icons/window-closed-by-other.png",
  "icons/window-closed.png",
  "icons/window-not-closed.png",
  "icons/window-open.png"
];
const urls = new Set(ASSETS.map(p => new URL(p, self.registration.scope).href));
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([...urls].map(url => new Request(url, {cache:"reload"})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  url.search = ""; url.hash = "";
  if (url.href === self.registration.scope) url.pathname += "index.html";
  if (!urls.has(url.href)) return;
  // Only public static assets are cached, never token-bearing request URLs.
  event.respondWith((async () => {
    try { return await fetch(req, {cache:"no-cache"}); }
    catch (_) {
      const cached = await (await caches.open(CACHE)).match(url.href);
      return cached || Response.error();
    }
  })());
});
