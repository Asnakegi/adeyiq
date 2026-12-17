/* AdeyIQ home page: hero flight console, product tabs, aircraft and ULD explorer, Module 2/3 concept animations,
   capacity estimate, About dialog and the access / demo request form (POST /api/request).
   Reference data below is copied verbatim from build.html (ULD, AC) and aircraft-data.html (AC, ULD);
   test/site-data.test.mjs fails if the copies drift. Nothing here changes any calculation of the Cargo Builder. */
(function () {
"use strict";
const $ = (id) => document.getElementById(id);
const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
/* run a frame loop only while its element is on screen and the tab is visible */
function loop(el, frame) {
  if (!el) return;
  let raf = null, on = false, vis = !document.hidden, last = null, t = 0;
  const step = (now) => { if (last !== null) t += Math.min(64, now - last); last = now; frame(t / 1000); raf = requestAnimationFrame(step); };
  const sync = () => { const go = on && vis; if (go && raf === null) { last = null; raf = requestAnimationFrame(step); } else if (!go && raf !== null) { cancelAnimationFrame(raf); raf = null; } };
  new IntersectionObserver((es) => { on = es[es.length - 1].isIntersecting; sync(); }).observe(el);
  document.addEventListener("visibilitychange", () => { vis = !document.hidden; sync(); });
}

/* ---------- reference data (verbatim copies, see header) ---------- */
/* from build.html */
const B_ULD={
  AKE:{name:'AKE container',contour:'LD3 contour 163 cm',h:160,vol:4.3,maxKey:'rAke',len:156,half:true,W:201,Dp:153,H:163,prof:[[45,0],[201,0],[201,163],[0,163],[0,64]]},
  AKH:{name:'AKH container',contour:'LD3-45 contour 114 cm',h:110,vol:3.5,maxKey:'rAkh',len:156,half:true,W:156,Dp:153,H:114,prof:[[0,0],[156,0],[156,114],[0,114]]},
  PMCL:{name:'PMC pallet · lower deck',contour:'Lower-deck contour 163 cm',h:160,vol:11.5,maxKey:'rPmcL',len:244,W:318,Dp:244,H:163,prof:[[0,0],[318,0],[318,140],[300,163],[18,163],[0,140]]},
  PMC6:{name:'PMC pallet · main deck',contour:'Main-deck Q6 contour 244 cm',h:244,vol:17,maxKey:'rPmcM',len:318,main:true,W:318,Dp:244,H:244,prof:[[0,0],[318,0],[318,160],[250,244],[0,244]]},
  PAGN:{name:'PAG pallet · 737 freighter main deck',contour:'737 freighter main-deck contour 208 cm',h:205,vol:11,maxKey:'rPagN',len:224,main:true,W:318,Dp:224,H:208,prof:[[0,0],[318,0],[318,150],[268,208],[50,208],[0,150]]},
  PMC7:{name:'PMC pallet · main deck',contour:'Main-deck Q7 contour 300 cm',h:300,vol:21,maxKey:'rPmcM',len:318,main:true,W:318,Dp:244,H:300,prof:[[0,0],[318,0],[318,200],[250,300],[0,300]]},
  PGA:{name:'PGA 20 ft pallet · main deck',contour:'20 ft pallet, 300 cm contour',h:300,vol:40,maxKey:'rPga',len:606,main:true,W:244,Dp:606,H:300,prof:[[0,0],[244,0],[244,220],[200,300],[0,300]]}
};
const B_AC=[
 {id:'B787-8',pay:15000,g:'belly',name:'Boeing 787-8',low:{fwd:{rows:8},aft:{rows:6}}},{id:'B787-9',pay:20000,g:'belly',name:'Boeing 787-9',low:{fwd:{rows:10},aft:{rows:8}}},{id:'B787-10',pay:25000,g:'belly',name:'Boeing 787-10',low:{fwd:{rows:11},aft:{rows:9}}},
 {id:'A350-900',pay:20000,g:'belly',name:'Airbus A350-900',low:{fwd:{rows:10},aft:{rows:8}}},{id:'A350-1000',pay:25000,g:'belly',name:'Airbus A350-1000',low:{fwd:{rows:12},aft:{rows:10}}},{id:'B777-300ER',pay:25000,g:'belly',name:'Boeing 777-300ER',low:{fwd:{rows:12},aft:{rows:10}}},{id:'A330-300',pay:18000,g:'belly',name:'Airbus A330-300',low:{fwd:{rows:9},aft:{rows:7}}},
 {id:'B737-800',pay:3500,g:'narrow',name:'Boeing 737-800',bulkHolds:{fwd:{m3:19.6,kg:3500},aft:{m3:24.4,kg:4500}},door:'122 × 89',doorWH:[122,84]},{id:'B737-8',pay:3500,g:'narrow',name:'Boeing 737-8 (MAX)',bulkHolds:{fwd:{m3:19.6,kg:3500},aft:{m3:24.4,kg:4500}},door:'122 × 89',doorWH:[122,84]},
 {id:'A320neo',pay:3500,g:'narrow',name:'Airbus A320neo',akh:{fwd:{rows:3},aft:{rows:4}},bulkHolds:{bulk:{m3:5.9,kg:1500}},door:'182 × 124',doorWH:[182,124],bulkDoor:'95 × 77',bulkDoorWH:[95,77]},{id:'A321neo',pay:5000,g:'narrow',name:'Airbus A321neo',akh:{fwd:{rows:5},aft:{rows:5}},bulkHolds:{bulk:{m3:5.9,kg:1500}},door:'182 × 124',doorWH:[182,124],bulkDoor:'95 × 77',bulkDoorWH:[95,77]},
 {id:'B777F',pay:102000,g:'freighter',name:'Boeing 777 Freighter',low:{fwd:{rows:9,pal:6},aft:{rows:7,pal:4}},main:{rows:14,lastSingle:true}},{id:'B747-8F',pay:134000,g:'freighter',name:'Boeing 747-8F',low:{fwd:{rows:10},aft:{rows:8}},main:{rows:16}},
 {id:'B767-300F',pay:52000,g:'freighter',name:'Boeing 767-300F',low:{fwd:{rows:7},aft:{rows:6}},main:{rows:12},mainTypes:['PMC6']},
 {id:'B737-800BCF',pay:23000,g:'freighter',name:'Boeing 737-800BCF (converted)',main:{rows:11,pitch:224,single:true},mainTypes:['PAGN'],noPGA:true}
];
/* from aircraft-data.html */
const REF_AC=[
 ['Wide-body (belly)'],
 ['Boeing 787-8','28 LD3 (16 / 12)','—','269 × 170','178 × 170','91 × 114',11.4,'u','Boeing 787 ACAPS','https://www.boeing.com/content/dam/boeing/v2/airports/acaps/787_ACAP_Rev_Q.pdf'],
 ['Boeing 787-9','36 LD3 (20 / 16)','—','269 × 170','269 × 170','91 × 114',11.4,'u','Key.aero','https://www.key.aero/article/commercial-boeing-787-10-dreamliner'],
 ['Boeing 787-10','40 LD3 (22 / 18)','—','269 × 170','269 × 170','91 × 114',11.4,'v','Key.aero','https://www.key.aero/article/commercial-boeing-787-10-dreamliner'],
 ['Airbus A350-900','36 LD3 or 11 pallets','—','269 × 170','269 × 170','114 × 102',11.3,'v','Air India Cargo','https://cargo.airindia.com/in/en/about-us/fleet-ulds.html'],
 ['Airbus A350-1000','44 LD3 (24 / 20)','—','269 × 170','269 × 170','114 × 102',11.3,'u','JAL Cargo','https://www.jal.co.jp/jp/ja/jalcargo/support/aircraft/pdf_sites/DG_A350-1000.pdf'],
 ['Boeing 777-300ER','44 LD3 (24 / 20)','—','269 × 170','269 × 170','91 × 114',16.9,'v','JAL Cargo','https://www.jal.co.jp/jp/ja/jalcargo/support/aircraft/pdf_sites/DG_777-300ER.pdf'],
 ['Airbus A330-300','32 LD3 (18 / 14)','—','270 × 169','181 × 169','95 × 63',19.7,'u','Airbus','https://www.airbus.com/en/airport-operations-and-technical-data/aircraft-characteristics'],
 ['Narrow-body'],
 ['Boeing 737-800','Bulk only','—','122 × 89','122 × 84','—',44,'v','Boeing 737NG','https://www.boeing.com/resources/boeingdotcom/company/about_bca/startup/pdf/historical/737NG_passenger.pdf'],
 ['Boeing 737-8 (MAX)','Bulk only','—','122 × 89','122 × 84','—',44,'u','Boeing 737 MAX ACAPS','https://www.boeing.com/content/dam/boeing/v2/airports/acaps/737MAX_RevK.pdf'],
 ['Airbus A320neo','7 AKH + bulk','—','182 × 124','182 × 124','95 × 77',5.9,'u','Airbus','https://www.airbus.com/en/airport-operations-and-technical-data/aircraft-characteristics'],
 ['Airbus A321neo','10 AKH + bulk','—','182 × 124','182 × 124','95 × 77',5.9,'u','Airbus','https://www.airbus.com/en/airport-operations-and-technical-data/aircraft-characteristics'],
 ['Freighter'],
 ['Boeing 777 Freighter','32 LD3 or 10 pallets','27 pallets, PGA, up to 300 cm','269 × 170','178 × 170','Main 361 × 305',17,'u','Boeing 777F ACAPS','https://www.boeing.com/resources/boeingdotcom/commercial/airports/acaps/777-200LR-300ER-F_Rev_G.pdf'],
 ['Boeing 747-8F','Lower-deck pallets and LD1','27 at 300 cm + 5 at 244 cm','—','—','Side 340 × 305 + nose door',14,'u','Boeing 747-8F','https://boeing.com/resources/boeingdotcom/company/about_bca/startup/pdf/freighters/747-8F-freighter.pdf'],
 ['Boeing 767-300F','30 LD2 or 7 pallets','24 pallets, two abreast, up to 244 cm','340 × 175','187 × 175','Main 340 × 259',12.1,'u','Boeing 767 ACAPS','https://www.boeing.com/content/dam/boeing/boeingdotcom/commercial/airports/acaps/767.pdf'],
 ['Boeing 737-800BCF (converted)','Bulk only','11 pallets single file + 1 small, about 208 cm','122 × 89','122 × 84','Main 351 × 218 (fwd left)',44,'u','Boeing Converted Freighters','https://www.boeing.com/commercial/freighters']
];
const REF_ULD=[['AKE container (LD3)','AKE','156 × 153 (top 201)','163, sloped corner',4.3,1588,'Wide-body lower deck'],['AKH container (LD3-45)','AKH','156 × 153','114',3.5,1134,'A320 family lower deck'],['Pallet, lower deck','PMC / PAG','318 × 244','163',11.5,4626,'Wide-body and freighter lower deck'],['Pallet, main deck Q6','PMC / PAG','318 × 244','244',17,6804,'Freighter main deck'],['Pallet, main deck Q7','PMC / PAG','318 × 244','300',21,6804,'Freighter main deck'],['Pallet, 737 freighter main deck','PAG','318 × 224 (loaded across)','208, shoulders 150',11,2500,'737-800BCF main deck (working limit, verify)'],['20 ft pallet / connected pallets','PGA','606 × 244','300',40,11340,'Freighter main deck, long cargo']];

const MAXKG = { AKE: REF_ULD[0][5], AKH: REF_ULD[1][5], PMCL: REF_ULD[2][5], PMC6: REF_ULD[3][5], PMC7: REF_ULD[4][5], PAGN: REF_ULD[5][5], PGA: REF_ULD[6][5] };
const COLS = ["#8CC152", "#6FB1F0", "#E58FA6", "#B39DF0", "#F5A623", "#5CC8BE", "#F08A5D", "#FFD21F"];

/* ---------- packing for the picture (illustration only, not the builder's engine) ---------- */
function bounds(prof, z) { const xs = []; for (let i = 0; i < prof.length; i++) { const a = prof[i], b = prof[(i + 1) % prof.length]; if (z >= Math.min(a[1], b[1]) - 1e-6 && z <= Math.max(a[1], b[1]) + 1e-6) { if (a[1] === b[1]) xs.push(a[0], b[0]); else xs.push(a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1])); } } return xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 0]; }
function rng(seed) { let t = seed >>> 0; return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ t >>> 15, 1 | t); r ^= r + Math.imul(r ^ r >>> 7, 61 | r); return ((r ^ r >>> 14) >>> 0) / 4294967296; }; }
function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; } return Math.abs(a) / 2; }
const SIZES = [[60, 40, 40], [80, 60, 50], [50, 40, 30], [100, 60, 60], [40, 40, 40], [120, 80, 60], [60, 50, 50]];
/* stacks pieces layer by layer inside the contour; every piece rests on the layer below */
function pack(T, seed) {
  const R = rng(seed), out = []; let z = 0, c0 = -1e9, c1 = 1e9;
  for (let g = 0; g < 14; g++) {
    const opts = SIZES.filter((s) => z + s[2] <= T.H); if (!opts.length) break;
    const [w0, d0, h] = opts[Math.floor(R() * opts.length)]; const [w, d] = R() < .5 ? [w0, d0] : [d0, w0];
    const b0 = bounds(T.prof, z), b1 = bounds(T.prof, z + h), lo = Math.max(b0[0], b1[0], c0), hi = Math.min(b0[1], b1[1], c1), nx = Math.floor((hi - lo) / w), ny = Math.floor(T.Dp / d);
    if (nx < 1 || ny < 1) break;
    const x0 = lo + ((hi - lo) - nx * w) / 2, y0 = (T.Dp - ny * d) / 2; let awb = Math.floor(R() * 5), run = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { if (run-- <= 0) { awb = Math.floor(R() * 5); run = 2 + Math.floor(R() * 5); } out.push({ x0: x0 + i * w, x1: x0 + (i + 1) * w, y0: y0 + j * d, y1: y0 + (j + 1) * d, z0: z, z1: z + h, a: awb, kg: w * d * h / 1e6 * (105 + R() * 95), v: R() * .1 }); }
    c0 = x0; c1 = x0 + nx * w; z += h;
  }
  return out;
}
function stats(T, key, boxes) { const kg = Math.min(boxes.reduce((s, b) => s + b.kg, 0), MAXKG[key]), vol = boxes.reduce((s, b) => s + (b.x1 - b.x0) * (b.y1 - b.y0) * (b.z1 - b.z0), 0) / (area(T.prof) * T.Dp); return { kg, vol, pcs: boxes.length, awbs: new Set(boxes.map((b) => b.a)).size }; }

