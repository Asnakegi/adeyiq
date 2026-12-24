// End-to-end checks against a local production build, with a mock Google Sheet in place of the real one.
// Never points at production. Needs `npm run build` first and Google Chrome installed.
//   node test/e2e.mjs            (CHROME=/path/to/chrome to override)
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { loadGs } from "./gs-harness.mjs";

const APP = 5300, SHEET = 5301, CDP = 9340;
const BASE = `http://localhost:${APP}`;
const CHROME = process.env.CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const results = [];
const CI = !!process.env.GITHUB_ACTIONS;
// on GitHub Actions each failure is also an annotation, readable on the pull request without opening logs
const annotate = (msg) => { if (CI) console.log(`::error title=e2e::${String(msg).replace(/\r?\n/g, " ").slice(0, 900)}`); };
const check = (ok, msg) => { results.push([ok, msg]); console.log(`  ${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) { fails++; annotate("FAIL " + msg); } };

/* ---------- mock sheet: the REAL scripts/access-requests.gs, run with stand-in Google services ---------- */
const SHEET_KEY = "e2e-signing-key-" + "x".repeat(32);
const gs = loadGs({ key: SHEET_KEY });
const rows = [];
let sheetMode = "ok";
const sheet = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    if (sheetMode === "fail") { res.writeHead(500); return res.end("down"); }
    const out = gs.doPost(b); // verifies signature, timestamp and nonce exactly as Apps Script will
    if (out.ok) { try { rows.push(JSON.parse(JSON.parse(b).payload)); } catch { rows.push({ bad: b }); } }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(out));
  });
}).listen(SHEET);
const waitRow = async (pred, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const r = rows.find(pred); if (r) return r; await sleep(150); } return null; };

/* ---------- app ---------- */
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(APP)], {
  // all test browsers share one address, so allow more usage events per minute than a real visitor gets (60)
  env: { ...process.env, ADEYIQ_SHEET_URL: `http://127.0.0.1:${SHEET}/exec`, ADEYIQ_SHEET_KEY: SHEET_KEY, ADEYIQ_TRACK_PER_MIN: "600", ADEYIQ_ACCESS_CODES: createHash("sha256").update("E2ETESTCODE").digest("hex") }, stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
next.stdout.on("data", (d) => (serverLog += d));
next.stderr.on("data", (d) => (serverLog += d));
const prof = fs.mkdtempSync(path.join(os.tmpdir(), "adeyiq-e2e-"));
let chrome;
function done() { try { if (chrome) chrome.kill(); } catch {} next.kill(); sheet.close(); console.log(fails ? `\n${fails} FAILED of ${results.length}` : `\nAll ${results.length} end-to-end checks passed`); process.exit(fails ? 1 : 0); }
setTimeout(() => { console.log("TIMEOUT"); annotate(`timed out after ${results.length} checks; last: ${results.at(-1)?.[1] || "none"}`); fails++; done(); }, 480000);
for (const ev of ["uncaughtException", "unhandledRejection"])
  process.on(ev, (e) => { console.log(ev, e); annotate(`${ev} after ${results.length} checks: ${e?.stack || e}`); fails++; done(); });

for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/health")).ok) break; } catch {} await sleep(300); }

console.log("\nServer and headers");
const health = await (await fetch(BASE + "/api/health")).json();
check(health.ok && health.sheetConfigured === true, "/api/health reports ok and that the sheet is configured (without its URL)");
check(!JSON.stringify(health).includes("127.0.0.1"), "/api/health does not leak the sheet URL");
const home = await fetch(BASE + "/");
const csp = home.headers.get("content-security-policy") || "";
check(home.status === 200 && csp.includes("frame-ancestors 'self'") && home.headers.get("x-content-type-options") === "nosniff", "home page served with CSP and nosniff headers");
for (const p of ["/build", "/hold-view", "/aircraft-data", "/privacy", "/dashboard"]) check((await fetch(BASE + p)).status === 200, `${p} returns 200`);
for (const p of ["/", "/build", "/adeyiq/xlsx-worker.js", "/vendor/sheetjs/0.20.3/xlsx.full.min.js"]) {
  const h = (await fetch(BASE + p)).headers.get("content-security-policy") || "";
  check(h && !/cdnjs|jsdelivr|unpkg/.test(h) && /worker-src 'self'/.test(h), `${p}: security policy allows no script CDN`);
}
check(/cdnjs.cloudflare.com/.test((await fetch(BASE + "/adeyiq_cargo_optimizer_v4.html")).headers.get("content-security-policy") || ""), "only the legacy optimizer demo may load from cdnjs");
for (const p of ["/", "/build", "/hold-view", "/aircraft-data", "/privacy"]) {
  const s = ((await fetch(BASE + p)).headers.get("content-security-policy") || "").match(/script-src ([^;]*)/)?.[1] || "";
  check(!s.includes("unsafe-inline") && /'sha256-[A-Za-z0-9+/=]{44}'/.test(s), `${p}: inline scripts are allowed by hash, not by 'unsafe-inline'`);
}
{
  const v = await fetch(BASE + "/vendor/sheetjs/0.20.3/xlsx.full.min.js"), t = await v.text();
  const sha = (await import("node:crypto")).createHash("sha256").update(t).digest("hex");
  check(v.status === 200 && sha === "cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41", `self-hosted SheetJS 0.20.3 is served unchanged (sha256 ${sha.slice(0, 12)}…)`);
}
const dash = await (await fetch(BASE + "/dashboard")).text();
check(dash.includes("noindex") && dash.includes("invented sample data"), "demo dashboard is marked noindex and labelled as sample data");

console.log("\nAPI abuse protection (HTTP)");
const ev = (o, h = {}) => fetch(BASE + "/api/track", { method: "POST", body: JSON.stringify(o), headers: { origin: BASE, ...h } });
check((await ev({ event: "open" }, { origin: "https://evil.example" })).status === 403, "cross-site POST to /api/track is refused (403)");
check((await fetch(BASE + "/api/request", { method: "POST", body: JSON.stringify({ name: "x", email: "x@y.zz" }) })).status === 403, "POST to /api/request without Origin is refused (403)");
await ev({ event: "open", visitor: "e2e-bot" }, { "user-agent": "Mozilla/5.0 HeadlessChrome/120" });
check((await ev({ event: "rm -rf" })).status === 400, "unknown event rejected (400)");
check((await ev({ event: "open", detail: "x".repeat(5000) })).status === 413, "oversized body rejected (413)");
check((await ev({ event: "open", page: "/e2e-http", visitor: "e2e-http" })).status === 204, "valid same-origin event accepted (204)");
check(!!(await waitRow((r) => r.visitor === "e2e-http")), "accepted event reaches the sheet");
check(!rows.some((r) => r.visitor === "e2e-bot"), "events from headless or bot browsers are not written");
{
  // straight to the Apps Script, bypassing the website: unsigned, wrongly signed and replayed writes are refused
  const post = (b) => fetch(`http://127.0.0.1:${SHEET}/exec`, { method: "POST", body: JSON.stringify(b) }).then((r) => r.json());
  const n0 = rows.length, crypto = await import("node:crypto");
  const signed = (data, key) => { const ts = Date.now(), nonce = crypto.randomBytes(18).toString("base64url"), payload = JSON.stringify(data); return { v: 1, ts, nonce, payload, sig: crypto.createHmac("sha256", key).update(`${ts}.${nonce}.${payload}`).digest("base64") }; };
  const a = await post({ type: "usage", event: "open", visitor: "attacker" });
  const b = await post(signed({ type: "usage", event: "open", visitor: "attacker" }, "w".repeat(40)));
  const good = signed({ type: "usage", event: "open", visitor: "e2e-replay" }, SHEET_KEY);
  const c1 = await post(good), c2 = await post(good);
  check(!a.ok && !b.ok && c1.ok && !c2.ok && rows.length === n0 + 1, "Apps Script refuses unsigned, wrongly signed and replayed writes; a correctly signed one is accepted once");
}

/* ---------- browser ---------- */
// Ubuntu 24+ runners block the unprivileged namespaces Chrome's sandbox needs; the test only opens the local build
const chromeArgs = ["--headless=new", "--remote-debugging-port=" + CDP, "--user-data-dir=" + prof, "--no-first-run", ...(CI ? ["--no-sandbox"] : []), "about:blank"];
let chromeErr = "";
chrome = spawn(CHROME, chromeArgs, { stdio: ["ignore", "ignore", "pipe"] });
chrome.stderr.on("data", (d) => (chromeErr = (chromeErr + d).slice(-2000)));
chrome.on("error", (e) => (chromeErr += " spawn error: " + e.message));
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) { try { const l = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json(); wsUrl = l.find((t) => t.type === "page")?.webSocketDebuggerUrl; } catch {} await sleep(250); }
if (!wsUrl) { check(false, `Chrome did not start (${CHROME}): ${chromeErr.slice(-600)}`); done(); }
const so = new WebSocket(wsUrl);
await new Promise((r) => (so.onopen = r));
let mid = 0;
const pend = new Map(), pageErrors = [];
so.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === "Log.entryAdded" && m.params.entry.level === "error") pageErrors.push(m.params.entry.text + " " + (m.params.entry.url || ""));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") pageErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  // every request the browser makes, for the privacy checks (URL, body, headers)
  if (m.method === "Network.requestWillBeSent") netLog.push({ url: m.params.request.url, body: m.params.request.postData || "", headers: JSON.stringify(m.params.request.headers || {}) });
};
const netLog = [];
const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); so.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, timeout: 30000 }); if (r.result?.exceptionDetails) throw new Error(expr.slice(0, 80) + ": " + r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
const until = async (expr, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(150); } return false; };
const go = async (u) => { await send("Page.navigate", { url: BASE + u }); await until("document.readyState==='complete'"); await sleep(400); };
await send("Runtime.enable"); await send("Page.enable"); await send("Log.enable"); await send("Network.enable", { maxPostDataSize: 65536 });
// headless Chrome names itself "HeadlessChrome", which the server drops as a bot (checked separately below); present as normal Chrome
const realUA = (await send("Browser.getVersion")).result.userAgent.replace("HeadlessChrome", "Chrome");
await send("Emulation.setUserAgentOverride", { userAgent: realUA });

