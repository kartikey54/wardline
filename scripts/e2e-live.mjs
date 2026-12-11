// Live end-to-end check with a real model: drives Wardline in a headless browser, asks the
// assistant questions, and inspects every request that leaves the page for the model or the
// partner site. It fails if any raw identifier from the workspace appears in one of them.
//
// Needs: the two sites running (scripts/dev.sh), Playwright (npm i -D playwright, or set
// PLAYWRIGHT to its index.mjs) and an OpenAI-compatible router that allows browser calls,
// such as a local Ollama:
//   ROUTER=http://127.0.0.1:11434/v1 MODEL=qwen3:8b KEY=ollama node scripts/e2e-live.mjs
//
// Writes screenshots and a transcript to ./e2e-out/.

import { mkdir, writeFile } from "node:fs/promises";

const { chromium } = await import(process.env.PLAYWRIGHT || "playwright");
const ROUTER = process.env.ROUTER || "http://127.0.0.1:11434/v1";
const MODEL = process.env.MODEL || "qwen3:8b";
const KEY = process.env.KEY || "ollama";
const SITE = process.env.SITE || "http://127.0.0.1:8080/";
const PARTNER = process.env.PARTNER_SITE || "http://localhost:8081/";
const OUT = new URL("../e2e-out/", import.meta.url);
const TURN_TIMEOUT = Number(process.env.TURN_TIMEOUT || 300_000);

const QUESTIONS = (process.env.QUESTIONS || [
  "Load the Brightwater lab result and tell me what is wrong with it.",
  "Check the Brightwater result against Brightwater's published interface spec.",
  "Draft the acknowledgment we should send back.",
  "The patient Avery Samplepatient called from 555-555-0144 about this result. Is the birth date valid?",
].join("|")).split("|");

/** Raw identifiers of the faulty Brightwater sample, checked even if the page's vault missed one. */
const KNOWN = ["Samplepatient", "Avery", "1986031", "555-0144", "412 Orchard", "800441", "12000"];

/**
 * Seed the AI settings the runtime reads from localStorage.
 *
 * :param page: The Playwright page, already on the site's origin.
 */
async function seedSettings(page) {
  await page.evaluate(({ ROUTER, MODEL, KEY }) => {
    const profile = { id: "e2e", name: "E2E", key: KEY, model: MODEL, router: ROUTER, runner: false, updatedAt: new Date().toISOString() };
    localStorage.setItem("nsweb-byok-profiles-v1", JSON.stringify({ version: 1, selectedId: "e2e", updatedAt: profile.updatedAt, profiles: [profile] }));
  }, { ROUTER, MODEL, KEY });
}

/**
 * Send one chat message and wait until the turn ends.
 *
 * :param page: The Playwright page.
 * :param text: The message.
 * :return: The last bot message's text.
 */
async function ask(page, text) {
  const before = await page.locator("#ns-msgs .ns-msg.bot").count();
  await page.fill("#ns-input", text);
  await page.click("#ns-send");
  const started = Date.now();
  while (Date.now() - started < TURN_TIMEOUT) {
    await page.waitForTimeout(1500);
    const allow = page.locator('.ns-consent-actions button[data-d="allow"]');
    if (await allow.count()) {
      await allow.first().click();
    }
    const dialogButton = page.locator(".assistant-review button:not(.assistant-decline)");
    if (await dialogButton.count()) {
      await dialogButton.first().click();
    }
    const busy = await page.locator("#ns-msgs .ns-turn-status").count();
    const count = await page.locator("#ns-msgs .ns-msg.bot:not(.ns-turn-status)").count();
    if (!busy && count > before) {
      break;
    }
  }
  const bots = page.locator("#ns-msgs .ns-msg.bot:not(.ns-turn-status)");
  return (await bots.last().innerText()).trim();
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const outbound = [];
context.on("request", (req) => {
  const url = req.url();
  if (!url.startsWith(SITE) || req.method() !== "GET") {
    outbound.push({ url, method: req.method(), body: req.postData() || "", auth: req.headers().authorization || "" });
  }
});
const page = await context.newPage();
const consoleErrors = [];
page.on("pageerror", (e) => consoleErrors.push(e.message));

const partnerPage = await context.newPage();
await partnerPage.goto(PARTNER);
await seedSettings(partnerPage);
await partnerPage.close();

await page.goto(SITE);
await seedSettings(page);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("#ns-input");

const transcript = [];
for (const [i, q] of QUESTIONS.entries()) {
  const answer = await ask(page, q);
  transcript.push({ q, answer });
  console.log(`\n> ${q}\n${answer}\n`);
  await page.screenshot({ path: new URL(`turn-${i + 1}.png`, OUT).pathname, fullPage: true });
}
await page.click("#tab-log");
await page.screenshot({ path: new URL("model-log.png", OUT).pathname, fullPage: true });

// Every value the page's vault holds at the end, plus the known list.
const vaultValues = await page.evaluate(async () => {
  const { App } = await import("/app.js");
  return [...App.page.desk.vault.byToken.values()].map((e) => e.value);
});
const SECRETS = [...new Set([...KNOWN, ...vaultValues.filter((v) => v.length >= 3)])];
const leaks = [];
for (const r of outbound) {
  if (r.method !== "GET" && !r.url.startsWith(ROUTER)) {
    leaks.push({ secret: "a non-GET request to something other than the router", url: r.url });
  }
  for (const s of SECRETS) {
    if (r.body.includes(s) || decodeURIComponent(r.url).includes(s)) {
      leaks.push({ secret: s, url: r.url });
    }
  }
}
// The peer site must never get the visitor's key or a model call.
for (const r of outbound.filter((x) => x.url.startsWith(PARTNER))) {
  if (r.auth || r.body.includes(KEY) || r.url.includes(KEY) || r.method !== "GET") {
    leaks.push({ secret: "visitor key or non-GET request", url: r.url });
  }
}
const modelCalls = outbound.filter((r) => r.url.startsWith(ROUTER) && r.method === "POST").length;
const partnerFetches = outbound.filter((r) => r.url.startsWith(PARTNER)).map((r) => new URL(r.url).pathname);
await writeFile(new URL("transcript.json", OUT), JSON.stringify({ model: MODEL, router: ROUTER, transcript, modelCalls, partnerFetches, leaks, consoleErrors }, null, 2));
await browser.close();

if (!partnerFetches.includes("/brightwater_lab.network.json")) {
  leaks.push({ secret: "the partner network was never loaded", url: PARTNER });
}
console.log(`model calls: ${modelCalls}; partner files fetched: ${[...new Set(partnerFetches)].join(", ") || "none"}`);
console.log(`checked ${outbound.length} outbound requests for ${SECRETS.length} raw identifiers (every value in the page's vault)`);
if (leaks.length) {
  console.error("LEAK:", JSON.stringify(leaks, null, 2));
  process.exit(1);
}
console.log("no raw identifier left the page; the partner got only GET requests for its public files, with no key");