/* ---------- hero: Boeing 777 Freighter flight console ---------- */
(function () {
  const fus = $("fus"), iso = $("iso3"); if (!fus || !iso) return;
  const F = B_AC.find((a) => a.id === "B777F");
  const SL = [];
  /* main deck: rows of two Q7 pallets, the last row single (as the builder models the 777F); lower deck: forward pallets, aft AKE pairs */
  const mainX0 = 170, mainX1 = 900, mp = (mainX1 - mainX0) / F.main.rows;
  for (let i = 0; i < F.main.rows; i++) SL.push({ id: "M" + (i + 1), deck: "Main deck", key: "PMC7", n: i === F.main.rows - 1 && F.main.lastSingle ? 1 : 2, x: mainX0 + i * mp + 2, w: mp - 4, y: 70, h: 66 });
  const fp = (560 - 236) / F.low.fwd.pal;
  for (let i = 0; i < F.low.fwd.pal; i++) SL.push({ id: "F" + (i + 1), deck: "Forward hold", key: "PMCL", n: 1, x: 236 + i * fp + 2, w: fp - 4, y: 148, h: 38 });
  const ap = (872 - 626) / F.low.aft.rows;
  for (let i = 0; i < F.low.aft.rows; i++) SL.push({ id: "A" + (i + 1), deck: "Aft hold", key: "AKE", n: 2, x: 626 + i * ap + 2, w: ap - 4, y: 152, h: 34 });
  const OPEN = new Set(["M14", "A7"]); /* left open to show spare positions */
  SL.forEach((s, k) => { s.open = OPEN.has(s.id); s.ulds = s.open ? [] : Array.from({ length: s.n }, (_, j) => { const b = pack(B_ULD[s.key], 11 + k * 7 + j * 101); return { boxes: b, st: stats(B_ULD[s.key], s.key, b) }; }); s.awb = [COLS[k % 8], COLS[(k * 3 + 1) % 8], COLS[(k * 5 + 2) % 8]]; });
  const all = SL.flatMap((s) => s.ulds);
  $("fUld").textContent = String(all.length);
  $("fWt").textContent = (all.reduce((t, u) => t + u.st.kg, 0) / 1000).toFixed(1) + " t";
  $("fVol").textContent = Math.round(all.reduce((t, u) => t + u.st.vol, 0) / all.length * 100) + "%";

  /* side view */
  let s = "";
  s += `<path d="M150,50 L960,50 C1030,50 1085,64 1150,96 L1150,112 C1088,152 1018,190 930,200 L150,200 C96,200 58,170 58,126 C58,80 96,50 150,50 Z" fill="rgba(255,255,255,.025)" stroke="rgba(226,232,255,.22)" stroke-width="1.2"/>`;
  s += `<path d="M990,52 L1072,8 L1112,8 L1098,64 Z" fill="rgba(255,255,255,.03)" stroke="rgba(226,232,255,.22)" stroke-width="1.2"/><path d="M1072,8 L1112,8 L1106,30 L1062,30 Z" fill="#FFD21F" opacity=".9"/>`;
  s += `<path d="M78,92 C88,80 104,74 124,73 L132,86 L84,96 Z" fill="rgba(226,232,255,.18)"/>`;
  s += `<path d="M520,198 L640,198 L790,250 L760,256 Z" fill="rgba(255,255,255,.02)" stroke="rgba(226,232,255,.14)"/>`;
  s += `<rect x="520" y="206" width="104" height="34" rx="17" fill="rgba(255,255,255,.03)" stroke="rgba(226,232,255,.16)"/>`;
  s += `<line x1="150" y1="141" x2="930" y2="141" stroke="rgba(226,232,255,.2)"/>`;
  s += `<rect x="232" y="145" width="332" height="45" rx="3" fill="none" stroke="rgba(226,232,255,.1)" stroke-dasharray="3 3"/><rect x="622" y="145" width="254" height="45" rx="3" fill="none" stroke="rgba(226,232,255,.1)" stroke-dasharray="3 3"/>`;
  s += `<rect x="882" y="150" width="40" height="34" rx="3" fill="none" stroke="rgba(226,232,255,.18)" stroke-dasharray="3 3"/><text x="902" y="171" text-anchor="middle" font-size="9" fill="#7D879C" font-family="IBM Plex Mono,monospace">BULK</text>`;
  const lab = (x, y, t, a) => `<text x="${x}" y="${y}" ${a || ""} font-size="10.5" letter-spacing=".06em" fill="#7D879C" font-family="IBM Plex Mono,monospace">${t}</text>`;
  s += lab(170, 40, "MAIN DECK · " + F.main.rows + " ROWS · Q7 PALLETS");
  s += lab(236, 218, "FWD HOLD · " + F.low.fwd.pal + " PALLETS");
  s += lab(876, 218, "AFT HOLD · " + F.low.aft.rows + " ROWS AKE", 'text-anchor="end"');
  s += lab(40, 140, "FWD", 'text-anchor="middle" transform="rotate(-90 40 140)"');
  /* doors: main deck cargo door aft left, lower-deck doors forward and aft */
  s += `<line x1="905" y1="66" x2="905" y2="136" stroke="#8FA8FF" stroke-width="2.4" stroke-linecap="round" opacity=".7"/><line x1="300" y1="199" x2="346" y2="199" stroke="#8FA8FF" stroke-width="2.4" stroke-linecap="round" opacity=".7"/><line x1="690" y1="199" x2="736" y2="199" stroke="#8FA8FF" stroke-width="2.4" stroke-linecap="round" opacity=".7"/>`;
  SL.forEach((sl, k) => {
    const name = `${sl.deck} position ${sl.id}${sl.open ? ", open" : ""}`;
    s += `<g class="pos" data-k="${k}" tabindex="0" role="button" aria-label="${name}">`;
    s += `<rect x="${sl.x.toFixed(1)}" y="${sl.y}" width="${sl.w.toFixed(1)}" height="${sl.h}" rx="2" fill="none" stroke="rgba(226,232,255,.16)" stroke-dasharray="2.5 2.5"/>`;
    if (!sl.open) {
      const fill = sl.ulds[0].st.vol, hh = sl.h * Math.max(.55, Math.min(1, fill + .25)), sh = [.5, .3, .2];
      let yy = sl.y + sl.h;
      s += `<g class="ld" style="opacity:0;transition:opacity .35s ease ${(RM ? 0 : k * 0.045).toFixed(2)}s">`;
      sl.awb.forEach((c, j) => { const h = hh * sh[j]; yy -= h; s += `<rect x="${(sl.x + .5).toFixed(1)}" y="${yy.toFixed(1)}" width="${(sl.w - 1).toFixed(1)}" height="${(h - .6).toFixed(1)}" fill="${c}" opacity=".88"/>`; });
      s += `</g>`;
    }
    s += `<rect class="hl" x="${(sl.x - 1.5).toFixed(1)}" y="${sl.y - 1.5}" width="${(sl.w + 3).toFixed(1)}" height="${sl.h + 3}" rx="3"/>`;
    s += `<text x="${(sl.x + sl.w / 2).toFixed(1)}" y="${sl.y - 4}" text-anchor="middle" font-size="8.5" fill="#7D879C" font-family="IBM Plex Mono,monospace" opacity="${sl.deck === "Main deck" ? 1 : 0}">${sl.id}</text>`;
    s += `</g>`;
  });
  fus.innerHTML = s;
  const loadIn = () => fus.querySelectorAll(".ld").forEach((g) => (g.style.opacity = "1"));
  if (RM || !("IntersectionObserver" in window)) loadIn(); else new IntersectionObserver((es, o) => { if (es.some((e) => e.isIntersecting)) { loadIn(); o.disconnect(); } }, { threshold: .2 }).observe(fus);

  /* 3D view of the selected ULD */
  const VW = 560, VH = 320, CS = Math.cos(Math.PI / 6), SN = .5;
  let cur = null, boxes = [], yaw = -.6, t0 = 0, auto = true, lastSwitch = 0;
  function fit(T) { if (T._f) return T._f; let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (let deg = 0; deg < 360; deg += 15) { const t = deg * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t); T.prof.forEach(([x, zz]) => [0, T.Dp].forEach((y) => { const dx = x - T.W / 2, dy = y - T.Dp / 2, rx = dx * ct - dy * st, ry = dx * st + dy * ct, X = (rx - ry) * CS, Y = (rx + ry) * SN - zz; a = Math.min(a, X); b = Math.max(b, X); c = Math.min(c, Y); d = Math.max(d, Y); })); }
    const sc = Math.min((VW - 60) / (b - a), (VH - 80) / (d - c)); return (T._f = { s: sc, ox: VW / 2 - (a + b) / 2 * sc, oy: VH / 2 + 14 - (c + d) / 2 * sc }); }
  function draw(shown, drop) {
    const T = B_ULD[cur.key], Fz = fit(T), ct = Math.cos(yaw), st = Math.sin(yaw);
    const P = (x, y, z) => { const dx = x - T.W / 2, dy = y - T.Dp / 2, rx = dx * ct - dy * st, ry = dx * st + dy * ct; return (Fz.ox + (rx - ry) * CS * Fz.s).toFixed(1) + "," + (Fz.oy + ((rx + ry) * SN - z) * Fz.s).toFixed(1); };
    const poly = (p, f, e) => `<polygon points="${p.join(" ")}" fill="${f}" ${e || ""}/>`;
    const bx = bounds(T.prof, 0);
    let o = `<ellipse cx="${VW / 2}" cy="${VH - 34}" rx="${VW * .32}" ry="18" fill="rgba(0,0,0,.35)"/>`;
    o += poly([P(bx[0], 0, -7), P(bx[1], 0, -7), P(bx[1], T.Dp, -7), P(bx[0], T.Dp, -7)], "#2A3346") + poly([P(bx[0], 0, 0), P(bx[1], 0, 0), P(bx[1], T.Dp, 0), P(bx[0], T.Dp, 0)], "#3B465D");
    const faces = [{ n: [ct, st], c: (b) => [[b.x1, b.y0], [b.x1, b.y1]] }, { n: [-ct, -st], c: (b) => [[b.x0, b.y1], [b.x0, b.y0]] }, { n: [-st, ct], c: (b) => [[b.x1, b.y1], [b.x0, b.y1]] }, { n: [st, -ct], c: (b) => [[b.x0, b.y0], [b.x1, b.y0]] }].filter((f) => f.n[0] + f.n[1] > 0);
    const list = boxes.slice(0, shown).map((b, i) => { const dx = (b.x0 + b.x1) / 2 - T.W / 2, dy = (b.y0 + b.y1) / 2 - T.Dp / 2; return { b, i, d: dx * ct - dy * st + dx * st + dy * ct }; }).sort((p, q) => p.b.z0 - q.b.z0 || p.d - q.d);
    const stk = 'stroke="rgba(6,8,13,.55)" stroke-width=".6"';
    list.forEach(({ b, i }) => {
      const lift = i === shown - 1 ? drop : 0, z0 = b.z0 + lift, z1 = b.z1 + lift, col = b.a < 3 ? cur.awb[b.a] : COLS[(b.a + 4) % 8];
      faces.forEach((f) => { const [[ax, ay], [bx2, by]] = f.c(b); const p = [P(ax, ay, z0), P(bx2, by, z0), P(bx2, by, z1), P(ax, ay, z1)]; o += poly(p, col, stk) + poly(p, "rgba(0,0,0," + (0.34 - 0.14 * (f.n[0] - f.n[1]) / 1.414).toFixed(2) + ")"); });
      const top = [P(b.x0, b.y0, z1), P(b.x1, b.y0, z1), P(b.x1, b.y1, z1), P(b.x0, b.y1, z1)]; o += poly(top, col, stk) + poly(top, "rgba(255,255,255," + b.v.toFixed(2) + ")");
    });
    const ws = 'fill="none" stroke="#FFD21F" stroke-width="1.2" stroke-dasharray="5 4" opacity=".75"';
    [0, T.Dp].forEach((y) => { o += `<polygon points="${T.prof.map(([x, z]) => P(x, y, z)).join(" ")}" ${ws}/>`; });
    T.prof.forEach(([x, z]) => { const [a1, a2] = P(x, 0, z).split(","), [b1, b2] = P(x, T.Dp, z).split(","); o += `<line x1="${a1}" y1="${a2}" x2="${b1}" y2="${b2}" ${ws}/>`; });
    iso.innerHTML = o;
  }
  function select(k, byUser) {
    const sl = SL[k]; if (!sl) return;
    if (byUser) auto = false;
    fus.querySelectorAll(".pos").forEach((g) => g.classList.toggle("sel", +g.dataset.k === k));
    cur = sl; const T = B_ULD[sl.key], u = sl.ulds[0];
    boxes = u ? u.boxes : []; t0 = performance.now(); lastSwitch = t0;
    const kind = sl.key === "AKE" ? "AKE container" : "PMC pallet";
    $("c3dT").textContent = sl.deck + " · " + sl.id + (sl.n === 2 ? " (1 of 2)" : "");
    $("c3dC").textContent = T.contour;
    $("sName").textContent = sl.open ? "Open position" : kind;
    $("sSub").textContent = sl.deck + (sl.n === 2 ? " · row of two" : "") + " · max gross " + fmt(MAXKG[sl.key]) + " kg";
    if (u) {
      $("sVol").textContent = Math.round(u.st.vol * 100) + "% of " + T.vol + " m³";
      $("sWt").textContent = fmt(u.st.kg) + " / " + fmt(MAXKG[sl.key]) + " kg";
      $("bVol").style.width = Math.round(u.st.vol * 100) + "%"; $("bWt").style.width = Math.round(u.st.kg / MAXKG[sl.key] * 100) + "%";
      $("sOk").textContent = "✓ " + u.st.pcs + " pieces · " + u.st.awbs + " AWBs · all inside the contour";
    } else {
      $("sVol").textContent = "0% of " + T.vol + " m³"; $("sWt").textContent = "0 / " + fmt(MAXKG[sl.key]) + " kg";
      $("bVol").style.width = "0"; $("bWt").style.width = "0"; $("sOk").textContent = "Spare position: still sellable";
    }
    draw(boxes.length, 0); /* full picture at once; the loop replays the build while on screen */
  }
  fus.addEventListener("click", (e) => { const g = e.target.closest(".pos"); if (g) select(+g.dataset.k, true); });
  fus.addEventListener("keydown", (e) => {
    const g = e.target.closest(".pos"); if (!g) return; const k = +g.dataset.k;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(k, true); }
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); const n = (k + (e.key === "ArrowRight" ? 1 : SL.length - 1)) % SL.length; fus.querySelector(`.pos[data-k="${n}"]`).focus(); select(n, true); }
  });
  const tour = [2, 16, 6, 20, 10, 15];
  let ti = 0;
  select(tour[0]);
  if (RM) return;
  const STEP = 55;
  loop(iso, () => {
    const now = performance.now(), el = now - t0, n = Math.min(boxes.length, Math.floor(el / STEP) + 1), p = Math.min(1, (el - (n - 1) * STEP) / STEP);
    yaw += .0028; draw(n, n < boxes.length || p < 1 ? Math.pow(1 - p, 2) * 46 : 0);
    if (auto && n >= boxes.length && now - lastSwitch > boxes.length * STEP + 4200) { ti = (ti + 1) % tour.length; select(tour[ti]); }
  });
})();