console.log("\nModule 2: access code, rate, priority, currency");
{
  await go("/build");
  await js("localStorage.removeItem('adeyiq-m2');localStorage.removeItem('adeyiq-ships')");
  await go("/build");
  const shown = (id) => js("(()=>{const e=document.getElementById('" + id + "');return !!e&&e.getBoundingClientRect().height>0})()");
  await js("document.getElementById('addPanel').hidden&&document.getElementById('addToggle').click()");
  check(!(await shown("sRate")) && !(await shown("m2Bar")), "Module 2 fields are hidden until it is unlocked");
  const tryCode = async (c) => { await js("(()=>{document.getElementById('m2Btn').click();document.getElementById('m2Code').value=" + JSON.stringify(c) + ";document.getElementById('m2Form').requestSubmit()})()"); await sleep(700); return js("({open:document.getElementById('m2Dlg').open,err:document.getElementById('m2Err').textContent})"); };
  const bad = await tryCode("WRONG-CODE-1");
  check(bad.open && /not valid/.test(bad.err) && !(await shown("sRate")), "a wrong code is refused with a clear message");
  await js("document.getElementById('m2X').click()");
  const rows0 = rows.length;
  const good = await tryCode("e2e-test code");
  check(!good.open && (await shown("sRate")) && (await shown("m2Bar")), "the right code (any case, spaces or dashes) unlocks Module 2");
  const unl = await waitRow((r) => r.event === "module 2 unlocked");
  check(!!unl && !JSON.stringify(rows.slice(rows0)).toUpperCase().includes("E2ETESTCODE"), "the sheet gets a 'module 2 unlocked' row, never the code");
  await js("(()=>{const s=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))};s('sAwb','000-12345675');s('sNat','Flowers');s('sPcs','4');s('sWt','200');s('sL','100');s('sW','40');s('sH','30');s('sRate','2.6');s('sPrio','contract');document.getElementById('fSubmit').click()})()");
  await sleep(600);
  const saved = await js("JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').map(s=>[s.rate,s.prio])");
  check(JSON.stringify(saved) === JSON.stringify([[2.6, "contract"]]), "a typed rate and priority are saved on this device");
  await js("(()=>{const c=document.getElementById('m2Cur');c.value='KES';c.dispatchEvent(new Event('change'))})()");
  await js("document.getElementById('listPanel').hidden&&document.getElementById('listToggle').click()");
  check(await js("document.getElementById('cargo').innerText.includes('KES 2.60/kg')&&document.getElementById('cargo').innerText.includes('Contract')"), "the cargo list shows the rate in the flight's currency and the priority");
  check(await js("document.getElementById('cargo').innerText.includes('× 200 kg = KES 520')"), "each shipment shows chargeable kg × rate = revenue");
  check(await js("/Revenue planned to fly KES 520/.test(document.getElementById('m2Sum').innerText)&&/1 of 1 shipments have a rate/.test(document.getElementById('m2Sum').innerText)"), "the Module 2 bar shows the flight's revenue and how many shipments have a rate");
  check(await js("(()=>{const c=document.querySelector('#strip .uchip');if(c)c.click();const t=document.getElementById('info').innerText;return t.includes('Revenue (Module 2)')&&t.includes('KES 520 · KES 2.60 per chargeable kg')})()"), "the ULD panel shows the revenue on that ULD");
  await js("document.getElementById('toLoad').click()"); await sleep(1500);
  check(await js("document.getElementById('stats').innerText.replace(/\\s+/g,' ').includes('KES 520 revenue on board')"), "step 2 shows the revenue on board");
  await js("document.getElementById('st1').click()"); await sleep(300);
  await go("/build");
  check(await js("JSON.parse(localStorage.getItem('adeyiq-m2')).cur==='KES'&&!!document.querySelector('body.m2on')"), "unlock and currency survive a reload");
  const csv = "AWB,Goods,Pieces,Weight kg,L,W,H,Rate per kg,Priority\n000-10079193,Mail bags,2,40,60,40,40,\"3,10\",MAL\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(csv) + "],'m2.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  check(await js("JSON.parse(localStorage.getItem('adeyiq-ships')).some(s=>s.awb==='000-10079193'&&s.rate===3.1&&s.prio==='mail')"), "Rate and Priority columns are imported from a file");
  // step 3: three 3-tonne pallets, room for two (7,000 kg payload). Heaviest first leaves the Contract one behind;
  // revenue first keeps Contract, then loads the higher-revenue pallet: KES 16,000 instead of KES 15,600
  await js("localStorage.removeItem('adeyiq-ships')");
  await go("/build");
  const csv3 = "AWB,Goods,Pieces,Weight kg,L,W,H,Rate per kg,Priority\n000-20000011,Machine parts,1,3200,120,100,100,1,\n000-20000022,Contract cargo,1,3000,120,100,100,1.2,Contract\n000-20000033,Spare engines,1,3100,120,100,100,4,\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(csv3) + "],'m3.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  await js("document.getElementById('toLoad').click()"); await sleep(1200);
  await js("(()=>{const p=document.getElementById('payMax');p.value='7000';p.dispatchEvent(new Event('change'))})()"); await sleep(800);
  const cmp = () => js("(document.getElementById('m2Cmp')||{}).innerText||''");
  const offAwbs = () => js("[...document.querySelectorAll('#cargo .ship')].filter(e=>e.querySelector('.chip.dg')&&/not loaded/.test(e.querySelector('.t').innerText)).map(e=>e.querySelector('.t').innerText.replace('not loaded','').trim()).join(',')");
  const c1 = await cmp();
  check(await js("document.getElementById('m2Rev').checked") && c1.includes("Revenue first: KES 16,000 flies instead of KES 15,600 with heaviest first (+KES 400)") && c1.includes("no Contract or Mail left behind (heaviest first: 1 ULD)"), "revenue first keeps Contract on board and shows before/after: " + c1);
  check((await offAwbs()) === "Machine parts", "revenue first leaves the low-revenue Normal pallet behind, not the Contract one");
  check(await js("document.getElementById('stats').innerText.replace(/\\s+/g,' ').includes('+KES 400 vs heaviest first')"), "step 2 shows the revenue gained against heaviest first");
  // step 4: the revenue report prints on its own; the ramp load plan never shows money
  const printed = (btn) => js("(()=>{const w={h:'',document:{open(){},write(x){w.h+=x},close(){}},focus(){},print(){}};const o=window.open;window.open=()=>w;document.getElementById('" + btn + "').click();window.open=o;return w.h})()");
  const rep = await printed("m2Prt");
  check(rep.includes("Revenue report · Module 2") && rep.includes("Revenue by position") && rep.includes("Revenue by shipment") && rep.includes("Contract cargo") && rep.includes("Left behind")
    && rep.includes("Used: <b>revenue first</b>. Revenue first flies KES 16,000, heaviest first KES 15,600 (difference +KES 400)") && rep.includes("not an invoice"), "the revenue report has positions, shipments, status and the before/after of the offload order");
  const lp = await printed("prtFlight");
  check(lp.includes("Flight load plan") && !lp.includes("KES") && !/revenue/i.test(lp), "the load plan for the ramp shows no revenue");
  // P1: floor rate, surcharges, still-sellable space, rate sheet
  const setIn = (id, v) => js("(()=>{const e=document.getElementById('" + id + "');e.value='" + v + "';e.dispatchEvent(new Event('change'))})()");
  const sumTxt = () => js("document.getElementById('m2Sum').innerText");
  await setIn("m2Floor", "1.1"); await sleep(600);
  check((await sumTxt()).includes("1 shipment below the KES 1.10 floor") && (await js("[...document.querySelectorAll('#cargo .ship')].some(e=>/Machine parts/.test(e.innerText)&&e.querySelector('.chip.flo'))")), "a floor rate flags the shipment below it in the bar and the cargo list");
  await setIn("m2Fuel", "0.5"); await sleep(600);
  check((await sumTxt()).includes("Revenue planned to fly KES 19,050 (freight KES 16,000 + surcharges KES 3,050)"), "surcharges per chargeable kg are added and shown apart from freight: " + (await sumTxt()).slice(0, 120));
  const freeTxt = await js("(document.getElementById('m2FreeT')||{}).textContent||''");
  check(/^Still sellable on the Boeing 787-9: [\d,]+ kg of payload left/.test(freeTxt) && freeTxt.includes("free positions:") && (await js("!!document.getElementById('m2Copy')")), "the bar shows the space still sellable with a Copy button: " + freeTxt.slice(0, 110));
  const rep2 = await printed("m2Prt");
  check(rep2.includes("Freight KES") && rep2.includes("Surcharges KES") && rep2.includes("Still sellable") && rep2.includes("below floor") && rep2.includes("Max payload reached: ranked by revenue per kg."), "the revenue report shows freight and surcharges apart, the floor, the limit reached and the still-sellable space");
  await setIn("m2Floor", ""); await setIn("m2Fuel", ""); await sleep(600);
  check(JSON.stringify(JSON.parse(await js("localStorage.getItem('adeyiq-m2')")).chg) === JSON.stringify({ min: 0, fuel: 0, sec: 0, dg: 0 }), "cleared charges are saved as none");
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File(['AWB,Goods,Pieces,Weight kg,L,W,H\\n000-20000044,Fresh flowers,10,200,100,40,30\\n'],'norate.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File(['Our rates\\nGoods,SHC,Rate per kg,Priority\\n,,1.20,\\nflowers,,2.60,Contract\\n'],'rates.csv'));const f=document.getElementById('m2RsFile');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  const fl = await js("JSON.parse(localStorage.getItem('adeyiq-ships')).filter(s=>s.awb==='000-20000044').map(s=>[s.rate,s.prio])");
  check(JSON.stringify(fl) === JSON.stringify([[2.6, "contract"]]) && (await js("JSON.parse(localStorage.getItem('adeyiq-ships')).find(s=>s.awb==='000-20000011').rate")) === 1, "a rate sheet fills shipments without a rate (goods line beats the default) and keeps typed rates");
  await js("(()=>{const r=[...document.querySelectorAll('#cargo .ship')].find(e=>e.innerText.includes('000-20000044'));if(r)r.querySelector('[data-del]').click()})()"); await sleep(800);
  check(!(await js("JSON.parse(localStorage.getItem('adeyiq-ships')).some(s=>s.awb==='000-20000044')")), "the extra shipment is removed again");
  await js("(()=>{const r=document.getElementById('m2Rev');r.checked=false;r.dispatchEvent(new Event('change'))})()"); await sleep(800);
  const c2 = await cmp();
  check(c2.startsWith("Max payload reached: ranked by revenue per kg. Heaviest first is used. Revenue first would fly KES 16,000") && (await offAwbs()) === "Contract cargo" && JSON.parse(await js("localStorage.getItem('adeyiq-m2')")).rev === false, "switched off: the normal heaviest-first plan, the comparison stays and the choice is saved: " + c2.slice(0, 160) + " | off: " + (await offAwbs()));
  await js("(()=>{const r=document.getElementById('m2Rev');r.checked=true;r.dispatchEvent(new Event('change'))})()"); await sleep(500);
  await js("document.getElementById('payReset').click()"); await sleep(800);
  check(!(await cmp()) && (await offAwbs()) === "", "with room for all three, nothing is left behind and no comparison is shown");
  await js("document.getElementById('st1').click()"); await sleep(300);
  await js("document.getElementById('m2Lock').click()");
  check(!(await shown("sRate")) && (await js("JSON.parse(localStorage.getItem('adeyiq-ships')).some(s=>s.rate>0)")), "Lock hides Module 2 again and keeps the rates");
  await js("localStorage.removeItem('adeyiq-m2');localStorage.removeItem('adeyiq-ships')");
}

console.log("\nExpert user test: refused cargo on the aircraft screen, usable height");
{
// a shipment refused at build time stays visible on the aircraft screen and the status is not green
const tower = await load777("AWB,Goods,Pieces,Weight,L,W,H\n000-40000011,Tower,1,900,160,150,320\n000-40000022,Cartons,4,400,100,80,60\n");
const tw = await js("({chips:document.getElementById('hchips').innerText,alerts:document.getElementById('loadAlerts').innerText})");
check(/1 shipment not built/.test(tw.chips) && !/Within limits/.test(tw.chips) && /1 shipment not built into any ULD · 1 pcs · 900 kg/.test(tw.alerts) && tower.st2 === "Balanced ✓ · 1 offloaded", "the 320 cm tower refused at build time is listed on the aircraft screen and the status is not green: " + tw.chips.replace(/\s+/g, " ") + " | " + tower.st2);
// headroom is measured to the 160 cm lower-deck build height, not the 163 cm outer contour
{
  await go("/build"); await js("localStorage.clear()"); await go("/build");
  await js(`(async()=>{const s=document.getElementById('acSel');s.value='B787-9';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400));
    const b0=document.getElementById('st1s').textContent;const dt=new DataTransfer();dt.items.add(new File(['AWB,Goods,Pieces,Weight,L,W,H\\n000-40000033,Case,1,250,90,80,160\\n'],'h.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
    await new Promise(r=>{const iv=setInterval(()=>{if(document.getElementById('st1s').textContent!==b0){clearInterval(iv);r()}},30)});await new Promise(r=>setTimeout(r,500))})()`);
  const hd = await js("document.body.innerText.match(/Clears contour[^\\n]*/)?.[0]||''");
  check(/0 cm to spare under the 160 cm build height \(outer contour 163 cm\)/.test(hd), "a 160 cm case shows no room to spare under the 160 cm build height: " + hd);
}
// one volume basis on both steps: usable volume (contour x packing efficiency), and it says so
{
  const v1 = await js("(document.body.innerText.match(/Volume fill\\s*([\\d.]+)%[^\\n]*/)||[])[0]||''");
  await js("document.getElementById('toLoad').click()"); await sleep(4000);
  const v2 = await js("(()=>{const b=document.getElementById('bVol');return b?b.textContent+' '+b.nextElementSibling.textContent:''})()");
  const p1 = Number((v1.match(/([\d.]+)%/) || [])[1]), p2 = Number((v2.match(/^(\d+)%/) || [])[1]);
  check(/m³ usable: [\d.]+ m³ contour × 85% packing/.test(v1) && /of [\d.]+ m³ usable volume/.test(v2) && Math.abs(p1 - p2) <= 1, "build-up and aircraft steps show the same volume figure on the same basis: " + v1 + " | " + v2);
}
// touch screen: a tap adds or removes a box without Ctrl or Shift
{
  await go("/build"); await js("localStorage.clear()"); await go("/build");
  const tap = await js(`(async()=>{const s=document.getElementById('acSel');s.value='B787-9';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400));
    const b0=document.getElementById('st1s').textContent;const dt=new DataTransfer();dt.items.add(new File(['AWB,Goods,Pieces,Weight,L,W,H\\n000-40000055,Cartons,3,90,60,40,40\\n'],'t.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
    await new Promise(r=>{const iv=setInterval(()=>{if(document.getElementById('st1s').textContent!==b0){clearInterval(iv);r()}},30)});await new Promise(r=>setTimeout(r,500));
    const iso=document.getElementById('iso'),hit=i=>{const g=iso.querySelector('[data-i="'+i+'"]');g.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch'}));g.dispatchEvent(new MouseEvent('click',{bubbles:true}))};
    hit(0);await new Promise(r=>setTimeout(r,100));hit(1);await new Promise(r=>setTimeout(r,100));const two=document.getElementById('selBar').innerText;
    hit(0);await new Promise(r=>setTimeout(r,100));return two+' | '+document.getElementById('selBar').innerText})()`);
  const tp = tap.replace(/\s+/g, " ").trim();
  check(/^2 pieces selected/.test(tp) && /\| 1 piece selected/.test(tp), "on a touch screen two taps select two boxes and a third tap removes one: " + tap.replace(/\s+/g, " ").slice(0, 120));
}
// home page: the marketplace is described as planned, not live
{
  await go("/");
  const lead = await js("document.querySelector('.lead').innerText");
  check(/marketplace for the unused kilos is planned next/.test(lead) && !/live capacity marketplace/i.test(await js("document.body.innerText")), "the home page calls the capacity marketplace planned, as the module list does: " + lead.slice(0, 120));
  await go("/build");
}
await js("localStorage.clear()");
}

