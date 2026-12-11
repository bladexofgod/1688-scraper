// Reviews probe — TESTED 2026-12-10 (see TEST_REPORT.md "Retest" section).
// 1688-cli v0.1.47 has NO review/rating command, so this small Playwright
// script reads an offer page's review tab directly.
//
// How it works:
// - Reuses the SAME logged-in session 1688-cli uses, but on a COPY of the
//   profile dir (~/.1688/profiles/default -> /tmp/reviews-profile-<pid>),
//   so it never fights the running 1688 daemon for the profile lock.
// - Same network path as 1688-cli: local forward proxy 127.0.0.1:18081
//   (see local-proxy.py) + ignoreHTTPSErrors (egress proxy MITMs TLS).
// - Opens https://detail.1688.com/offer/<offerId>.html, clicks the 评价
//   (reviews) tab if present, and extracts rating / review count /
//   review items. Selectors are best-effort — 1688 changes its pages
//   often; the saved JSON always includes a page-text snippet so a
//   failed extraction can be diagnosed from the output alone.
//
// Usage (login + a successful offer probe must already exist):
//   ALLOW_UNTESTED_REVIEWS=1 node reviews-probe.mjs <offerId>
// Output: output/reviews-<offerId>-<ts>.json (and the same JSON on stdout).
// One attempt only per run; the caller should pace live calls >=60s apart.

if (process.env.ALLOW_UNTESTED_REVIEWS !== "1") {
  console.error(
    "reviews-probe.mjs: set ALLOW_UNTESTED_REVIEWS=1 only after login + a successful offer probe (see README section 5)."
  );
  process.exit(2);
}

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The local forward proxy (127.0.0.1:18081) exists only on hosts that need
// it (the dev VM's egress proxy rejects Chromium's sockets). On a direct
// VPS there is no local proxy — detect it and go direct instead.
async function localProxyAlive() {
  if (process.env.REVIEWS_NO_PROXY === "1") return false;
  return new Promise((resolve) => {
    const s = net.connect(18081, "127.0.0.1");
    s.on("connect", () => { s.destroy(); resolve(true); });
    s.on("error", () => resolve(false));
    setTimeout(() => { s.destroy(); resolve(false); }, 2000);
  });
}

const offerId = process.argv[2];
if (!offerId || !/^\d+$/.test(offerId)) {
  console.error("usage: ALLOW_UNTESTED_REVIEWS=1 node reviews-probe.mjs <offerId>");
  process.exit(2);
}

const SCRAPER_DIR = path.dirname(fileURLToPath(import.meta.url));
const HOME = process.env.HOME || os.homedir();

// playwright-core ships inside this project's node_modules (via 1688-cli).
let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  try {
    ({ chromium } = await import(
      path.join(SCRAPER_DIR, "node_modules", "playwright-core", "index.mjs")
    ));
  } catch {
    console.error(
      "playwright-core not found in this folder's node_modules. Run `npm i` here first."
    );
    process.exit(2);
  }
}

const CHROME = path.join(
  HOME,
  ".cache/ms-playwright/chromium-1255/chrome-linux64/chrome"
);
const SRC_PROFILE = path.join(HOME, ".1688/profiles/default");
const TMP_PROFILE = path.join(os.tmpdir(), `reviews-profile-${process.pid}`);
const TS = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = path.join(SCRAPER_DIR, "output", `reviews-${offerId}-${TS}.json`);
fs.mkdirSync(path.join(SCRAPER_DIR, "output"), { recursive: true });

const result = {
  offerId,
  url: `https://detail.1688.com/offer/${offerId}.html`,
  status: "unknown",
  rating: null,
  reviewCount: null,
  reviews: [],
  tabClicked: false,
  pageTextSnippet: "",
};