/* ---------- product tabs ---------- */
(function () {
  const tabs = [...document.querySelectorAll('#tabs [role="tab"]')]; if (!tabs.length) return;
  function show(t, focus) {
    tabs.forEach((x) => { const on = x === t; x.setAttribute("aria-selected", String(on)); x.tabIndex = on ? 0 : -1; const v = $(x.getAttribute("aria-controls")); v.hidden = !on; if (on) { v.classList.remove("enter"); void v.offsetWidth; v.classList.add("enter"); } });
    if (focus) t.focus();
    if (matchMedia("(max-width: 960px)").matches) t.scrollIntoView({ block: "nearest", inline: "nearest", behavior: RM ? "auto" : "smooth" });
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => show(t));
    t.addEventListener("keydown", (e) => {
      const k = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (k) { e.preventDefault(); show(tabs[(i + k + tabs.length) % tabs.length], true); }
      else if (e.key === "Home") { e.preventDefault(); show(tabs[0], true); }
      else if (e.key === "End") { e.preventDefault(); show(tabs[tabs.length - 1], true); }
    });
  });
})();

/* ---------- aircraft and ULD explorer ---------- */
(function () {
  const list = $("aclist"); if (!list) return;
  const KEYS = ["AKE", "AKH", "PMCL", "PMC6", "PMC7", "PAGN", "PGA"], LABEL = { AKE: "AKE", AKH: "AKH", PMCL: "PMC lower", PMC6: "PMC Q6", PMC7: "PMC Q7", PAGN: "PAG 737F", PGA: "PGA 20 ft" };
  const ref = {}; let grp = ""; const groups = [];
  REF_AC.forEach((r) => { if (r.length === 1) { grp = r[0]; groups.push({ name: grp, items: [] }); } else { ref[r[0]] = r; groups[groups.length - 1].items.push(r[0]); } });
  const byName = Object.fromEntries(B_AC.map((a) => [a.name, a]));
  $("nAc").textContent = Object.keys(ref).length + " aircraft types";
  /* ULD types the Cargo Builder uses on each aircraft (same rules as build.html) */
  function typesFor(a) { const t = []; if (a.g === "belly") t.push("AKE", "PMCL"); else if (a.g === "narrow") { if (a.akh) t.push("AKH"); } else { if (a.low) t.push("AKE", "PMCL"); t.push(...(a.mainTypes || ["PMC6", "PMC7"])); if (!a.noPGA) t.push("PGA"); } return t; }
  list.innerHTML = groups.map((g) => `<div><h3>${esc(g.name)}</h3><ul>${g.items.map((n) => `<li><button class="acb" type="button" aria-pressed="false" data-ac="${esc(n)}">${esc(n.replace(/^(Boeing|Airbus) /, ""))}</button></li>`).join("")}</ul></div>`).join("");
  let uSel = "PMC7", used = [];
  function deck(a, r) {
    const wide = a.g !== "narrow", x0 = wide ? 50 : 140, x1 = wide ? 950 : 860, top = 40, bot = 180, mid = 128, L = x1 - x0;
    const X = (f) => x0 + f * L;
    let s = `<path d="M${x0 + 70},${top} L${x1 - 150},${top} C${x1 - 80},${top} ${x1 - 30},${top + 14} ${x1},${top + 44} L${x1},${top + 58} C${x1 - 60},${bot - 20} ${x1 - 120},${bot} ${x1 - 180},${bot} L${x0 + 70},${bot} C${x0 + 25},${bot} ${x0},${bot - 30} ${x0},${(top + bot) / 2} C${x0},${top + 25} ${x0 + 25},${top} ${x0 + 70},${top} Z" fill="rgba(255,255,255,.025)" stroke="rgba(226,232,255,.22)" stroke-width="1.2"/>`;
    s += `<line x1="${x0 + 60}" y1="${mid}" x2="${x1 - 120}" y2="${mid}" stroke="rgba(226,232,255,.2)"/>`;
    const lab = (x, y, t, anchor) => `<text x="${x}" y="${y}" font-size="11" letter-spacing=".05em" fill="#98A2B6" font-family="IBM Plex Mono,monospace"${anchor ? ` text-anchor="${anchor}"` : ""}>${esc(t)}</text>`;
    const slot = (x, y, w, h, c) => `<rect x="${x.toFixed(1)}" y="${y}" width="${Math.max(1, w).toFixed(1)}" height="${h}" rx="2" fill="${c || "rgba(255,210,31,.16)"}" stroke="rgba(255,210,31,.55)" stroke-width=".8"/>`;
    if (a.main) {
      const n = a.main.rows, f0 = .1, f1 = .8, p = (f1 - f0) * L / n;
      for (let i = 0; i < n; i++) { const single = a.main.single || (a.main.lastSingle && i === n - 1); s += slot(X(f0) + i * p + 2, 58, p - 4, mid - 62, single ? "rgba(255,210,31,.08)" : null); }
      const pallets = a.main.single ? n : n * 2 - (a.main.lastSingle ? 1 : 0);
      s += lab(X(f0), 30, `MAIN DECK · ${n} ROWS · ${pallets} POSITIONS${a.main.single ? " (SINGLE FILE)" : ""}`);
    } else if (a.g !== "freighter") {
      for (let i = 0; i < 26; i++) s += `<rect x="${(X(.12) + i * L * .028).toFixed(1)}" y="78" width="6" height="9" rx="3" fill="rgba(226,232,255,.14)"/>`;
      s += lab(X(.12), 30, "PASSENGER CABIN · CARGO BELOW THE FLOOR");
    }
    const hold = a.low || a.akh;
    if (hold) {
      const per = a.akh ? 1 : 2, unit = a.akh ? "AKH" : "LD3";
      [["fwd", .14, .44, "FWD"], ["aft", .54, .82, "AFT"]].forEach(([k, f0, f1, nm]) => {
        const n = hold[k].rows, p = Math.min((f1 - f0) * L / n, 40);
        for (let i = 0; i < n; i++) s += slot(X(f0) + i * p + 1.5, mid + 6, p - 3, 36);
        const pal = hold[k].pal ? ` or ${hold[k].pal} pallets` : "";
        s += lab(X(f0), bot + 22, `${nm} · ${n * per} ${unit}${pal}`);
      });
    }
    if (a.bulkHolds) {
      const bh = Object.entries(a.bulkHolds);
      bh.forEach(([k, h]) => { const f0 = bh.length === 1 ? .84 : (k === "fwd" ? .16 : .52), f1 = bh.length === 1 ? .92 : (k === "fwd" ? .44 : .82); s += `<rect x="${X(f0)}" y="${mid + 6}" width="${X(f1) - X(f0)}" height="36" rx="3" fill="none" stroke="rgba(226,232,255,.35)" stroke-dasharray="4 3"/>`; s += lab(bh.length === 1 ? X(f1) : X(f0), bot + 22 + (bh.length === 1 && hold ? 18 : 0), `${k === "bulk" ? "BULK" : k.toUpperCase() + " BULK"} · ${h.m3} m³`, bh.length === 1 ? "end" : ""); });
    } else if (a.g === "belly") {
      s += `<rect x="${X(.84)}" y="${mid + 6}" width="${X(.9) - X(.84)}" height="36" rx="3" fill="none" stroke="rgba(226,232,255,.35)" stroke-dasharray="4 3"/>` + lab(X(.9), bot + 40, `BULK · ${r[6]} m³`, "end");
    }
    s += lab(x0 - 14, (top + bot) / 2 + 4, "FWD", "end");
    return s.replace(/<svg[^>]*>/, "") ;
  }
  function pickAc(name) {
    const a = byName[name], r = ref[name]; if (!a || !r) return;
    list.querySelectorAll(".acb").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ac === name)));
    $("acName").textContent = name;
    $("acSub").textContent = { belly: "Wide-body passenger · lower deck", narrow: "Narrow-body passenger", freighter: a.main && a.low ? "Freighter · main and lower deck" : "Freighter · main deck" }[a.g];
    const st = $("acStat"); st.className = "tag " + (r[7] === "v" ? "live" : "early"); st.textContent = r[7] === "v" ? "Sourced" : "Verify";
    st.title = r[7] === "v" ? "Has a public source" : "Working value to confirm in the manufacturer's airport-planning document";
    $("deck").innerHTML = deck(a, r);
    $("deck").setAttribute("aria-label", "Deck plan of the " + name + ": " + r[1] + (r[2] !== "—" ? "; main deck " + r[2] : ""));
    used = typesFor(a);
    const cells = [["Lower deck", r[1]], ["Main deck", r[2]], ["Fwd door W×H cm", r[3], 1], ["Aft door W×H cm", r[4], 1], ["Bulk / main door", r[5], 1], ["Bulk m³", r[6], 1], ["ULD types in the builder", used.length ? used.map((k) => LABEL[k]).join(", ") : "None: bulk loading"], ["Group", { belly: "Wide-body (belly)", narrow: "Narrow-body", freighter: "Freighter" }[a.g]]];
    $("specs").innerHTML = cells.map(([k, v, m]) => `<div><dt>${esc(k)}</dt><dd${m ? ' class="m"' : ""}>${esc(v)}</dd></div>`).join("");
    $("acSrc").innerHTML = `Source: <a href="${esc(r[9])}" target="_blank" rel="noopener">${esc(r[8])} ↗</a>`;
    if (used.length && !used.includes(uSel)) uSel = used[used.length - 1];
    chips(); pickUld(uSel);
  }
  function chips() { $("chips").innerHTML = KEYS.map((k) => `<button class="chip${used.includes(k) ? " used" : ""}" type="button" aria-pressed="${k === uSel}" data-u="${k}">${LABEL[k]}<span class="sr">${used.includes(k) ? " (used on this aircraft)" : ""}</span></button>`).join(""); }
  function pickUld(k) {
    uSel = k; const T = B_ULD[k], r = REF_ULD[KEYS.indexOf(k)];
    $("chips").querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.u === k)));
    $("uName").textContent = r[0]; $("uUse").textContent = r[6];
    $("uKv").innerHTML = [["IATA code", r[1]], ["Base cm", r[2]], ["Contour height cm", r[3]], ["Usable m³", r[4]], ["Max gross kg", r[5].toLocaleString("en-US")]].map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("");
    /* front view of the contour, all types drawn to one scale */
    const sc = .62, ox = 60, base = 250, xs = T.prof.map((p) => p[0]), W = Math.max(...xs) - Math.min(...xs), minX = Math.min(...xs);
    const bx = bounds(T.prof, 0), pts = T.prof.map(([x, z]) => `${(ox + (x - minX) * sc).toFixed(1)},${(base - z * sc).toFixed(1)}`).join(" ");
    const R2 = ox + W * sc, topY = base - T.H * sc;
    let s = `<line x1="20" y1="${base}" x2="400" y2="${base}" stroke="rgba(226,232,255,.12)"/>`;
    s += `<rect x="${(ox + (bx[0] - minX) * sc).toFixed(1)}" y="${base}" width="${((bx[1] - bx[0]) * sc).toFixed(1)}" height="5" fill="#3B465D"/>`;
    s += `<polygon points="${pts}" fill="rgba(255,210,31,.08)" stroke="#FFD21F" stroke-width="1.4" stroke-dasharray="6 4" stroke-linejoin="round"/>`;
    const dim = 'stroke="rgba(226,232,255,.4)" stroke-width="1"', tx = 'font-size="12" fill="#C9D0DE" font-family="IBM Plex Mono,monospace"';
    s += `<line x1="${ox}" y1="${base + 22}" x2="${R2.toFixed(1)}" y2="${base + 22}" ${dim}/><line x1="${ox}" y1="${base + 16}" x2="${ox}" y2="${base + 28}" ${dim}/><line x1="${R2.toFixed(1)}" y1="${base + 16}" x2="${R2.toFixed(1)}" y2="${base + 28}" ${dim}/>`;
    s += `<text x="${((ox + R2) / 2).toFixed(1)}" y="${base + 40}" text-anchor="middle" ${tx}>${W} cm</text>`;
    s += `<line x1="${(R2 + 22).toFixed(1)}" y1="${base}" x2="${(R2 + 22).toFixed(1)}" y2="${topY.toFixed(1)}" ${dim}/><line x1="${(R2 + 16).toFixed(1)}" y1="${topY.toFixed(1)}" x2="${(R2 + 28).toFixed(1)}" y2="${topY.toFixed(1)}" ${dim}/>`;
    s += `<text x="${(R2 + 32).toFixed(1)}" y="${((base + topY) / 2 + 4).toFixed(1)}" ${tx}>${T.H} cm</text>`;
    s += `<text x="20" y="22" font-size="11" letter-spacing=".06em" fill="#7D879C" font-family="IBM Plex Mono,monospace">FRONT VIEW · ${esc(T.contour.toUpperCase())}</text>`;
    s += `<text x="20" y="40" font-size="11" fill="#7D879C" font-family="IBM Plex Mono,monospace">DEPTH ${T.Dp} CM · SAME SCALE FOR ALL TYPES</text>`;
    $("prof").innerHTML = s;
    $("prof").setAttribute("aria-label", `${r[0]} contour: ${W} cm wide, ${T.H} cm high, ${T.Dp} cm deep`);
  }
  list.addEventListener("click", (e) => { const b = e.target.closest(".acb"); if (b) pickAc(b.dataset.ac); });
  $("chips").addEventListener("click", (e) => { const c = e.target.closest(".chip"); if (c) pickUld(c.dataset.u); });
  pickAc("Boeing 777 Freighter");
})();