console.log("\nHub plan: connection times, outbound flights, mix of origins");
{
  await go("/build");
  await js("localStorage.removeItem('adeyiq-ships');localStorage.removeItem('adeyiq-hub')");
  await go("/build");
  check(await js("getComputedStyle(document.getElementById('hubCard')).display==='none'"), "the hub plan is hidden until it is opened");
  await js("document.getElementById('hubBtn').click()"); await sleep(400);
  const setF = (i, k, v) => js("(()=>{const e=document.querySelectorAll('#hubFlights [data-k=\"" + k + "\"]')[" + i + "];e.value=" + JSON.stringify(v) + ";e.dispatchEvent(new Event('change',{bubbles:true}))})()");
  for (const [i, no, dst, dep] of [[0, "ADQ601", "NBO", "2027-01-15T14:00"], [1, "ADQ603", "NBO JNB", "2027-01-15T22:00"]]) {
    await js("document.getElementById('hubAdd').click()"); await sleep(200);
    await setF(i, "no", no); await setF(i, "dst", dst); await setF(i, "dep", dep); await sleep(200);
  }
  const csv = "AWB,Goods,Pieces,Weight kg,L,W,H,Origin,Destination,Inbound flight,ETA,Status\n000-30000011,Spare parts,4,400,100,80,60,LOS,NBO,ADQ402,2027-01-15 08:00,Arrived\n000-30000022,Textiles,6,300,80,60,50,ACC,NBO,ADQ404,2027-01-15 09:30,Booked\n000-30000033,Phones,3,150,60,40,40,ACC,NBO,ADQ404,2027-01-15 11:00,Booked\n000-30000044,Machinery,1,500,120,100,90,LOS,JNB,ADQ402,2027-01-15 20:00,Arrived\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(csv) + "],'hub.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  const board = await js("document.getElementById('hubBoard').innerText");
  check(board.includes("ADQ601 → NBO") && /2 shipments · 700 kg/.test(board) && board.includes("from LOS 1, ACC 1") && board.includes("1 booked, not arrived (300 kg)"), "the board shows each outbound flight with its shipments, weight, origin mix and booked loads: " + board.slice(0, 160).replace(/\s+/g, " "));
  check(/ADQ603 → NBO JNB[\s\S]*1 shipment · 150 kg/.test(board) && board.includes("1 shipment without a connection") && board.includes("000-30000044") && board.includes("needs 4h00 MCT"), "a shipment ready 11:00 misses the 14:00 flight (4 h MCT) and goes on the next; one ready too late has no connection");
  check(await js("document.getElementById('cargo').innerText.includes('ACC → NBO on ADQ601')"), "the cargo list shows origin, destination and the connecting flight");
  await js("document.querySelector('[data-hbuild]').click()"); await sleep(1200);
  check((await js("document.getElementById('hubSelTxt').innerText")).includes("Building ADQ601 → NBO: 2 shipments") && (await js("document.getElementById('cargoN').textContent")).startsWith("2 ·") && /ULD/.test(await js("document.getElementById('st1s').textContent")), "Build this flight builds only that flight's mixed cargo");
  await js("document.getElementById('toLoad').click()"); await sleep(1200);
  const hd = await js("document.getElementById('loadTitle').textContent+' | '+document.getElementById('loadSub').textContent");
  check(/^ADQ601 → NBO · /.test(hd) && /Departs 15 Jan/.test(hd) && !/Tonight/.test(hd), "the aircraft header names the outbound flight and its departure, not 'Tonight': " + hd);
  await js("document.getElementById('hubAll').click()"); await sleep(1000);
  const pl = await js("document.getElementById('loadTitle').textContent+' | '+document.getElementById('hchips').innerText+' | '+document.getElementById('loadAlerts').innerText");
  check(/All hub cargo \(not a flight\)/.test(pl) && !/Within limits/.test(pl) && /This is not a flight plan/.test(pl), "all hub cargo pooled on one aircraft is marked as not a flight plan: " + pl.replace(/\s+/g, " ").slice(0, 160));
  await js("document.getElementById('st1').click()"); await sleep(300);
  await js("document.querySelector('[data-hbuild]').click()"); await sleep(1000);
  await js("document.getElementById('hubAll').click()"); await sleep(800);
  check((await js("document.getElementById('cargoN').textContent")).startsWith("4 ·"), "Show all cargo goes back to the whole list");
  await js("document.getElementById('hubOff').click()"); await sleep(400);
  check(await js("getComputedStyle(document.getElementById('hubCard')).display==='none'&&JSON.parse(localStorage.getItem('adeyiq-hub')).flights.length===2"), "closing the hub plan keeps the flights in this browser");
  await js("localStorage.removeItem('adeyiq-ships');localStorage.removeItem('adeyiq-hub')");
}

console.log("\nModule 2 proration: through cargo prorated by distance at the hub");
{
  await go("/build");
  await js("localStorage.removeItem('adeyiq-ships');localStorage.setItem('adeyiq-m2',JSON.stringify({on:true,cur:'USD'}));localStorage.setItem('adeyiq-hub',JSON.stringify({on:true,code:'ADD',flights:[{id:'a',no:'ADQ601',dst:'NBO',dep:'2027-01-15T14:00',ac:'B787-9'}]}))");
  await go("/build");
  const csv = "AWB,Goods,Pieces,Weight kg,L,W,H,Origin,Destination,Rate per kg\n000-40000011,Parts,2,1000,100,80,60,LOS,NBO,2\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(csv) + "],'pro.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  const bar = () => js("document.getElementById('m2Sum').innerText");
  check((await bar()).startsWith("Revenue on this onward leg (from the hub), prorated by distance") && (await js("/this leg \\d+% = USD/.test(document.getElementById('cargo').innerText)")), "with the hub plan on, through cargo counts only its share of the onward leg: " + (await bar()).slice(0, 90));
  const setD = (k, v) => js("(()=>{const e=document.querySelector('#m2Dist [data-dist=\"" + k + "\"]');e.value='" + v + "';e.dispatchEvent(new Event('change',{bubbles:true}))})()");
  check(await js("!!document.querySelector('#m2Dist [data-dist=\"ADD-LOS\"]')&&!!document.querySelector('#m2Dist [data-dist=\"ADD-NBO\"]')"), "the routes of the through cargo are listed with their distance");
  await setD("ADD-LOS", 4000); await sleep(300); await setD("ADD-NBO", 1000); await sleep(500);
  check((await bar()).includes("USD 400") && (await js("document.getElementById('cargo').innerText.includes('this leg 20% = USD 400')")), "own distances: 1,000 of 5,000 km gives the onward leg 20% of USD 2,000");
  await js("(()=>{const e=document.getElementById('m2Leg');e.value='in';e.dispatchEvent(new Event('change'))})()"); await sleep(400);
  await js("(()=>{const e=document.getElementById('m2Cost');e.value='0.5';e.dispatchEvent(new Event('change'))})()"); await sleep(500);
  check((await bar()).startsWith("Revenue on this first leg (to the hub), prorated by distance USD 1,600") && (await bar()).includes("leg cost USD 500 · contribution USD 1,100"), "the first leg gets 80%, and the leg cost gives the contribution: " + (await bar()).slice(0, 140));
  const rep = await js("(()=>{const w={h:'',document:{open(){},write(x){w.h+=x},close(){}},focus(){},print(){}};const o=window.open;window.open=()=>w;document.getElementById('m2Prt').click();window.open=o;return w.h})()");
  check(rep.includes("Proration by distance") && rep.includes("LOS–ADD–NBO: 4,000 + 1,000 km, this leg 80%") && rep.includes("This leg USD") && rep.includes("contribution USD 1,100"), "the revenue report shows the through total, this leg's share, the distances and the contribution");
  check(rep.includes("<h2>Revenue by AWB</h2>") && rep.includes("LOS → ADD → NBO") && rep.includes('>2,000</td><td class="n">1,600 <span style="color:#697386">80%</span></td><td class="n">400 <span style="color:#697386">20%</span></td><td class="n"><b>1,600</b>'), "each AWB shows its total, the prorated revenue of both legs and what this flight earns");
  await js("localStorage.removeItem('adeyiq-ships');localStorage.removeItem('adeyiq-m2');localStorage.removeItem('adeyiq-hub')");
}

console.log("\nCentre load: engines on several main-deck pallet positions");
{
  await go("/build");
  await js("localStorage.removeItem('adeyiq-ships')");
  await go("/build");
  await js("(async()=>{const s=document.getElementById('acSel');s.value='B777F';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400))})()");
  const csv = "AWB,Goods,Pieces,Weight kg,L,W,H,Centre load\n000-50000011,Engine in stand,1,6000,500,300,250,yes\n000-50000022,Spare parts,10,800,100,80,60,\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(csv) + "],'eng.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  check(await js("JSON.parse(localStorage.getItem('adeyiq-ships')).some(s=>s.awb==='000-50000011'&&s.cl===true)"), "a Centre load column is read from a file");
  const note = await js("(()=>{const c=[...document.querySelectorAll('#strip .uchip')].find(b=>b.textContent.includes('PGA'));if(c)c.click();return document.getElementById('info').innerText})()");
  check(note.includes("Centre load") && note.includes("takes both sides of 2 rows (4 PMC positions)"), "the engine's ULD says it takes both sides of 2 rows, 4 PMC positions");
  await js("document.getElementById('addPanel').hidden&&document.getElementById('addToggle').click()");
  check(await js("!!document.getElementById('sCl')"), "Add Cargo has a Centre load option");
  // three wide engine stands, not marked as engines or centre load: all load on the 777F, and only freighters are recommended
  await js("localStorage.removeItem('adeyiq-ships')"); await go("/build");
  await js("(async()=>{const s=document.getElementById('acSel');s.value='B777F';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400))})()");
  const st = "AWB,Goods,Pieces,Weight kg,L,W,H\n000-63766290,ENGINE STAND,2,9000,433,255,155\n,ENGINE STAND,1,4500,433,255,155\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(st) + "],'stands.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  const rec = await js("document.getElementById('rec').innerText");
  check(/^3 ULDs built/.test(await js("document.getElementById('st1s').textContent")) && !(await js("document.getElementById('flagBtn').hidden===false")), "433×255×155 cm stands load as centre loads on the 777F, none out of gauge: " + (await js("document.getElementById('st1s').textContent")));
  check(!/787|A350|A330|737-800 |A320/.test(rec.split("On the")[0]) && /Boeing 7[46]7|777/.test(rec), "only a freighter that can take them is recommended: " + rec.slice(0, 120).replace(/\s+/g, " "));
  await js("localStorage.removeItem('adeyiq-ships')");
}

console.log("\nDeck choice on freighters with a main and a lower deck");
{
  await go("/build");
  await js("localStorage.removeItem('adeyiq-ships')");
  await go("/build");
  const pick = (id) => js("(async()=>{const s=document.getElementById('acSel');s.value='" + id + "';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,500))})()");
  await js("document.getElementById('addPanel').hidden&&document.getElementById('addToggle').click()");
  const shown = () => js("(()=>{const e=document.getElementById('sDeck');return !!e&&e.getBoundingClientRect().height>0})()");
  await pick("B787-9");
  check(!(await shown()), "no deck choice on a passenger aircraft");
  await pick("B777F");
  check(await shown(), "the 777F shows the deck choice next to Load on");
  const csv = "AWB,Goods,Pieces,Weight kg,L,W,H,Deck\n000-70001001,Boxes A,20,800,80,60,50,Main\n000-70001002,Boxes B,20,800,80,60,50,LD\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(csv) + "],'deck.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  check(await js("JSON.stringify(JSON.parse(localStorage.getItem('adeyiq-ships')).map(s=>s.deck))") === JSON.stringify(["main", "lower"]), "a Deck column (Main, LD) is read from a file");
  await js("document.getElementById('listPanel').hidden&&document.getElementById('listToggle').click()");
  check(await js("(()=>{const t=document.getElementById('cargo').innerText;return t.includes('main deck')&&t.includes('lower deck')})()"), "the cargo list shows the deck chosen");
  await js("localStorage.removeItem('adeyiq-ships')");
}

