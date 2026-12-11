// Example: how Zero's website (Lucky Original Export) calls the 1688 Scraper API.
// ⚠️ SECURITY: run this code on the WEBSITE SERVER (Node), NOT in browser JS.
// Never put API_KEY in client-side code — anyone could read it and use your quota.
// The browser talks to YOUR server; your server talks to this API with the key.
//
// Env on the website server:
//   SCRAPER_API_BASE=https://<your-railway-or-vps-host>
//   SCRAPER_API_KEY=<same key as api/.env>

const BASE = process.env.SCRAPER_API_BASE || 'http://localhost:3000';
const KEY = process.env.SCRAPER_API_KEY; // server-side env only

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { 'X-API-Key': KEY, ...(options.headers || {}) },
  });
  const body = await res.json();
  if (!body.ok) {
    // Live-mode network failure looks like:
    // { ok:false, code:'NETWORK_ERROR', message:'1688 unreachable from this server ...' }
    // Show the visitor a friendly message, never the raw error.
    throw new Error(`${body.code}: ${body.message}`);
  }
  return body.data;
}

// 1. Keyword search (e.g. a "Find on 1688" box on the website)
async function searchJackets() {
  const data = await api('/v1/search?keyword=denim%20jacket&max=20&sort=best-selling');
  // data.offers -> [{ offerId, title, image, price, priceTiers, moq, supplier, ... }]
  return data.offers;
}

// 2. Product detail page (prices, sizes, MOQ)
async function offerDetail(offerId) {
  const data = await api(`/v1/offer/${offerId}`);
  // data has priceTiers, attributes, packageInfo, skus, supplier
  return data;
}

// 3. Image search — the WEBSITE SERVER receives the upload, forwards it.
// (Express example: the browser POSTs the file to your server; your server
// re-sends it to the scraper API with FormData — the key stays server-side.)
async function imageSearch(fileBuffer, filename) {
  const form = new FormData();
  form.append('image', new Blob([fileBuffer]), filename);
  const res = await fetch(`${BASE}/v1/image-search?max=20`, {
    method: 'POST',
    headers: { 'X-API-Key': KEY },
    body: form,
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`${body.code}: ${body.message}`);
  return body.data;
}

// 4. Supplier check before showing a factory
async function suppliers(keyword) {
  return api(`/v1/suppliers/search?keyword=${encodeURIComponent(keyword)}&factory_only=1`);
}

module.exports = { searchJackets, offerDetail, imageSearch, suppliers };

// Quick self-test (node website-example.js) — needs the API running in mock mode:
if (require.main === module) {
  (async () => {
    console.log('search:', (await searchJackets()).length, 'offers');
    console.log('offer:', (await offerDetail('628196518518')).title);
  })().catch((e) => { console.error('API call failed:', e.message); process.exit(1); });
}