/* ---------- Module 2 and 3 concept animations (sample figures) ---------- */
(function () {
  const ease = (q) => q < .5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2, cl = (v) => Math.max(0, Math.min(1, v)), seg = (t, a, b) => ease(cl((t - a) / (b - a)));
  const mono = 'font-family="IBM Plex Mono,monospace"', sans = 'font-family="Inter,sans-serif"';
  function run(svg, period, frame, still) { if (!svg) return; frame(still); if (!RM) loop(svg, (t) => frame(t % period)); }
  const rev = $("rev");
  const B = [{ a: "000-18402213", y: 1.45, c: "#8CC152" }, { a: "000-18405526", y: 2.10, c: "#6FB1F0" }, { a: "000-18410031", y: 1.20, c: "#E58FA6" }, { a: "000-55201184", y: 2.65, c: "#B39DF0" }, { a: "000-18417745", y: 1.80, c: "#F5A623" }, { a: "000-18420962", y: 0.95, c: "#5CC8BE" }];
  const NEW = { a: "000-18433310", y: 3.10, c: "#FFD21F" };
  const rank = B.slice().sort((p, q) => q.y - p.y); B.forEach((b) => (b.r = rank.indexOf(b)));
  const low = rank[rank.length - 1], RY = (i) => 36 + i * 21, BX = 100, K = 56;
  run(rev, 10, (t) => {
    const sortP = seg(t, 1.2, 3), offP = seg(t, 3.6, 4.8), addP = seg(t, 5, 6.4), gainP = seg(t, 6.4, 8.2), fade = 1 - seg(t, 9.4, 10);
    let o = `<text x="8" y="18" ${mono} font-size="10" fill="#C9D0DE">Sample flight · bookings</text><text x="292" y="18" text-anchor="end" ${mono} font-size="10" fill="#7D879C">$/kg chargeable</text><g opacity="${fade.toFixed(2)}">`;
    B.forEach((b, i) => {
      let r = i + (b.r - i) * sortP; if (b !== low) r += addP;
      let x = 0, op = 1, col = b.c; if (b === low) { x = -90 * offP; op = 1 - offP; if (t > 3.4) col = "#FF7E8E"; }
      const y = RY(r), w = b.y * K;
      o += `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)})" opacity="${op.toFixed(2)}"><text x="8" y="12" ${mono} font-size="9.5" fill="#98A2B6">${b.a}</text><rect x="${BX}" y="0" width="${w.toFixed(1)}" height="16" rx="3" fill="${col}" opacity=".9"/><text x="${(BX + w - 5).toFixed(1)}" y="12" text-anchor="end" ${mono} font-size="9.5" fill="#0A0C12">${b.y.toFixed(2)}</text></g>`;
    });
    if (addP > 0) { const w = NEW.y * K, x = (1 - addP) * 160; o += `<g transform="translate(${x.toFixed(1)},${RY(0)})" opacity="${addP.toFixed(2)}"><text x="8" y="12" ${mono} font-size="9.5" fill="#EEF1F7">${NEW.a}</text><rect x="${BX}" y="0" width="${w.toFixed(1)}" height="16" rx="3" fill="${NEW.c}"/><text x="${(BX + w - 5).toFixed(1)}" y="12" text-anchor="end" ${mono} font-size="9.5" fill="#0A0C12">${NEW.y.toFixed(2)}</text></g>`; }
    const gain = Math.round(3640 * gainP);
    o += `<text x="8" y="174" ${sans} font-size="11" font-weight="500" fill="${gainP > 0 ? "#4BD69B" : "#98A2B6"}">${gainP > 0 ? "Revenue +$" + gain.toLocaleString("en-US") + " · still fits the contour" : (t < 3.4 ? "Ranking by yield…" : "Weakest booking found")}</text></g>`;
    rev.innerHTML = o;
  }, 8.6);
  const bid = $("bid");
  const BIDS = [{ f: "Forwarder A", p: 1.80, w: 2.0 }, { f: "Forwarder B", p: 2.10, w: 3.5 }, { f: "Forwarder C", p: 1.55, w: 1.2 }, { f: "Forwarder D", p: 1.95, w: 2.2 }];
  const FLOOR = 1.60, CAP = 6.2, ord = BIDS.slice().sort((a, b) => b.p - a.p); BIDS.forEach((b) => (b.r = ord.indexOf(b)));
  const acc = [BIDS[1], BIDS[3]];
  run(bid, 11, (t) => {
    const sortP = seg(t, 4, 5.4), a1 = seg(t, 5.8, 6.6), a2 = seg(t, 6.8, 7.6), fade = 1 - seg(t, 10.3, 11);
    const sold = acc[0].w * a1 + acc[1].w * a2, free = CAP - sold;
    let o = `<g opacity="${fade.toFixed(2)}"><rect x="6" y="8" width="110" height="140" rx="9" fill="rgba(255,255,255,.04)" stroke="rgba(226,232,255,.1)"/>`;
    o += `<text x="16" y="32" ${sans} font-size="15" font-weight="600" fill="#EEF1F7">Your flight</text><text x="16" y="47" ${mono} font-size="10" fill="#7D879C">Sample · 23:45</text>`;
    o += `<text x="16" y="74" ${sans} font-size="10" fill="#98A2B6">Open capacity</text><text x="16" y="98" ${sans} font-size="22" font-weight="600" fill="#EEF1F7">${free.toFixed(1)} t</text>`;
    o += `<rect x="16" y="108" width="90" height="6" rx="3" fill="rgba(255,255,255,.08)"/><rect x="16" y="108" width="${(90 * sold / CAP).toFixed(1)}" height="6" rx="3" fill="#4BD69B"/>`;
    o += `<text x="16" y="134" ${mono} font-size="9.5" fill="#98A2B6">Sold ${sold.toFixed(1)} / ${CAP} t</text><text x="294" y="18" text-anchor="end" ${mono} font-size="9.5" fill="#7D879C">Floor $${FLOOR.toFixed(2)}/kg</text>`;
    BIDS.forEach((b, i) => {
      const arr = seg(t, 0.3 + i * 0.8, 0.9 + i * 0.8); if (arr <= 0) return;
      const r = i + (b.r - i) * sortP, y = 28 + r * 30, x = (1 - arr) * 170, isAcc = acc.includes(b), ap = b === acc[0] ? a1 : (b === acc[1] ? a2 : 0), below = b.p < FLOOR;
      let fill = "rgba(255,255,255,.03)", stroke = "rgba(226,232,255,.14)", tcol = "#EEF1F7", chip = "";
      if (below && t > 4) { tcol = "#7D879C"; chip = `<text x="158" y="22" text-anchor="end" ${sans} font-size="9" fill="#FF7E8E">Below floor</text>`; }
      else if (isAcc && ap > 0.5) { fill = "rgba(75,214,155,.16)"; stroke = "#4BD69B"; chip = `<text x="158" y="22" text-anchor="end" ${sans} font-size="9" font-weight="500" fill="#4BD69B">✓ Accepted</text>`; }
      else if (!isAcc && t > 7.8) { chip = `<text x="158" y="22" text-anchor="end" ${sans} font-size="9" fill="#7D879C">Waitlist</text>`; }
      else if (i === 1 && t > 4 && t < 5.8) { fill = "rgba(255,210,31,.14)"; stroke = "#FFD21F"; chip = `<text x="158" y="22" text-anchor="end" ${sans} font-size="9" font-weight="500" fill="#FFD21F">Best bid</text>`; }
      o += `<g transform="translate(${(128 + x).toFixed(1)},${y.toFixed(1)})" opacity="${arr.toFixed(2)}"><rect width="166" height="26" rx="6" fill="${fill}" stroke="${stroke}"/><text x="8" y="11" ${sans} font-size="9.5" font-weight="500" fill="${tcol}">${b.f}</text><text x="8" y="22" ${mono} font-size="9" fill="#98A2B6">$${b.p.toFixed(2)}/kg · ${b.w} t</text>${chip}</g>`;
    });
    const revn = Math.round(acc[0].w * 1000 * acc[0].p * a1 + acc[1].w * 1000 * acc[1].p * a2);
    o += `<text x="6" y="172" ${sans} font-size="11" font-weight="500" fill="${revn > 0 ? "#4BD69B" : "#98A2B6"}">${revn > 0 ? "$" + revn.toLocaleString("en-US") + " booked into the build plan" : (t < 4 ? "Bids arriving…" : "Sorting by price…")}</text></g>`;
    bid.innerHTML = o;
  }, 9);
})();