console.log("\nLower-deck overhang: up to 400 cm on a lower-deck PMC with a spacer");
{
  await go("/build");
  await js("localStorage.removeItem('adeyiq-ships')");
  await go("/build");
  await js("(async()=>{const s=document.getElementById('acSel');s.value='B787-9';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400))})()");
  const csv = "AWB,Goods,Pieces,Weight kg,L,W,H\n000-80001001,Long crate,1,600,380,120,100\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(csv) + "],'ldo.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,1500))})()");
  const info = await js("(()=>{const c=document.querySelector('#strip .uchip');if(c)c.click();return document.getElementById('info').innerText})()");
  check(/^1 ULD/.test(await js("document.getElementById('st1s').textContent")) && info.includes("Lower-deck overhang") && info.includes("100 + 23 = 123 cm of the 160 cm allowed") && info.includes("+ 25%"), "a 380 cm crate on a 787-9 loads as a lower-deck overhang with the spacer and the +25% charge");
  check(await js("!!document.getElementById('rLdMax')&&document.getElementById('rLdSp').value==='23'&&document.getElementById('rLdOhg').value==='25'"), "the overhang length, spacer and charge are editable rules");
  const iso = await js("document.getElementById('iso').textContent");
  check(iso.includes("Lower-deck overhang: 31 cm each side on a 23 cm spacer · loaded") && !iso.includes("do not fit") && (await js("document.getElementById('iso').innerHTML.includes('#A87442')")), "the 3D view shows the spacer and the crate centred on it, 31 cm over each side, loaded");
  await js("localStorage.removeItem('adeyiq-ships')");
}

console.log("\nReal flight vs AdeyIQ: a file with an Actual ULD column");
{
  await go("/build");
  await js("localStorage.removeItem('adeyiq-ships');localStorage.removeItem('adeyiq-learn')");
  await go("/build");
  await js("(async()=>{const s=document.getElementById('acSel');s.value='B777F';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400))})()");
  check(await js("document.getElementById('learnPanel').hidden"), "no Actual ULD column: no real-flight panel");
  let csv = "AWB,Goods,Pieces,Weight kg,L,W,H,ULD\n";
  for (let i = 0; i < 10; i++) csv += `000-9100${1000 + i},Skids,6,3600,120,100,132,PMC${91001 + i}AD\n`;
  csv += "000-91002001,Skids,4,2400,120,100,132,\n000-91002002,<img src=x onerror=alert(1)>,20,400,60,40,40,\n";
  await js("(async()=>{const dt=new DataTransfer();dt.items.add(new File([" + JSON.stringify(csv) + "],'real.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,2500))})()");
  const txt = await js("(()=>{const p=document.getElementById('learnPanel');return p.hidden?'':p.innerText})()");
  check(/AdeyIQ is better/.test(txt) && /AdeyIQ loads 2,?800 kg more than the real flight/.test(txt) && /36,?000 kg/.test(txt) && /38,?800 kg/.test(txt) && /B777F · 10 of 12 lines flew/.test(txt), "the panel compares the real flight (10 ULDs, 36,000 kg) with AdeyIQ (38,800 kg, nothing left behind)", txt.slice(0, 300));
  check(await js("document.getElementById('cargo').innerText.includes('real PMC91001AD')"), "the cargo list shows the real ULD of each line");
  await js("document.getElementById('learnSave').click()");
  check(await js("(()=>{const l=JSON.parse(localStorage.getItem('adeyiq-learn')||'[]');return l.length===1&&l[0].verdict==='good'&&l[0].real.ulds===10&&l[0].ade.kg===38800})()"), "Save to learning log keeps the flight in this browser");
  check(await js("!document.querySelector('#learnPanel img')"), "cargo text in the panel is escaped");
  await js("localStorage.removeItem('adeyiq-ships');localStorage.removeItem('adeyiq-learn')");
}

console.log("\nAdd Cargo: several sizes under one AWB");
{
  await go("/build");
  await js("localStorage.removeItem('adeyiq-ships')");
  await go("/build");
  await js("document.getElementById('addPanel').hidden&&document.getElementById('addToggle').click()");
  const set = (id, v) => `(()=>{const e=document.getElementById('${id}');e.value='${v}';e.dispatchEvent(new Event('input'))})();`;
  await js(set("sAwb", "000-12345675") + set("sNat", "Machine parts") + set("sPcs", "2") + set("sWt", "1000") + set("sL", "120") + set("sW", "80") + set("sH", "60"));
  await js("document.getElementById('addSize').click()");
  await js("(()=>{const r=document.querySelector('#sizes .szrow');const v={p:1,l:300,w:100,h:80};for(const k in v){r.querySelector('[data-k=\"'+k+'\"]').value=v[k]}})()");
  check((await js("document.getElementById('sizeHint').textContent")).startsWith("2 sizes under this AWB"), "the form explains how the weight is shared");
  await js("document.getElementById('fSubmit').click()"); await sleep(700);
  const st = JSON.parse(await js("JSON.stringify(JSON.parse(localStorage.getItem('adeyiq-ships')).map(s=>[s.awb,s.pcs,s.l,s.w,s.h,s.wt]))"));
  check(st.length === 2 && st.every((x) => x[0] === "000-12345675") && JSON.stringify(st.map((x) => x.slice(1, 5))) === JSON.stringify([[2, 120, 80, 60], [1, 300, 100, 80]]) && Math.abs(st[0][5] + st[1][5] - 1000) < 0.2 && Math.abs(st[0][5] - 324.3) < 0.2,
    "one AWB with two sizes becomes two lines, the 1,000 kg shared by volume: " + JSON.stringify(st));
  check(await js("document.getElementById('sizes').childElementCount===0"), "the extra size rows are cleared after Add");
  // every other size with its own weight: the form weight is the first size's
  await js(set("sAwb", "000-12345686") + set("sPcs", "1") + set("sWt", "500") + set("sL", "100") + set("sW", "80") + set("sH", "60"));
  await js("document.getElementById('addSize').click()");
  await js("(()=>{const r=document.querySelector('#sizes .szrow');const v={p:3,l:60,w:40,h:40,wt:90};for(const k in v){r.querySelector('[data-k=\"'+k+'\"]').value=v[k]}})()");
  await js("document.getElementById('fSubmit').click()"); await sleep(700);
  const st2 = JSON.parse(await js("JSON.stringify(JSON.parse(localStorage.getItem('adeyiq-ships')).filter(s=>s.awb==='000-12345686').map(s=>[s.pcs,s.wt]))"));
  check(JSON.stringify(st2) === JSON.stringify([[1, 500], [3, 90]]), "with a weight on every other size, each size keeps its own weight: " + JSON.stringify(st2));
  await js("localStorage.removeItem('adeyiq-ships')");
}

console.log("\nThe chosen aircraft is remembered");
{
  await go("/build");
  await js("(async()=>{const s=document.getElementById('acSel');s.value='B777F';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400))})()");
  await go("/build");
  check((await js("document.getElementById('acSel').value")) === "B777F", "after a reload the builder opens on the aircraft chosen last (777F)");
  await js("(async()=>{const s=document.getElementById('acSel');s.value='B787-9';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400))})()");
}