let ctx = null;
try {
  if (!fs.existsSync(SRC_PROFILE)) throw new Error(`logged-in profile not found: ${SRC_PROFILE}`);
  if (!fs.existsSync(CHROME)) throw new Error(`Chromium not found: ${CHROME}`);
  fs.cpSync(SRC_PROFILE, TMP_PROFILE, { recursive: true });
  const useProxy = await localProxyAlive();
  ctx = await chromium.launchPersistentContext(TMP_PROFILE, {
    headless: true,
    executablePath: CHROME,
    proxy: useProxy ? { server: "http://127.0.0.1:18081" } : undefined,
    ignoreHTTPSErrors: useProxy,
    viewport: { width: 1280, height: 900 },
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    args: ["--no-sandbox", "--disable-blink-features=AutomationControlled"],
  });
  const page = await ctx.newPage();
  await page.goto(result.url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(5000);
  const finalUrl = page.url();
  if (/login|signin/i.test(finalUrl)) {
    result.status = "login_redirect";
    result.pageTextSnippet = "Offer page redirected to a login page — session copy not accepted.";
  } else if (/punish|_____tmd_____/.test(finalUrl)) {
    result.status = "punish_page";
    result.pageTextSnippet = "1688 showed its punish/risk-control page.";
  } else {
    // Try to open the 评价 (reviews) tab.
    const tab = page.locator("text=评价").first();
    try {
      if (await tab.isVisible({ timeout: 5000 })) {
        await tab.click({ timeout: 5000 });
        result.tabClicked = true;
        await page.waitForTimeout(4000);
      }
    } catch {
      // No clickable 评价 tab — fall through to whole-page extraction.
    }
    const text = await page.evaluate(() => document.body.innerText || "");
    result.pageTextSnippet = text.slice(0, 3000);
    // Rating: the offer page shows it as a bare decimal just before the
    // tag counts, e.g. "4.3\n质量挺好的3\n客服很热情3". Fall back to "4.8分".
    const ratingM =
      text.match(/(\d\.\d)\s*\n\s*质量挺好的/) || text.match(/(\d\.\d)\s*分/);
    if (ratingM) result.rating = parseFloat(ratingM[1]);
    // Review count: "50+人好评" (50+ positive reviews — approximate),
    // else "评价(123)" / "123条评价" / "累计评价 123".
    const plusM = text.match(/(\d+)\+人好评/);
    const countM =
      plusM ||
      text.match(/评价\D{0,6}(\d[\d,]*)/) ||
      text.match(/(\d[\d,]*)\s*条评价/) ||
      text.match(/累计评价\D{0,6}(\d[\d,]*)/);
    if (countM) {
      result.reviewCount = parseInt(countM[1].replace(/,/g, ""), 10);
      if (plusM) result.reviewCountApprox = true;
    }
    // Review items: a review block starts with a masked username line
    // (e.g. "y**2"), then a quantity line ("1件"), then the review text.
    // (Pure string parsing on innerText, so it is testable offline.)
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const items = [];
    for (let i = 0; i < lines.length && items.length < 5; i++) {
      if (!/^[a-zA-Z0-9]\*{2}\d*$/.test(lines[i])) continue;
      const qty = lines[i + 1] || "";
      const body = lines[i + 2] || "";
      if (body.length >= 20) items.push({ author: lines[i], qty, text: body });
    }
    // Fallback: blocks mentioning 好评/中评/差评 with nearby text.
    if (items.length === 0) {
      const blocks = await page.evaluate(() => {
        const out = [];
        const els = [...document.querySelectorAll("div, li")].filter((el) => {
          const t = el.innerText || "";
          return /好评|中评|差评/.test(t) && t.length > 20 && t.length < 600;
        });
        for (const el of els.slice(0, 10)) {
          const t = (el.innerText || "").replace(/\s+/g, " ").trim();
          if (t && !out.includes(t)) out.push(t);
        }
        return out.slice(0, 5);
      });
      for (const t of blocks) items.push({ text: t });
    }
    result.reviews = items;
    result.status =
      result.rating !== null || result.reviewCount !== null || items.length > 0
        ? "ok"
        : "no_reviews_found";
  }
} catch (e) {
  result.status = "error";
  result.pageTextSnippet = String((e && e.message) || e).slice(0, 500);
} finally {
  if (ctx) await ctx.close().catch(() => {});
  fs.rmSync(TMP_PROFILE, { recursive: true, force: true });
}

fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...result, saved: OUT }));