/* ---------- capacity estimate ---------- */
(function () {
  const ids = ["rF", "rP", "rG", "rY"]; if (!$("rF")) return;
  function roi() {
    const f = +$("rF").value, p = +$("rP").value, g = +$("rG").value, y = +$("rY").value, kg = f * p * 1000 * g / 100, v = kg * y;
    $("oF").textContent = fmt(f); $("oP").textContent = p + " t"; $("oG").textContent = g + "%"; $("oY").textContent = "$" + y.toFixed(2);
    $("roiV").textContent = "+$" + fmt(v) + " / month"; $("roiF").textContent = "via +" + g + "% volume use · " + fmt(kg / 1000) + " t more cargo a month";
    ids.forEach((id) => { const e = $(id); e.style.setProperty("--p", ((e.value - e.min) / (e.max - e.min) * 100).toFixed(1) + "%"); });
  }
  ids.forEach((id) => $(id).addEventListener("input", roi)); roi();
})();

/* ---------- About dialog and the request form ---------- */
(function () {
  const REQ_URL = "/api/request";
  const aboutDlg = $("aboutDlg");
  const openAbout = () => { if (aboutDlg.open) return; if (aboutDlg.showModal) aboutDlg.showModal(); else aboutDlg.setAttribute("open", ""); aboutDlg.scrollTop = 0; };
  const closeAbout = () => { if (aboutDlg.close) aboutDlg.close(); else aboutDlg.removeAttribute("open"); };
  document.querySelectorAll("[data-about]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); openAbout(); }));
  $("aboutX").addEventListener("click", closeAbout);
  aboutDlg.addEventListener("click", (e) => { if (e.target === aboutDlg) closeAbout(); });
  aboutDlg.addEventListener("close", () => { if (location.hash === "#about") history.replaceState(null, "", location.pathname + location.search); });

  const BOX = { Demo: "m1", "Optimize revenue": "m2", "Bid your space": "m3" };
  function openAccess(v) {
    $("access").hidden = false;
    if (v && BOX[v] && $(BOX[v])) $(BOX[v]).checked = true;
    if (v === "Demo" && $("fMsg") && !$("fMsg").value) $("fMsg").value = "I would like a demo of AdeyIQ.";
    $("access").scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "start" });
    setTimeout(() => { const n = $("fName"); if (n) n.focus({ preventScroll: true }); }, 450);
  }
  document.querySelectorAll("[data-req]").forEach((b) => b.addEventListener("click", () => openAccess(b.dataset.req)));
  $("accClose").addEventListener("click", () => { $("access").hidden = true; $("contact").scrollIntoView({ block: "start" }); });
  const fromHash = () => { const h = location.hash; if (h === "#about") openAbout(); else if (h === "#access") openAccess(null); else if (h === "#demo") openAccess("Demo"); };
  fromHash(); window.addEventListener("hashchange", fromHash);

  [["fName", "eName"], ["fEmail", "eEmail"]].forEach(([f, e]) => $(f).addEventListener("input", () => { $(f).removeAttribute("aria-invalid"); $(e).textContent = ""; }));
  ["m1", "m2", "m3"].forEach((id) => $(id).addEventListener("change", () => { $("eMod").textContent = ""; }));
  function validate() {
    let ok = true; const name = $("fName").value.trim(), email = $("fEmail").value.trim();
    if (!["m1", "m2", "m3"].some((id) => $(id).checked)) { $("eMod").textContent = "Choose at least one."; ok = false; }
    if (!name) { $("fName").setAttribute("aria-invalid", "true"); $("eName").textContent = "Enter your full name."; ok = false; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { $("fEmail").setAttribute("aria-invalid", "true"); $("eEmail").textContent = "Enter a valid email, like name@company.com."; ok = false; }
    return ok;
  }
  const payload = () => ({ name: $("fName").value.trim(), email: $("fEmail").value.trim(), company: $("fCompany").value.trim(), phone: $("fPhone").value.trim(),
    modules: ["m1", "m2", "m3"].filter((id) => $(id).checked).map((id) => $(id).value), message: $("fMsg").value.trim().slice(0, 2000), createdAt: new Date().toISOString(), status: "new" });
  const showDone = (p) => { $("formBox").innerHTML = `<div class="done" role="status"><b>Request sent.</b><p style="margin:6px 0 0;color:var(--fg-2)">Thanks, ${esc(p.name)}. The AdeyIQ team will reply to <span class="mono">${esc(p.email)}</span> about ${esc(p.modules.join(" and "))}.</p></div>`; };
  function showFallback(p) {
    const txt = `AdeyIQ access request\nInterested in: ${p.modules.join(", ")}\nName: ${p.name}\nEmail: ${p.email}\nCompany: ${p.company || "-"}\nPhone: ${p.phone || "-"}\nMessage: ${p.message || "-"}`;
    $("formBox").innerHTML = `<div class="done" role="status" style="border-color:rgba(255,210,31,.4);background:var(--accent-soft)"><b style="color:var(--fg)">Your request is ready to send</b><p style="margin:6px 0 0;color:var(--muted)">We couldn't send it just now. Copy it and send it to the AdeyIQ team on WhatsApp or LinkedIn; we reply within two working days.</p><div class="copybox" id="cb">${esc(txt)}</div><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="btn sm" type="button" id="cpy">Copy request</button><a class="btn sm" href="https://wa.me/251946566225" target="_blank" rel="noopener noreferrer">Open WhatsApp</a><span class="note" id="cpyN" aria-live="polite"></span></div></div>`;
    $("cpy").addEventListener("click", () => { const sel = () => { const r = document.createRange(); r.selectNodeContents($("cb")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); $("cpyN").textContent = "Selected. Press Ctrl+C to copy."; };
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => { $("cpyN").textContent = "Copied."; }).catch(sel); else sel(); });
  }
  $("reqForm").addEventListener("submit", async (e) => {
    e.preventDefault(); $("eSend").textContent = ""; if (!validate()) return;
    const p = payload(), btn = $("fSend"); btn.disabled = true; btn.textContent = "Sending…";
    try {
      const r = await fetch(REQ_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(Object.assign({}, p, { page: location.href, website: $("fWeb").value })) });
      if (r.ok) showDone(p); else { btn.disabled = false; btn.textContent = "Send request"; showFallback(p); }
    } catch { btn.disabled = false; btn.textContent = "Send request"; showFallback(p); }
  });
})();
})();