console.log("\nHelp and glossary");
{
  const isOpen = () => js("!!(document.getElementById('adqHelp')||{}).open");
  for (const p of ["/", "/build", "/hold-view", "/aircraft-data", "/privacy"]) {
    await go(p);
    await js("document.querySelector('button[data-help]').click()");
    check(await isOpen(), p + ": the Help button opens the help window");
  }
  await go("/build?help=glossary");
  check(await until("!!(document.getElementById('adqHelp')||{}).open&&document.querySelectorAll('#adqBody dt').length>=90"), "/build?help=glossary opens the glossary");
  const find = (s) => js("(()=>{const q=document.getElementById('adqQ');q.value=" + JSON.stringify(s) + ";q.dispatchEvent(new Event('input'));return document.getElementById('adqBody').innerText})()");
  check(/Cargo Aircraft Only/.test(await find("cao")), "glossary search finds a term by its code");
  check(/^\s*Glossary\s+Contour/i.test(await find("contour")), "the best match comes first");
  await find("<img src=x onerror=window.__x=1>");
  check((await js("typeof window.__x")) === "undefined" && !(await js("!!document.querySelector('#adqBody img')")), "search text is never shown as HTML");
  await js("document.querySelector('[data-tab=tools]').click()");
  const src = fs.readFileSync(new URL("../public/adeyiq/help.js", import.meta.url), "utf8");
  const sels = [...src.slice(src.indexOf("var TOOLS"), src.indexOf("var FAQ")).matchAll(/, "([#.][\w-]+)", "[^"]*"\]/g)].map((m) => m[1]);
  const gone = await js(JSON.stringify(sels) + ".filter(s=>!document.querySelector(s))");
  check(sels.length >= 20 && gone.length === 0, "every tool in Help exists in the builder (" + sels.length + " tools)" + (gone.length ? ": missing " + gone.join(", ") : ""));
  const rows0 = rows.filter((r) => r.event === "load aircraft").length;
  await js("localStorage.removeItem('adeyiq-ships')"); await go("/build"); await js("document.getElementById('sampleBtn').click()");
  await until("!document.getElementById('toLoad').disabled");
  await js("document.querySelector('button[data-help]').click();document.querySelector('[data-tour]').click()");
  let steps = 1;
  while (steps < 20 && (await js("(()=>{const n=document.querySelector('#adqTour [data-step=\"1\"]');if(!n)return false;n.click();return true})()"))) steps++;
  check(steps === 10 && (await js("!document.getElementById('p2').hidden&&!!document.querySelector('.adqSpot')")), "the tour walks through " + steps + " tools in both steps");
  await js("document.querySelector('#adqTour [data-end]').click()");
  check(!(await js("!!document.getElementById('adqTour')||!!document.querySelector('.adqSpot')")), "the tour ends cleanly");
  await sleep(1800);
  check(rows.filter((r) => r.event === "load aircraft").length === rows0, "steps opened by the tour are not counted as usage");
  await js("localStorage.removeItem('adeyiq-ships')");
}

console.log("\nHome page: access request");
await go("/");
check(!!(await waitRow((r) => r.event === "open" && r.page === "/")), "page open is counted through sendBeacon (passes the origin check)");
{
  const about = () => js(`(()=>{const d=document.getElementById('aboutDlg');return d.open&&d.getBoundingClientRect().height>0})()`);
  check(!(await about()), "About is not shown on the page until someone opens it");
  await js(`document.querySelector('.nav [data-about]').click()`);
  check(await about(), "the About link opens the About dialog");
  await js(`document.getElementById('aboutX').click()`);
  check(!(await about()), "the About dialog closes with its × button");
  const links = await js(`[...document.querySelectorAll('#contact .contacts a')].map(x=>x.getAttribute('href'))`);
  check(JSON.stringify(links) === JSON.stringify(["https://wa.me/251946566225", "tel:+251946566225", "https://www.linkedin.com/in/asnake-gizaw-891b80167/"]), "WhatsApp, phone and LinkedIn links are on the home page");
  const hrefs = await js(`[...document.querySelectorAll('a[href]')].map(x=>x.getAttribute('href')).filter(h=>!/^(https:|mailto:|tel:|#|[/])/.test(h))`);
  check(hrefs.length === 0, `every home page link is a site path, anchor or https link${hrefs.length ? ": " + hrefs.join(", ") : ""}`);
}
const fill = `(()=>{const s=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('input'))};document.getElementById('access').hidden=false;document.getElementById('m2').checked=true;s('fName','E2E Tester');s('fEmail','e2e@example.test');s('fCompany','<b>Co</b>');document.getElementById('fSend').click();return true})()`;
await js(`(()=>{document.getElementById('access').hidden=false;document.getElementById('fSend').click()})()`);
check(await js(`document.getElementById('eName').textContent.length>0&&document.getElementById('eEmail').textContent.length>0`), "empty form shows name and email errors and sends nothing");
await js(fill);
check(await until(`document.body.innerText.includes('Request sent.')`), "valid request shows 'Request sent.'");
const reqRow = await waitRow((r) => r.type === "request" && r.email === "e2e@example.test");
check(!!reqRow && reqRow.company === "<b>Co</b>", "request row reaches the sheet with fields intact");
check(!(await js(`!!document.querySelector('#formBox b b')`)), "company HTML is shown as text, not markup");
sheetMode = "fail";
await go("/");
await js(fill);
check(await until(`document.body.innerText.includes('ready to send')`, 30000), "when the sheet is down the form offers a copy-and-send fallback instead of losing the request");
check(serverLog.includes("[request] access request could not be written"), "server logs the failed write");
sheetMode = "ok";

console.log("\nCargo Builder");
await go("/build");
await js(`localStorage.clear()`);
await go("/build");
await js(`document.getElementById('sampleBtn').click()`);
check(await until(`/ULD/.test(document.getElementById('st1s').textContent)`), "sample cargo builds ULDs");
check(await js("(()=>{const s=JSON.parse(localStorage.getItem('adeyiq-ships'));return s.length===16&&s.every(x=>x.rate>0&&/^000-/.test(x.awb))&&s.filter(x=>x.prio==='contract').length===2&&s.filter(x=>x.prio==='standby').length===2})()"), "sample cargo has invented 000- AWBs, a rate on every line and Contract and Standby priorities");
check(await until(`document.querySelectorAll('#iso g[data-i], #iso polygon, #iso path').length>0`), "3D view draws the build");
const nShips = () => js(`JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').length`);
const before = await nShips();
await js(`(()=>{const s=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))};s('sAwb','071-12345675');s('sNat','E2E crate');s('sPcs','3');s('sWt','90');s('sL','60');s('sW','40');s('sH','40');document.getElementById('fSubmit').click()})()`);
check(await until(`JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').length===${before + 1}`), "adding a shipment saves it on this device");
check(await js(`document.getElementById('saved').textContent.includes('this device')`), "save label says the cargo is saved on this device");
const idE = await js(`JSON.parse(localStorage.getItem('adeyiq-ships')).find(s=>s.awb.includes('12345675')).id`);
await js(`document.querySelector('[data-edit="${idE}"]').click()`);
await js(`(()=>{const e=document.getElementById('sPcs');e.value='5';e.dispatchEvent(new Event('input'));document.getElementById('fSubmit').click()})()`);
check(await until(`JSON.parse(localStorage.getItem('adeyiq-ships')).find(s=>s.id==='${idE}')?.pcs==5`), "editing a shipment updates it");
await js(`document.querySelector('[data-del="${idE}"]').click()`);
check(await until(`!JSON.parse(localStorage.getItem('adeyiq-ships')).some(s=>s.id==='${idE}')`), "removing a shipment deletes it");

// numbers from another table under DG class / UN number: warned, class kept, one click clears only those lines
const badUn = "AWB,Goods,Pieces,Weight,L,W,H,DG class,UN number\n000-90006001,Boxes,20,200,60,40,40,9,22.22222222\n000-90006002,Batteries,2,40,50,40,30,9,UN3480\n";
await js(`(()=>{const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(badUn)}],'un.csv',{type:'text/csv'}));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));return true})()`);
check(await until("!!document.getElementById('dgNot')&&document.getElementById('upSumB').textContent.includes('22.22222222')"), "an impossible UN number is reported after the import");
const dgOf = (awb) => js(`(s=>s.dg+'|'+s.un)(JSON.parse(localStorage.getItem('adeyiq-ships')).find(s=>s.awb==='${awb}'))`);
check(await dgOf("000-90006001") === "9|", "the DG class stays until the user removes it");
await js("document.getElementById('dgNot').click()");
check(await until("!document.getElementById('dgNot')") && await dgOf("000-90006001") === "|" && await dgOf("000-90006002") === "9|UN3480", "one click clears the wrong class and keeps real dangerous goods");
for (const awb of ["000-90006001", "000-90006002"]) {
  const id = await js(`JSON.parse(localStorage.getItem('adeyiq-ships')).find(s=>s.awb==='${awb}').id`);
  await js(`document.querySelector('[data-del="${id}"]').click()`);
  await until(`!JSON.parse(localStorage.getItem('adeyiq-ships')).some(s=>s.id==='${id}')`);
}

const evil = `AWB,Goods,Pieces,Weight,L,W,H\n071-11111111,"<img src=x onerror=window.__xss=1>",2,40,50,40,30\n071-22222222,<script>window.__xss=2</script>,1,20,40,30,30\n"<svg onload=window.__xss=3>",Text,1,10,30,30,30\n`;
await js(`(()=>{const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(evil)}],'evil.csv',{type:'text/csv'}));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));return true})()`);
await sleep(2500);
check(await js(`window.__xss===undefined && !document.querySelector('img[src="x"]') && !document.querySelector('#cargo svg[onload], #cargo script')`), "CSV with HTML/script payloads is shown as text and never runs");
check(await js(`document.getElementById('cargo').textContent.includes('<img src=x onerror')&&document.getElementById('cargo').textContent.includes('<script>window.__xss=2')`), "the uploaded text is still visible to the user (escaped, not dropped)");
check(!!(await waitRow((r) => r.event === "upload file")), "upload is counted");

await js(`document.getElementById('toLoad').click()`);
check(await until(`!document.getElementById('p2')||!document.getElementById('p2').hidden`), "Load to aircraft opens the hold view");
check(!!(await waitRow((r) => r.event === "load aircraft")), "load aircraft is counted");

console.log("\nPrint and save: flight load plan and ULD build sheets");
// the cargo on board still includes the hostile CSV rows from above: printed names must stay text
const exp = await js(`(async()=>{let blob=null,name='';const oc=URL.createObjectURL;URL.createObjectURL=b=>{blob=b;return oc.call(URL,b)};const ac=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){name=this.download};
  document.getElementById('dlFlight').click();await new Promise(r=>setTimeout(r,400));HTMLAnchorElement.prototype.click=ac;URL.createObjectURL=oc;const html=blob?await blob.text():'';
  const d=new DOMParser().parseFromString(html,'text/html'),onAttr=[...d.querySelectorAll('*')].some(e=>[...e.attributes].some(a=>/^on/i.test(a.name)));
  const loaded=new Set([...document.querySelectorAll('#ulds .ulrow')].map(r=>r.innerText.split(' ')[0])).size;
  return {name,sheets:d.querySelectorAll('.sheet').length,svgs:d.querySelectorAll('.sheet svg').length,loaded,scripts:d.querySelectorAll('script').length,onAttr,img:!!d.querySelector('img[src="x"]'),
    hasPlan:/Flight load plan/.test(d.body.textContent),hasEvil:d.body.textContent.includes('<img src=x onerror'),xss:window.__xss}})()`);
check(/^adeyiq-load-plan-.+\.html$/.test(exp.name) && exp.hasPlan, `"⬇ HTML" saves the flight load plan (${exp.name})`);
check(exp.sheets === exp.loaded + 1 && exp.svgs >= exp.loaded, `load plan plus one build sheet with a 3D picture per loaded ULD (${exp.sheets} sheets, ${exp.loaded} ULDs)`);
check(exp.scripts === 0 && !exp.onAttr && !exp.img && exp.hasEvil && exp.xss === undefined, "cargo names with HTML/script are printed as text, never as code");
const pu = await js(`(async()=>{let doc=null;const o=window.open;window.open=()=>({document:{open(){},write(h){doc=h},close(){}},focus(){},print(){}});
  document.getElementById('back').click();await new Promise(r=>setTimeout(r,500));const c=document.querySelector('#strip .uchip');if(c)c.click();await new Promise(r=>setTimeout(r,300));
  document.getElementById('prtUld').click();await new Promise(r=>setTimeout(r,700));window.open=o;const d=new DOMParser().parseFromString(doc||'','text/html');
  return {sheets:d.querySelectorAll('.sheet').length,title:d.title,svg:!!d.querySelector('.sheet svg'),checks:/Built by/.test(d.body.textContent)}})()`);
check(pu.sheets === 1 && /build sheet/.test(pu.title) && pu.svg && pu.checks, `"Print ULD" makes one build sheet with the 3D picture and sign-off lines (${pu.title})`);
check(!!(await waitRow((r) => r.event === "download flight")) && !!(await waitRow((r) => r.event === "print uld")), "prints and downloads are counted");
// loose cargo (narrow-bodies) and DG quantities: the export must match what is actually on board
async function exportFor(acId, csv) {
  await go("/build");
  await js(`localStorage.clear()`);
  await go("/build");
  return js(`(async()=>{const s=document.getElementById('acSel');s.value=${JSON.stringify(acId)};s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400));
  const b0=document.getElementById('st1s').textContent;const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(csv)}],'x.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
  await new Promise(r=>{const iv=setInterval(()=>{if(document.getElementById('st1s').textContent!==b0){clearInterval(iv);r()}},30)});await new Promise(r=>setTimeout(r,500));
  document.getElementById('toLoad').click();await new Promise(r=>setTimeout(r,1200));
  let blob=null;const oc=URL.createObjectURL;URL.createObjectURL=b=>{blob=b;return oc.call(URL,b)};const ac=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){};
  document.getElementById('dlFlight').click();await new Promise(r=>setTimeout(r,400));HTMLAnchorElement.prototype.click=ac;URL.createObjectURL=oc;
  const html=blob?await blob.text():'',d=new DOMParser().parseFromString(html,'text/html'),h2=[...d.querySelectorAll('h2')],tbl=t=>{const h=h2.find(x=>x.textContent.startsWith(t));return h?[...h.nextElementSibling.querySelectorAll('tbody tr')].map(r=>[...r.cells].map(c=>c.textContent.trim())):null};
  return {ok:!!blob,loose:tbl('Loose cargo'),notoc:tbl('Dangerous goods')}})()`);
}
const b738 = await exportFor("B737-800", "AWB,Goods,Pieces,Weight,L,W,H,DG,UN\n071-90000011,Spare parts,10,300,50,40,30,,\n071-90000022,Perfume,4,40,40,30,30,3,UN1266\n");
check(b738.ok && b738.loose && b738.loose.some((r) => r[1] === "071-90000022") && b738.notoc && b738.notoc[0][4] === "4", `737-800 (loose cargo only) can be printed: loose AWBs and their DG are in the plan (${JSON.stringify(b738.notoc)})`);
const bcf = await exportFor("B737-800BCF", "AWB,Goods,Pieces,Weight,L,W,H,DG,UN\n071-93000011,Lithium battery packs,52,20800,150,100,150,9,UN3481\n");
check(bcf.ok && bcf.notoc && bcf.notoc[0][4] === "44" && bcf.notoc[0][5] === "17,600", `NOTOC counts only the DG pieces loaded, not the booked total (${bcf.notoc && bcf.notoc[0].slice(4, 6).join(" pcs, ")} kg of 52 pcs booked)`);
await go("/build");
await js(`localStorage.clear()`);
await go("/build");
await js(`document.getElementById('sampleBtn').click()`);
await sleep(1500);
await js(`document.getElementById('toLoad').click()`);

await js(`(()=>{document.getElementById('rateBtn').click();document.querySelectorAll('#fbQs .scale').forEach(s=>s.querySelector('button:last-child').click());document.getElementById('fbC').value='e2e comment | with pipe';document.getElementById('fbSend').click();return true})()`);
const fb = await waitRow((r) => r.event === "feedback");
check(!!fb && /q1=\d.*\|q5=10\|role=.*\|c=e2e comment\s+\/\s+with pipe$/.test(fb.detail), "feedback reaches the sheet in the Feedback-tab format, pipes in comments neutralised" + (fb ? "" : " (no row)"));

console.log("\nMobile layout (375 px) and basic accessibility");
await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
for (const p of ["/", "/build", "/hold-view", "/aircraft-data", "/privacy"]) {
  await go(p);
  const sw = await js(`document.documentElement.scrollWidth`);
  check(sw <= 376, `${p}: no horizontal scroll at 375 px (page width ${sw})`);
  const a11y = await js(`(()=>{const lab=e=>e.labels&&e.labels.length||e.getAttribute('aria-label')||e.getAttribute('aria-labelledby')||e.title||e.type==='hidden'||e.getAttribute('aria-hidden')==='true'||e.hidden;
    const inputs=[...document.querySelectorAll('input,select,textarea')].filter(e=>!lab(e)).map(e=>e.id||e.name);
    const imgs=[...document.querySelectorAll('img')].filter(i=>!i.hasAttribute('alt')).length;
    const btns=[...document.querySelectorAll('button')].filter(b=>!(b.textContent.trim()||b.getAttribute('aria-label')||b.title)).map(b=>b.id||b.className);
    return {lang:document.documentElement.lang,inputs,imgs,btns,h1:document.querySelectorAll('h1').length}})()`);
  check(a11y.lang === "en" && a11y.h1 >= 1, `${p}: page language set and has a main heading`);
  check(!a11y.inputs.length && !a11y.imgs && !a11y.btns.length, `${p}: form fields labelled, images have alt, buttons named${a11y.inputs.length || a11y.btns.length ? " — missing: " + JSON.stringify(a11y) : ""}`);
}
await send("Emulation.clearDeviceMetricsOverride");

console.log("\nFull 777F charter, 340 pieces: 27 main + 10 lower positions full, the extra pallet loose in the bulk hold, in balance");
await go("/build");
await js(`localStorage.clear()`);
await go("/build");
// the 300-row booking of the demo video plus 40 more low rows (same generator, seed 4, 84 tall rows): with the 777F
// contour X from the airline's ULD sheet 300 rows fit in 34 pallets, so 340 rows fill all 37 positions
const charter = (() => {
  let s = 4;
  const R = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648), ri = (a, b) => Math.round(a + R() * (b - a));
  const TALL = ["Auto parts racks", "Machinery skids", "Furniture", "Solar panel pallets", "Garment racks", "Generator sets", "Industrial pumps", "Steel frames"];
  const LOW = ["Spare engine parts", "Medical supplies", "Electronics", "E-commerce parcels", "Textile cartons", "Tools", "Printed matter", "Ceramic tiles", "Coffee", "Leather goods", "Tyres", "Cables"];
  const rows = ["AWB,Goods,Pieces,Weight,L,W,H"];
  for (let i = 0; i < 340; i++) {
    const tall = i < 84, g = tall ? TALL[i % 8] : LOW[(i - 84) % 12], awb = "000-" + (55300000 + (tall ? i % 8 : 20 + ((i - 84) % 12)) * 11);
    const [l, w, h] = tall ? [ri(100, 200), ri(80, 150), ri(170, 230)] : [ri(155, 175), ri(45, 85), ri(45, 75)];
    rows.push([awb, g, 1, tall ? ri(700, 1100) : ri(50, 120), l, w, h].join(","));
  }
  return rows.join("\n") + "\n";
})();
const cr = await js(`(async()=>{const s=document.getElementById('acSel');s.value='B777F';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400));
  const b0=document.getElementById('st1s').textContent;const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(charter)}],'charter.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
  await new Promise(r=>{const iv=setInterval(()=>{if(document.getElementById('st1s').textContent!==b0){clearInterval(iv);r()}},30)});await new Promise(r=>setTimeout(r,500));
  document.getElementById('toLoad').click();await new Promise(r=>setTimeout(r,1200));
  const rows=[...document.querySelectorAll('#ulds .ulrow')].map(b=>b.innerText.replace(/\\s+/g,' '));
  return {st2:document.getElementById('st2s').textContent,main:rows.filter(r=>/ Main [A-N][LRP] /.test(r)).length,lower:rows.filter(r=>/ (1\\d|3\\d)P /.test(r)).length,facts:document.getElementById('facts').textContent,loose:/loaded loose in the bulk hold/.test(document.body.innerText)}})()`);
check(/main deck 27 pallet positions/.test(cr.facts) && /or 10 pallet positions/.test(cr.facts), `777F has 27 main-deck and 10 lower-deck pallet positions (${cr.facts.slice(0, 150)})`);
check(cr.main === 27 && cr.lower === 10, `all 37 positions used: 27 main deck, 10 lower deck (main ${cr.main}, lower ${cr.lower})`);
check(cr.st2 === "Balanced ✓" && cr.loose, `full freighter in balance: the pallet without a position goes loose into the 17 m³ bulk hold, nothing offloaded (${cr.st2}; loose ${cr.loose})`);
// 20 ft PGA pallets need two rows side by side: balancing single pallets must not leave them without room
await go("/build");
await js(`localStorage.clear()`);
await go("/build");
const pga = "AWB,Goods,Pieces,Weight,L,W,H\n071-66100011,Machinery skids,12,30000,200,120,180\n" + Array.from({ length: 10 }, (_, i) => `071-6620000${i},Steel beams ${i},1,1000,500,200,100`).join("\n") + "\n";
const pr = await js(`(async()=>{const s=document.getElementById('acSel');s.value='B777F';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400));
  const b0=document.getElementById('st1s').textContent;const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(pga)}],'pga.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
  await new Promise(r=>{const iv=setInterval(()=>{if(document.getElementById('st1s').textContent!==b0){clearInterval(iv);r()}},30)});await new Promise(r=>setTimeout(r,500));
  document.getElementById('toLoad').click();await new Promise(r=>setTimeout(r,1200));
  return {flag:document.getElementById('flagBtn').hidden,stats:document.getElementById('stats').innerText.replace(/\\s+/g,' ')}})()`);
check(pr.flag && /16 ULDs · 16 \//.test(pr.stats), `ten 20 ft pallets plus six main-deck pallets fill the 13 paired rows (${pr.stats})`);
// the 777F main deck ends in one centreline position: it takes one pallet only, keeps balance and DG segregation
async function load777(csv) {
  await go("/build");
  await js(`localStorage.clear()`);
  await go("/build");
  return js(`(async()=>{const s=document.getElementById('acSel');s.value='B777F';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,400));
  const b0=document.getElementById('st1s').textContent;const dt=new DataTransfer();dt.items.add(new File([${JSON.stringify(csv)}],'x.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
  await new Promise(r=>{const iv=setInterval(()=>{if(document.getElementById('st1s').textContent!==b0){clearInterval(iv);r()}},30)});await new Promise(r=>setTimeout(r,500));
  document.getElementById('toLoad').click();await new Promise(r=>setTimeout(r,1200));
  return {st2:document.getElementById('st2s').textContent,rows:[...document.querySelectorAll('#ulds .ulrow')].map(b=>b.innerText.replace(/\\s+/g,' '))}})()`);
}
const one = await load777("AWB,Goods,Pieces,Weight,L,W,H\n071-77200011,Heavy machine,1,5000,200,120,180\n");
check(one.st2 === "Balanced ✓" && !one.rows.some((r) => / Main NP /.test(r)), `one heavy pallet stays near the middle, not at the aft single position (${one.st2}; ${one.rows.join(" | ").slice(0, 80)})`);
const pga14 = await load777("AWB,Goods,Pieces,Weight,L,W,H\n" + Array.from({ length: 14 }, (_, i) => `071-772000${10 + i},Steel beam ${i},1,1000,500,200,100`).join("\n") + "\n");
check(pga14.st2 === "Balanced ✓ · 2 offloaded" && !pga14.rows.some((r) => / Main [MN][LRP] /.test(r) && /Steel/.test(r) && / Main N/.test(r)), `14 PGA: only 6 pairs fit (the last row takes one pallet), 2 offloaded (${pga14.st2})`);
const dgf = await load777("AWB,Goods,Pieces,Weight,L,W,H,DG\n071-77100011,Flammable liquids,52,52000,200,120,180,3\n071-77100022,Oxidizers,4,4000,200,120,180,5.1\n");
check(dgf.st2 === "Balanced ✓ · 2 offloaded" && !dgf.rows.some((r) => /Oxidizers/.test(r)), `oxidizers are not squeezed into the single position next to flammable liquids (${dgf.st2})`);
// heavy charter of low pieces (300 pieces, ~200 t, no AWB, all under 150 cm): built as lower-deck PMC pallets, which
// the main deck takes two abreast like main-deck pallets, so all 27 main-deck positions are used (not 14 rows of one)
const low = (() => {
  let s = 7;
  const R = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648), ri = (a, b) => Math.round(a + R() * (b - a));
  const rows = ["Goods,Pieces,Weight,L,W,H"];
  for (let i = 0; i < 300; i++) { const wt = ri(517, 817); rows.push([`Charter goods ${i}`, 1, wt, ri(105, 204), ri(78, 122), ri(62, 150)].join(",")); }
  return rows.join("\n") + "\n";
})();
const lc = await load777(low);
// the 777F default max payload (102 t placeholder) stops the load: heaviest ULDs first, the rest offloaded with the reason
const payState = () => js(`(()=>({st2:document.getElementById('st2s').textContent,rows:[...document.querySelectorAll('#ulds .ulrow')].map(b=>b.innerText.replace(/\\s+/g,' ')),
  pay:document.getElementById('payMax').value,reset:!document.getElementById('payReset').hidden,tr:(document.getElementById('payTr')||{}).innerText||'',alerts:document.getElementById('loadAlerts').innerText,
  saved:localStorage.getItem('adeyiq-payload')}))()`);
const kgOf = (tr) => Number((tr.match(/([\d,]+)\s+([\d,]+)\s*$/) || [])[1]?.replace(/,/g, "") || NaN);
const p0 = await payState();
check(p0.pay === "102000" && !p0.reset && kgOf(p0.tr) <= 102000 && kgOf(p0.tr) > 95000 && /max payload 102,000 kg of the Boeing 777 Freighter reached/i.test(p0.alerts) && /^Balanced ✓ · \d+ offloaded$/.test(lc.st2),
  `200 t charter on the 777F stops at the 102,000 kg default max payload (${p0.tr.replace(/\s+/g, " ")}; ${lc.st2})`);
// the user types a higher figure for tonight's flight: the slot model then fills all 27 main-deck positions two abreast
await js(`(async()=>{const i=document.getElementById('payMax');i.value='250000';i.dispatchEvent(new Event('change'));await new Promise(r=>setTimeout(r,800))})()`);
const p1 = await payState();
const lcMain = p1.rows.filter((r) => / Main [A-N][LRP] /.test(r)), lcPairs = p1.rows.filter((r) => / Main [A-M][LR] /.test(r)).length;
check(p1.pay === "250000" && p1.reset && /"B777F":250000/.test(p1.saved || "") && lcMain.length === 27 && lcPairs === 26 && p1.rows.filter((r) => / (1\d|3\d)P /.test(r)).length === 10 && /^Balanced ✓ · \d+ offloaded$/.test(p1.st2),
  `user max payload 250,000 kg (saved in this browser): 26 main-deck positions two abreast + the single last row, 10 lower deck, in balance (main ${lcMain.length}, paired ${lcPairs}; ${p1.st2})`);
await js(`(async()=>{document.getElementById('payReset').click();await new Promise(r=>setTimeout(r,800))})()`);
const p2 = await payState();
check(p2.pay === "102000" && !p2.reset && !/B777F/.test(p2.saved || "") && kgOf(p2.tr) <= 102000, `"Use default" goes back to the 102,000 kg placeholder (${p2.pay}, ${p2.tr.replace(/\s+/g, " ")})`);
// expert user test: the recommendation counts the ULDs left without a position; a hand load names the ULD it pushes off
const rec = await js("document.getElementById('rec').innerText");
check(/more than one flight: this plan leaves \d+ ULDs? · [\d.,]+ (kg|t) without a position/.test(rec) && !/→ one flight/.test(rec), "with pallets left behind, the 777F is not called one flight: " + rec.replace(/\s+/g, " ").slice(0, 200));
const swap = await js(`(async()=>{const b=document.querySelector('#loadAlerts [data-hact="on"]');if(!b)return'';const id=b.dataset.hu;b.click();await new Promise(r=>setTimeout(r,900));return id+' | '+document.getElementById('toast').textContent})()`);
check(/loaded at \S+ · to make room, PMC\d+ \([\d,]+ kg\)/.test(swap) || /still not loaded/.test(swap), "loading an offloaded pallet by hand names the pallet it pushes off: " + swap);
await js("(async()=>{const b=document.querySelector('[data-hact=\"reset\"]');if(b)b.click();await new Promise(r=>setTimeout(r,600))})()");
// step 1 after an import: the not-loaded list stays closed behind one clear line (ULDs and tonnes), the recommended
// aircraft is shown and one click switches to it; the less frequent tools sit behind "More tools"
const rc = await js(`(async()=>{document.getElementById('st1').click();const s=document.getElementById('acSel');s.value='B787-9';s.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,1500));
  const o={rec:document.getElementById('rec').innerText,flag:document.getElementById('flagBtn').textContent,open:!document.getElementById('flags').hidden,tools:document.getElementById('moreTools').hidden};
  document.getElementById('flagBtn').click();o.grp=document.getElementById('flags').innerText.replace(/\\s+/g,' ').slice(0,160);
  document.getElementById('recUse').click();await new Promise(r=>setTimeout(r,1500));o.after=document.getElementById('acSel').value;return o})()`);
check(/Recommended aircraft:\s*Boeing 777 Freighter/.test(rc.rec) && /2 flights/.test(rc.rec) && /^⚠ \d+ ULDs not loaded · [\d.]+ t left behind ▾$/.test(rc.flag) && !rc.open && rc.tools && /^\d+ ULDs · [\d.]+ t not loaded: max payload 20,000 kg of the Boeing 787-9 reached/.test(rc.grp) && rc.after === "B777F",
  `200 t on a 787-9: "${rc.flag}" (list closed until clicked: ${rc.grp.slice(0, 90)}…), recommends the 777F (2 flights), "Use" switches (${rc.after})`);

// by hand: open a not-loaded ULD from the list (its 3D build shows), load it, maximize a loaded one to its contour, undo
const hd = await js(`(async()=>{const w=t=>new Promise(r=>setTimeout(r,t)),$=id=>document.getElementById(id);await w(800);
  $('flags').hidden=false;const o=document.querySelector('#flags [data-open]');const id=o.dataset.open;o.click();await w(400);
  const r={id,info:$('info').innerText.replace(/\\s+/g,' ').slice(0,200),iso:$('iso').childElementCount};
  document.querySelector('#info [data-hact="on"]').click();await w(2500);r.after=$('info').innerText.replace(/\\s+/g,' ').slice(0,120);
  r.chipOff=!!document.querySelector('#strip [data-u="'+id+'"].off');r.hand=localStorage.getItem('adeyiq-hand');
  const m=document.querySelector('#info [data-hact="max"]');m.click();await w(2500);r.toast=$('toast').textContent;
  document.querySelector('#info [data-hact="reset"]').click();await w(2500);r.reset=localStorage.getItem('adeyiq-hand');return r})()`);
check(/not loaded/.test(hd.info) && /Load this ULD/.test(hd.info) && hd.iso > 0 && !hd.chipOff && /position [A-N]?\d*[LRP]/.test(hd.after) && /"B777F"/.test(hd.hand || "") && /(maximized|Nothing more fits)/.test(hd.toast) && (hd.reset === "{}" || hd.reset === null),
  `by hand: ${hd.id} opened from the not-loaded list (3D shown), loaded (${hd.after.slice(0, 60)}), maximize: "${hd.toast}", undo clears the hand changes`);

console.log("\nLocal performance (production build, this machine)");
for (const p of ["/", "/build"]) {
  await go(p);
  const t = await js(`(()=>{const n=performance.getEntriesByType('navigation')[0];return {load:Math.round(n.loadEventEnd),bytes:performance.getEntriesByType('resource').reduce((s,r)=>s+(r.transferSize||0),n.transferSize||0)}})()`);
  check(t.load < 3000, `${p}: loads in ${t.load} ms, ${Math.round(t.bytes / 1024)} KB transferred`);
}
await go("/build");
await js(`localStorage.clear()`);
await go("/build");
const t100 = await js(`new Promise(res=>{let rows=['AWB,Goods,Pieces,Weight,L,W,H'];const d=[[60,40,40],[50,40,30],[40,30,30],[80,60,50],[100,60,60],[120,80,60]];for(let i=0;i<100;i++){const x=d[i%d.length],p=5+((i*7)%40);rows.push('071-'+(88000000+i)+',Goods '+i+','+p+','+p*12+','+x.join(','))}
  const t0=performance.now(),b0=document.getElementById('st1s').textContent;const dt=new DataTransfer();dt.items.add(new File([rows.join('\\n')+'\\n'],'c.csv'));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
  const iv=setInterval(()=>{if(document.getElementById('st1s').textContent!==b0){clearInterval(iv);res(Math.round(performance.now()-t0))}},20)})`);
check(t100 < 6000, `100-shipment upload builds in ${t100} ms`);

console.log("\nPage errors and CSP");
// expected locally: Vercel Analytics exists only on Vercel; the 502 is the deliberate sheet-down test above
const expected = (e) => /favicon|_vercel\/insights|\/api\/request|401 \(Unauthorized\) \S*\/api\/access/.test(e);
console.log("  (ignored, expected locally: " + pageErrors.filter(expected).length + " Vercel Analytics / deliberate 502 entries)");
const relevant = pageErrors.filter((e) => !expected(e));
check(!relevant.some((e) => /Content Security Policy|Refused to/.test(e)), "no Content-Security-Policy violations" + (relevant.length ? "" : ""));
check(relevant.length === 0, `no uncaught page errors${relevant.length ? ": " + relevant.slice(0, 5).join(" || ") : ""}`);

// The builder page does not load SheetJS (only its worker does). Test .xlsx files are made here in Node with the same
// self-hosted copy, never by injecting SheetJS into the page: that would define window.XLSX and hide page bugs.
const SHEETJS = (() => {
  const ctx = vm.createContext({ console });
  vm.runInContext(fs.readFileSync(new URL("../public/vendor/sheetjs/0.20.3/xlsx.full.min.js", import.meta.url), "utf8"), ctx);
  return ctx.XLSX;
})();
const xlsxB64 = (aoa, patch) => {
  const ws = SHEETJS.utils.aoa_to_sheet(aoa);
  if (patch) patch(ws);
  const wb = SHEETJS.utils.book_new();
  SHEETJS.utils.book_append_sheet(wb, ws, "S");
  return SHEETJS.write(wb, { type: "base64", bookType: "xlsx" });
};
console.log("\nPrivacy: cargo never leaves the browser (synthetic markers, every request watched)");
{
  // distinctive synthetic values that must never appear in any request or in anything forwarded to the sheet
  const MK = { awb: "999-77700011", awb2: "999-77700022", nat: "ZQXPRIVATECARGO", nat2: "ZQXXLSXCARGO", nat3: "ZQXMANUALCARGO", un: "UN3456", dims: "137x41x59", kg: "4321" };
  const net0 = netLog.length, rows0 = rows.length;
  await go("/build");
  await js(`localStorage.clear()`);
  await go("/build");
  const csv = `AWB,Goods,Pieces,Weight,L,W,H,DG,UN\n${MK.awb},${MK.nat},3,${MK.kg},137,41,59,8,${MK.un}\n`;
  const up = (name, content, isB64) => js(`(async()=>{const b0=document.getElementById('st1s').textContent;const c=${JSON.stringify(content)};const data=${isB64 ? "Uint8Array.from(atob(c),x=>x.charCodeAt(0))" : "c"};
    const dt=new DataTransfer();dt.items.add(new File([data],${JSON.stringify(name)}));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
    await new Promise(r=>{const t0=Date.now(),iv=setInterval(()=>{if(document.getElementById('st1s').textContent!==b0||Date.now()-t0>4000){clearInterval(iv);r()}},40)});await new Promise(r=>setTimeout(r,1300));return document.getElementById('toast').textContent})()`);
  await up("secret.csv", csv);
  // the same kind of data as a real .xlsx, read by the page exactly as a visitor's file would be
  check((await js(`typeof window.XLSX`)) === "undefined", "the builder page itself does not load SheetJS (Excel is read only in the worker)");
  await up("secret.xlsx", xlsxB64([["AWB", "Goods", "Pieces", "Weight", "L", "W", "H"], [MK.awb2, MK.nat2, 2, +MK.kg, 137, 41, 59]]), true);
  await js(`(async()=>{const s=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))};if(document.getElementById('addPanel').hidden)document.getElementById('addToggle').click();
    s('sAwb','999-77700033');s('sNat',${JSON.stringify(MK.nat3)});s('sPcs','2');s('sWt','${MK.kg}');s('sL','137');s('sW','41');s('sH','59');document.getElementById('fSubmit').click();await new Promise(r=>setTimeout(r,1500))})()`);
  const n = await js(`JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').length`);
  check(n === 3, `synthetic cargo from CSV, Excel and the form is in the builder (${n} shipments)`);
  await js(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const c=document.querySelector('#strip .uchip');if(c)c.click();await w(300);
    const o=window.open;window.open=()=>({document:{open(){},write(){},close(){}},focus(){},print(){}});document.getElementById('prtUld').click();await w(500);
    document.getElementById('toLoad').click();await w(1500);document.getElementById('prtFlight').click();await w(500);window.open=o;
    const oc=URL.createObjectURL;URL.createObjectURL=b=>oc.call(URL,b);const ac=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){};document.getElementById('dlFlight').click();await w(500);HTMLAnchorElement.prototype.click=ac;URL.createObjectURL=oc;
    document.getElementById('reassign').click();await w(400);document.getElementById('back').click();await w(400);
    const s=document.getElementById('acSel');s.value='B777F';s.dispatchEvent(new Event('change',{bubbles:true}));await w(1500)})()`);
  await go("/build"); // refresh: cargo comes back from this browser's storage only
  const back = await js(`JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').length`);
  await js(`(async()=>{document.getElementById('clearBtn').click();await new Promise(r=>setTimeout(r,1500))})()`);
  const cleared = await js(`(()=>{const v=localStorage.getItem('adeyiq-ships')||'[]';return {n:JSON.parse(v).length,hasMarker:Object.keys(localStorage).some(k=>/ZQX|999-777/.test(localStorage.getItem(k)||''))}})()`);
  check(back === 3 && cleared.n === 0 && !cleared.hasMarker, `cargo survives a refresh in this browser, and "Clear" removes it from storage (before ${back}, after ${cleared.n})`);
  await sleep(2500);
  const reqs = netLog.slice(net0), fwd = rows.slice(rows0).map((r) => JSON.stringify(r)).join("\n");
  const all = reqs.map((r) => r.url + " " + r.body + " " + r.headers).join("\n");
  const leaks = Object.values(MK).concat(["999-77700033"]).filter((v) => all.includes(v) || all.includes(encodeURIComponent(v)) || fwd.includes(v));
  check(leaks.length === 0, `no AWB, goods, UN number, weight or dimensions in any of ${reqs.length} browser requests or ${rows.length - rows0} forwarded rows${leaks.length ? " — found: " + leaks.join(", ") : ""}`);
  const hosts = [...new Set(reqs.map((r) => { try { return new URL(r.url).host; } catch { return r.url.slice(0, 20); } }))].sort();
  const allowed = ["localhost:" + APP, "fonts.googleapis.com", "fonts.gstatic.com"];
  check(hosts.every((h) => allowed.includes(h) || h === ""), `browser only talks to AdeyIQ and Google Fonts; the Excel reader is self-hosted (${hosts.join(", ")})`);
  const third = reqs.filter((r) => !r.url.startsWith(BASE) && !r.url.startsWith("data:") && !r.url.startsWith("blob:"));
  check(third.every((r) => r.body === "" && !/[?&](awb|q|data)=/.test(r.url)), `third-party requests carry no body and no query data (${third.length} requests, all font/script downloads)`);
  const details = rows.slice(rows0).filter((r) => r.type === "usage").map((r) => r.detail || "");
  check(details.every((d) => !/\d[\d,.]*\s*(kg|t)\b/i.test(d) && !/DG|NOTOC|PMC\d|AKE\d|→/.test(d)), `usage events carry no weights, DG details or ULD ids (${details.filter(Boolean).slice(0, 4).join(" | ")})`);
  const refs = rows.slice(rows0).filter((r) => r.ref).map((r) => r.ref);
  check(refs.every((r) => !/[/?#][^/]/.test(r.replace(/^[a-z-]+:\/\/[^/]+/, ""))), `the referrer is sent as a site address only (${[...new Set(refs)].join(", ") || "none"})`);
  const page = await (await fetch(BASE + "/build")).text();
  check(!page.includes("1-jMbYE7sy6ikGYviHWyP2L") && !/script\.google\.com\/macros/.test(page), "no spreadsheet ID or Apps Script URL in the public builder page");
}

console.log("\nHostile manifests (synthetic)");
{
  await go("/build");
  await js(`localStorage.clear()`);
  await go("/build");
  const up = (name, content, isB64) => js(`(async()=>{const c=${JSON.stringify(content)};const data=${isB64 ? "Uint8Array.from(atob(c),x=>x.charCodeAt(0))" : "c"};
    document.getElementById('toast').textContent='';const dt=new DataTransfer();dt.items.add(new File([data],${JSON.stringify(name)}));const f=document.getElementById('file');f.files=dt.files;const t0=performance.now();f.dispatchEvent(new Event('change'));
    await new Promise(r=>{const t1=Date.now(),iv=setInterval(()=>{if(document.getElementById('toast').textContent||Date.now()-t1>20000){clearInterval(iv);r()}},50)});await new Promise(r=>setTimeout(r,300));return {toast:document.getElementById('toast').textContent,n:JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').length,ms:Math.round(performance.now()-t0)}})()`);
  const net0 = netLog.length;
  const f1 = await up("formula.csv", `AWB,Goods,Pieces,Weight,L,W,H\n071-11112222,"=HYPERLINK(""http://evil.test/x"",""click"")",1,10,50,40,30\n071-11113333,"=WEBSERVICE(""http://evil.test/y"")",1,10,50,40,30\n071-11114444,@SUM(1+1)*cmd|' /C calc'!A0,1,10,50,40,30\n`);
  check(f1.n === 3 && (await js(`document.getElementById('cargo').textContent.includes('=HYPERLINK(')`)) && !netLog.slice(net0).some((r) => r.url.includes("evil.test")), "spreadsheet formulas in cells stay plain text and never trigger a request");
  const xf = xlsxB64([["AWB", "Goods", "Pieces", "Weight", "L", "W", "H"], ["071-22223333", "x", 1, 10, 50, 40, 30]], (ws) => {
    ws.B2 = { t: "s", v: "cached", f: 'HYPERLINK("http://evil.test/z","x")' };
  });
  await up("formula.xlsx", xf, true);
  check(!netLog.slice(net0).some((r) => r.url.includes("evil.test")), "an Excel formula cell is read as its stored value and never fetches anything");
  const f2 = await up("broken.xlsx", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 8, 0]), Buffer.alloc(300, 0x41)]).toString("base64"), true);
  check(/could not be read|took too long/.test(f2.toast) && (await js(`1+1`)) === 2, `a damaged .xlsx (which hangs the Excel reader) no longer freezes the page and shows a message ("${f2.toast}")`);
  const f3 = await up("notes.exe", "MZ\u0000\u0000binary");
  check(/CSV or Excel/.test(f3.toast), `unexpected file types are refused ("${f3.toast}")`);
  const f4 = await up("fake.csv", "PK\u0003\u0004\u0000\u0000\u0000binary\u0000data");
  check(/not a text CSV/.test(f4.toast), `a binary file renamed .csv is refused ("${f4.toast}")`);
  const big = "AWB,Goods,Pieces,Weight,L,W,H\n" + Array.from({ length: 5002 }, (_, i) => `071-${String(30000000 + i)},Box,1,10,50,40,30`).join("\n");
  const f5 = await up("huge.csv", big);
  check(/more than 5,000 lines/.test(f5.toast), `manifests over 5,000 lines are refused ("${f5.toast}")`);
  const f6 = await up("bomb.csv", "AWB,Goods,Pieces,Weight,L,W,H\n071-44445555,Box,999999999,10,50,40,30\n071-44446666,Box,2,999999999,50,40,30\n071-44447777,Box,2,10,99999,40,30\n");
  check(f6.ms < 4000 && /3 skipped/.test(f6.toast), `absurd pieces, weights and sizes are skipped and the page stays responsive (${f6.ms} ms, "${f6.toast}")`);
  const before = await js(`JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').length`);
  await up("proto.csv", `__proto__,constructor,prototype,AWB,Goods,Pieces,Weight,L,W,H\n{"polluted":1},x,y,071-55556666,Box,1,10,50,40,30\n`);
  check((await js(`({}).polluted===undefined&&Object.prototype.polluted===undefined`)) && (await js(`JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').length`)) === before + 1, "__proto__ / constructor columns do not pollute JavaScript objects");
  const uni = "‮gnp.exe‭ ​zero‍width 𝐁𝐎𝐋𝐃 ☢️ 中文 العربية <b>x</b>";
  await up("unicode.csv", `AWB,Goods,Pieces,Weight,L,W,H\n071-66667777,${uni},1,10,50,40,30\n`);
  check((await js(`document.getElementById('cargo').textContent.includes('<b>x</b>')&&!document.querySelector('#cargo b')`)), "Unicode controls, emoji and mixed scripts are shown as text, and HTML inside them stays text");
  const html = await js(`(async()=>{let blob=null;const oc=URL.createObjectURL;URL.createObjectURL=b=>{blob=b;return oc.call(URL,b)};const ac=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){};
    document.getElementById('toLoad').click();await new Promise(r=>setTimeout(r,1200));document.getElementById('dlFlight').click();await new Promise(r=>setTimeout(r,500));HTMLAnchorElement.prototype.click=ac;URL.createObjectURL=oc;return blob?await blob.text():''})()`);
  const d = html.replace(/<style[\s\S]*?<\/style>/, "");
  check(html.length > 0 && !/<script|\son[a-z]+=|javascript:/i.test(d) && d.includes("&lt;b&gt;x&lt;/b&gt;"), "the HTML export contains no script, event handlers or javascript: links from cargo text");
}

console.log("\nMessy real-world manifests (synthetic samples in test/fixtures/manifests)");
{
  const FIX = new URL("./fixtures/manifests/", import.meta.url);
  const shipsNow = () => js(`JSON.parse(localStorage.getItem('adeyiq-ships')||'[]').map(s=>[s.awb,s.pcs,s.wt,s.l+'x'+s.w+'x'+s.h])`);
  const up = async (name, content, isB64) => {
    await js(`localStorage.clear()`);
    await go("/build");
    return js(`(async()=>{const c=${JSON.stringify(content)};const data=${isB64 ? "Uint8Array.from(atob(c),x=>x.charCodeAt(0))" : "c"};
    document.getElementById('toast').textContent='';const dt=new DataTransfer();dt.items.add(new File([data],${JSON.stringify(name)}));const f=document.getElementById('file');f.files=dt.files;f.dispatchEvent(new Event('change'));
    await new Promise(r=>{const t1=Date.now(),iv=setInterval(()=>{if(document.getElementById('toast').textContent||Date.now()-t1>20000){clearInterval(iv);r()}},50)});await new Promise(r=>setTimeout(r,300));
    const s=document.getElementById('upSum');return {toast:document.getElementById('toast').textContent,sum:s.hidden?'':s.textContent}})()`);
  };
  const a = await up("title-rows-semicolon.csv", fs.readFileSync(new URL("title-rows-semicolon.csv", FIX), "utf8"));
  const sa = await shipsNow();
  check(sa.length === 6 && JSON.stringify(sa[0]) === JSON.stringify(["071-10000011", 4, 1234.5, "120x80x60"]) && /6 shipments added/.test(a.toast),
    `a CSV with title rows above the header, ";" separators and "1.234,5" weights imports (${sa.length} lines, first ${JSON.stringify(sa[0])})`);
  check(/Header found on row 4/.test(a.sum) && /Weight ← “Gross Wt \(kg\)”/.test(a.sum) && /Chargeable weight.*not gross weight/.test(a.sum) && /total line/.test(a.sum),
    `the import summary names the columns used, the ignored chargeable weight and the skipped total line ("${a.sum.slice(0, 160)}…")`);
  // the Excel sample with merged AWB cells and a two-row header, made here in Node (never in the page)
  const merged = xlsxB64(JSON.parse(fs.readFileSync(new URL("merged-awb.json", FIX), "utf8")), (ws) => { ws["!merges"] = ["A6:A7", "D6:D7", "H6:H7", "E4:G4"].map((r) => SHEETJS.utils.decode_range(r)); });
  const b = await up("merged-awb.xlsx", merged, true);
  const sb = await shipsNow();
  check(sb.length === 5 && sb.filter((s) => s[0] === "071-50000011").reduce((n, s) => n + s[2], 0) === 900 && /5 shipments added/.test(b.toast),
    `an Excel load list with merged AWB cells and "Dimensions (cm)" over L / W / H imports, weight shared by volume (${JSON.stringify(sb.slice(0, 2))})`);
  check(/shared by volume/.test(b.sum) && (await js(`typeof window.XLSX`)) === "undefined", "the summary states the weight-sharing rule, and the page still does not load SheetJS");
  const c = await up("no-header.csv", fs.readFileSync(new URL("no-header.csv", FIX), "utf8"));
  check((await shipsNow()).length === 3 && /No header row found/.test(c.sum) && /guessed/.test(c.sum), `a file without a header row is read by guessing the columns, and the summary says so`);
  const d = await up("multi.csv", `AWB,Pcs,Weight,Dims,Goods\n071-70000011,3,600,"2/120x80x60, 1/60x40x40",Parts\n`);
  const sd = await shipsNow();
  check(sd.length === 2 && sd[0][1] === 2 && sd[1][1] === 1 && Math.round((sd[0][2] + sd[1][2]) * 10) === 6000 && /2 shipments added/.test(d.toast), `"2/120x80x60, 1/60x40x40" becomes two lines with 2 and 1 pieces (${JSON.stringify(sd)})`);
  // the downloadable template: the button points at a real file, and a filled template imports
  const tpl = await js(`(async()=>{const a=document.getElementById('tplBtn'),c=document.getElementById('tplCsv');const r=await fetch(a.href),t=await fetch(c.href);return {x:r.status,xs:(await r.arrayBuffer()).byteLength,xd:a.getAttribute('download'),c:t.status,head:(await t.text()).split(/\\r?\\n/)[0]}})()`);
  check(tpl.x === 200 && tpl.xs > 1000 && tpl.xd === "adeyiq-cargo-template.xlsx" && tpl.c === 200 && /Weight kg \(total\) \*/.test(tpl.head), `the "Cargo template" button downloads the Excel template, and the CSV link the same columns (${tpl.xs} bytes)`);
  const tb = SHEETJS.read(fs.readFileSync(new URL("../public/adeyiq/adeyiq-cargo-template.xlsx", import.meta.url)), { type: "buffer" });
  const exRows = SHEETJS.utils.sheet_to_json(tb.Sheets.Example, { header: 1, raw: false, defval: "" });
  const filled = SHEETJS.utils.sheet_to_json(tb.Sheets.Cargo, { header: 1, raw: false, defval: "" }).concat(exRows.slice(2));
  const t = await up("my-cargo.xlsx", xlsxB64(filled), true);
  const st = await shipsNow();
  check(st.length === 5 && /5 shipments added/.test(t.toast) && JSON.stringify(st[1]) === JSON.stringify(["000-12345686", 10, 180, "40x30x30"]), `a filled-in cargo template imports every line (${st.length} lines, "${t.toast}")`);
  check(await js("JSON.parse(localStorage.getItem('adeyiq-ships')).some(s=>s.nat==='Lithium ion batteries'&&s.rate===3.5&&s.prio==='standby')"), "the template's Rate per kg and Priority columns import");
  await up("hostile-header.csv",`AWB,"<img src=x onerror=window.__xss=9> Weight",Dims,"<b>Goods</b>"\n071-70000022,10,50x40x30,Box\n`);
  check((await js(`window.__xss===undefined&&!document.querySelector('#upSum img')&&![...document.querySelectorAll('#upSum b')].some(b=>b.textContent==='Goods')&&document.getElementById('upSum').textContent.includes('<img src=x')`)), "header text from the file is shown as text in the import summary, never as HTML");
}

console.log("\nAPI: methods and error replies");
for (const [p, m] of [["/api/track", "PUT"], ["/api/track", "DELETE"], ["/api/request", "GET"], ["/api/health", "POST"]]) {
  const r = await fetch(BASE + p, { method: m, headers: { origin: BASE } });
  check(r.status === 405, `${m} ${p} is refused (${r.status})`);
}
{
  const r = await fetch(BASE + "/api/request", { method: "POST", headers: { origin: BASE, "x-forwarded-for": "8.8.4.4" }, body: "{not json" });
  const t = await r.text();
  check(r.status === 400 && !/at |Error|stack|\.ts|\.js/.test(t), `a malformed request gets a short error with no internals (${r.status} ${t.slice(0, 40)})`);
}

console.log("\nAPI v1: cargo import (invented FFM)");
{
  const idx = await (await fetch(BASE + "/api/v1")).json();
  check(idx.apiVersion === "1" && idx.endpoints.some((e) => e.path === "/api/v1/cargo/import" && e.status === "available"), "GET /api/v1 lists the endpoints and their status");
  const ffm = "FFM/8\n1/AD801/22DEC/XHQ/ADIQ1\nXAA\nULD/PMC10001AD\n000-10000001XHQXAA/T10K1000MC4.2/MACHINE PARTS\nDIM/K1000CMT120-80-90/10\nLAST\n";
  const r = await fetch(BASE + "/api/v1/cargo/import", { method: "POST", headers: { "content-type": "text/plain", "x-forwarded-for": "8.8.5.5" }, body: ffm });
  const j = await r.json();
  check(r.status === 200 && j.result.lines[0].uld === "PMC10001AD" && j.builderRows.length === 2 && r.headers.get("cache-control") === "no-store" && !r.headers.get("access-control-allow-origin"),
    `an FFM sent as text comes back as cargo lines and builder rows, not cached, no cross-site access (${r.status}, ${j.result?.totals?.kg} kg)`);
  const bad = await fetch(BASE + "/api/v1/cargo/import", { method: "POST", headers: { "content-type": "text/plain", "x-forwarded-for": "8.8.5.6" }, body: "hello" });
  const bt = await bad.text();
  check(bad.status === 400 && /not an FFM message/.test(bt) && !/at |stack|\.ts/.test(bt), `text that is not an FFM gets a short 400 (${bt.slice(0, 60)})`);
}

console.log("\nRate limit (last, uses up this client's quota)");
let codes = [];
for (let i = 0; i < 7; i++) codes.push((await fetch(BASE + "/api/request", { method: "POST", headers: { origin: BASE }, body: JSON.stringify({ name: "RL", email: "rl@example.test" }) })).status);
check(codes.includes(429), `access requests are rate limited per client: ${codes.join(",")}`);
done();
