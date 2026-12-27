// Regression tests for the Cargo Builder packing engine. The engine code is read straight from
// public/adeyiq/build.html (the page users run), so these tests check exactly what ships. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync(new URL("../public/adeyiq/build.html", import.meta.url), "utf8").replace(/\r/g, "");
function slice(from, to) {
  const s = html.indexOf(from), e = html.indexOf(to, s + from.length);
  assert.ok(s >= 0 && e > s, `engine marker not found: ${from}`);
  return html.slice(s, e);
}
const src =
  slice("const ULD={", "\n};") + "\n};\n" +
  slice("function bounds(prof,z)", "\nlet yaw=") +
  "\nthis.E={ULD,bounds,packItems,layerPack};";
const ctx = { Math, Map, Set, Array, Number, String, JSON };
vm.createContext(ctx);
vm.runInContext(src, ctx);
const { ULD, bounds, packItems } = ctx.E;

// deterministic random numbers so failures can be reproduced
function rng(seed) { return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); }
let nextId = 0;
const ship = (l, w, h, pcs, wt = pcs * 20) => ({ id: "s" + ++nextId, l, w, h, pcs, wt, shc: [] });

const TOL = 0.6;
function checkBuild(type, items) {
  const T = ULD[type];
  const total = items.reduce((n, i) => n + i.p, 0);
  const r = packItems(type, items, false);
  const boxes = r.boxes;
  assert.equal(boxes.length + r.notShown + r.notDrawn, total, `${type}: every piece is either placed or reported as not fitting`);
  for (const b of boxes) {
    assert.ok(b.y0 >= -TOL && b.y1 <= T.Dp + TOL, `${type}: box inside the base depth (${b.y0}..${b.y1} of ${T.Dp})`);
    assert.ok(b.z0 >= -TOL && b.z1 <= T.H + TOL, `${type}: box under the contour height (${b.z1} of ${T.H})`);
    for (const z of [b.z0, b.z1]) {
      const [lo, hi] = bounds(T.prof, Math.min(z, T.H));
      assert.ok(b.x0 >= lo - TOL && b.x1 <= hi + TOL, `${type}: box ${b.x0}..${b.x1} inside the contour ${lo}..${hi} at height ${z}`);
    }
    if (b.z0 > TOL) {
      let s = 0;
      for (const o of boxes)
        if (Math.abs(o.z1 - b.z0) < TOL)
          s += Math.max(0, Math.min(b.x1, o.x1) - Math.max(b.x0, o.x0)) * Math.max(0, Math.min(b.y1, o.y1) - Math.max(b.y0, o.y0));
      const area = (b.x1 - b.x0) * (b.y1 - b.y0);
      assert.ok(s >= 0.85 * area - 1, `${type}: box at height ${b.z0} rests on cargo (${Math.round((100 * s) / area)}% supported)`);
    }
  }
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const ov = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
      const clash = ov(a.x0, a.x1, b.x0, b.x1) > TOL && ov(a.y0, a.y1, b.y0, b.y1) > TOL && ov(a.z0, a.z1, b.z0, b.z1) > TOL;
      assert.ok(!clash, `${type}: boxes ${i} and ${j} overlap`);
    }
  return r;
}

test("bounds follows the contour (AKE slanted side, PMC lower-deck shoulders)", () => {
  assert.deepEqual([...bounds(ULD.AKE.prof, 100)], [0, 201]);
  const [lo] = bounds(ULD.AKE.prof, 32);
  assert.ok(lo > 0 && lo < 45, "AKE floor narrows on the slanted side");
  const top = bounds(ULD.PMCL.prof, 163);
  assert.deepEqual([...top], [18, 300]);
});

test("one box sits on the floor", () => {
  const r = checkBuild("AKE", [{ s: ship(60, 40, 40, 1), p: 1 }]);
  assert.equal(r.boxes.length, 1);
  assert.equal(r.boxes[0].z0, 0);
});

test("a piece taller than the contour is reported, never placed through the roof", () => {
  const r = checkBuild("AKH", [{ s: ship(200, 160, 50, 1), p: 1 }]);
  assert.equal(r.boxes.length, 0);
  assert.equal(r.notShown, 1);
});

for (const type of ["AKE", "AKH", "PMCL", "PMC6", "PAGN", "PMC7", "PGA"]) {
  test(`${type}: random mixed cargo stays inside the contour, supported and without overlaps`, () => {
    const R = rng(type.length * 7919 + 17);
    for (let round = 0; round < 6; round++) {
      const items = Array.from({ length: 3 + Math.floor(R() * 5) }, () => {
        const s = ship(20 + Math.round(R() * 100), 20 + Math.round(R() * 80), 15 + Math.round(R() * 70), 1 + Math.floor(R() * 12));
        return { s, p: s.pcs };
      });
      checkBuild(type, items);
    }
  });
}

test("big builds (over 160 pieces) use layer packing and keep the same rules", () => {
  const items = [{ s: ship(40, 30, 30, 120), p: 120 }, { s: ship(50, 40, 25, 90), p: 90 }];
  const r = checkBuild("PMC7", items);
  assert.ok(r.boxes.length > 160, `placed ${r.boxes.length} pieces`);
  assert.equal(r.notDrawn, 0);
});

// DG segregation rules (IATA DGR Table 9.3.A and 9.3.2.1.3), read from the same page
const dgSrc =
  slice("const DG=[", "\n") + "\n" +
  slice("const FOOD=", "\n  return null}") + "\n  return null}\n" +
  slice("function mk(o)", "}}\n") + "}}\n" +
  "this.D={conflict,mk};";
const dctx = { Math, String, Array, Number, Date, uid: () => "id" };
vm.createContext(dctx);
vm.runInContext(dgSrc, dctx);
const { conflict, mk } = dctx.D;
const dg = (cls, un = "", shc = "") => mk({ awb: "x", dg: cls, un, shc });

test("Table 9.3.A pairs are segregated, others are not", () => {
  for (const [a, b] of [["3", "5.1"], ["4.1", "5.1"], ["4.2", "5.1"], ["4.3", "8"], ["1", "2.2"]])
    assert.ok(conflict(dg(a), dg(b)) && conflict(dg(b), dg(a)), `${a} and ${b} must be kept apart`);
  for (const [a, b] of [["2.2", "5.1"], ["3", "8"], ["1.4S", "3"], ["6.1", "5.1"], ["9", "3"]])
    assert.equal(conflict(dg(a), dg(b)), null, `${a} and ${b} may travel together`);
});

test("UN3480 / UN3090 / UN3551 batteries are kept apart from 1, 2.1, 3, 4.1 and 5.1 (DGR 9.3.2.1.3)", () => {
  for (const un of ["UN3480", "UN 3090", "3551"])
    for (const c of ["1", "2.1", "3", "4.1", "5.1"]) {
      assert.ok(conflict(dg("9", un), dg(c)), `${un} with class ${c}`);
      assert.ok(conflict(dg(c), dg("9", un)), `class ${c} with ${un}`);
    }
  for (const c of ["1.4S", "2.2", "4.2", "4.3", "5.2", "8", "9"])
    assert.equal(conflict(dg("9", "UN3480"), dg(c)), null, `UN3480 with class ${c} needs no segregation`);
  assert.equal(conflict(dg("9", "UN3481"), dg("3")), null, "batteries in or with equipment are not in 9.3.2.1.3");
});

test("explosive divisions are read as class 1, except 1.4S", () => {
  assert.equal(dg("1.1D").dg, "1");
  assert.equal(dg("Class 1.3G").dg, "1");
  assert.equal(dg("1.4s").dg, "1.4S");
  assert.ok(conflict(dg("1.1"), dg("3")));
});

test("DG acceptance list (public/adeyiq/un-list.json) has the entries cargo teams check most", () => {
  const L = JSON.parse(fs.readFileSync(new URL("../public/adeyiq/un-list.json", import.meta.url), "utf8"));
  assert.ok(L.n > 2000 && Object.keys(L.d).length === L.n, `${L.n} UN numbers`);
  const first = (id) => L.d[id][0];
  for (const id of ["UN3480", "UN3090", "UN3551"]) assert.equal(first(id)[4], "Forbidden", `${id} is cargo aircraft only`);
  assert.equal(first("UN1845")[1], "9", "dry ice is class 9");
  assert.equal(first("UN1266")[1], "3", "perfumery products are class 3");
  assert.equal(first("UN0012")[1], "1.4S", "small-arms cartridges are 1.4S");
  assert.equal(dg(first("UN0012")[1]).dg, "1.4S");
  assert.equal(dg(first("UN0081")[1]).dg, "1", "blasting explosives map to class 1");
  for (const rows of Object.values(L.d)) for (const r of rows) assert.equal(r.length, 6);
});

test("packing density of a full AKE does not get worse", () => {
  const r = checkBuild("AKE", [{ s: ship(50, 40, 40, 60), p: 60 }]);
  // Baseline, not an ideal: the slanted AKE floor allows roughly 45 of these boxes by hand; the engine places 36 today.
  assert.ok(r.boxes.length >= 36, `placed ${r.boxes.length} of 60 (baseline 36)`);
});

test("subsidiary hazards are segregated like a primary class (e.g. UN2031: 8 with subsidiary 5.1)", () => {
  const nitric = mk({ awb: "x", dg: "8", sub: "5.1", un: "UN2031" });
  assert.deepEqual([...nitric.sub], ["5.1"]);
  assert.ok(conflict(nitric, dg("3")) && conflict(dg("3"), nitric), "8 (5.1) must be kept apart from class 3");
  assert.ok(conflict(nitric, dg("9", "UN3480")), "subsidiary 5.1 also keeps it away from UN3480 batteries");
  assert.equal(conflict(mk({ awb: "x", dg: "8", un: "UN2031" }), dg("3")), null, "without the subsidiary there is no 3/8 rule");
  assert.ok(conflict(mk({ awb: "x", dg: "3", sub: "6.1" }), mk({ awb: "y", shc: "EAT" })), "subsidiary 6.1 keeps it away from food");
});

test("subsidiary hazards are read from text and cleaned", () => {
  assert.deepEqual([...mk({ dg: "3", sub: "Class 6.1, 8" }).sub], ["6.1", "8"]);
  assert.deepEqual([...mk({ dg: "3", sub: "3; 1.1D" }).sub], ["1"], "same as primary dropped, explosive division read as 1");
  assert.deepEqual([...mk({ dg: "8", sub: "banana" }).sub], [], "unknown values dropped");
  assert.deepEqual([...mk({ dg: "", sub: "5.1" }).sub], [], "no subsidiary without a primary class");
  assert.deepEqual([...mk({ dg: "8", sub: ["5.1"] }).sub], ["5.1"], "kept when loaded back from saved cargo");
});

// ---------- manifest import: header matching, value parsers and the sample files in test/fixtures/manifests ----------
const imp = (() => {
  const src2 =
    slice("const DG=[", "\n") + "\n" + slice("const uid=", "\n") + "\n" +
    slice("/* ---------- reading files ---------- */", "/* manual placement") +
    slice("const LIM=", "\n\n/* ---------- saving") +
    "\nthis.I={rowsToShips,parseCSV,parseDims,num,parseWt,parsePcs,headerField,rsParse,rsMatch};";
  const c = { Math, Set, Array, Number, String, JSON, RegExp, Object, Date, ships: [] };
  vm.createContext(c);
  vm.runInContext(src2, c);
  return c.I;
})();
const plain = (x) => JSON.parse(JSON.stringify(x));
const FIX = new URL("./fixtures/manifests/", import.meta.url);
const sheetjs = (() => {
  const c = vm.createContext({ console });
  vm.runInContext(fs.readFileSync(new URL("../public/vendor/sheetjs/0.20.3/xlsx.full.min.js", import.meta.url), "utf8"), c);
  return c.XLSX;
})();
// read a sample file exactly like the page: CSV through parseCSV, Excel the way xlsx-worker.js reads it
function readFixture(name) {
  if (name.endsWith(".xlsx")) {
    const wb = sheetjs.read(fs.readFileSync(new URL(name, FIX)), { type: "buffer", cellFormula: false, cellHTML: false, cellStyles: false });
    return imp.rowsToShips(sheetjs.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: "" }));
  }
  return imp.rowsToShips(imp.parseCSV(fs.readFileSync(new URL(name, FIX), "utf8")));
}
const brief = (r) => r.list.map((s) => [s.awb, s.pcs, s.wt, `${s.l}x${s.w}x${s.h}`]);

test("header names are matched by their words, chargeable weight is never gross weight", () => {
  const k = (h) => imp.headerField(h).k;
  for (const h of ["Description of goods", "Commodity", "Nature & quantity of goods", "Goods"]) assert.equal(k(h), "nat", h);
  for (const h of ["No. of pcs", "Pkgs", "Pieces", "Qty"]) assert.equal(k(h), "pcs", h);
  for (const h of ["Gross Wt (kg)", "G.W.", "Weight", "Weight (lbs)"]) assert.equal(k(h), "wt", h);
  for (const h of ["Chargeable weight", "Vol. Wt", "Volumetric weight"]) assert.equal(k(h), "chg", h);
  for (const h of ["Dims (cm)", "Length/Width/Height", "LxWxH", "Dimensions"]) assert.equal(k(h), "dims", h);
  assert.equal(k("Volume (m3)"), "vol");
  assert.equal(k("Weight per piece"), "wpp");
  assert.deepEqual([k("L (cm)"), k("W"), k("Height")], ["l", "w", "h"]);
  assert.equal(imp.headerField("L (cm)").unit, "cm");
  assert.equal(imp.headerField("Dims in inches").unit, "in");
  assert.equal(imp.headerField("Weight (lbs)").wunit, "lb");
  for (const h of ["__proto__", "constructor", "prototype", "Remarks"]) assert.equal(k(h), "", h);
  // hub plan columns
  for (const [h, f] of [["Destination", "dst"], ["Origin", "org"], ["Inbound flight", "inb"], ["ETA", "rdy"], ["Ready at hub", "rdy"], ["Status", "st"], ["Through ULD", "thr"]]) assert.equal(k(h), f, h);
});

test("dimensions in one cell, in every common notation and unit", () => {
  const one = (s) => { const d = imp.parseDims(s, ""); assert.ok(d && d.length === 1, s); return [d[0].l, d[0].w, d[0].h]; };
  for (const s of ["120x80x60", "120*80*60", "120 X 80 X 60", "120×80×60", "L120 W80 H60", "120/80/60", "120-80-60", "120 cm x 80 cm x 60 cm", "1200x800x600 mm", "1.2x0.8x0.6 m"])
    assert.deepEqual(one(s), [120, 80, 60], s);
  assert.deepEqual(one("47x31x24 in"), [119.4, 78.7, 61]);
  assert.equal(imp.parseDims("spare parts", ""), null);
  assert.equal(imp.parseDims("21/11/2026", ""), null, "a date is not a size");
  assert.equal(imp.parseDims("120/80/60", "", true), null, "strict mode (goods text, guessing) needs x or *");
});

test("several sizes per AWB, with pieces per size", () => {
  const d = (s) => plain(imp.parseDims(s, "")).map((x) => [x.p, x.l, x.w, x.h]);
  assert.deepEqual(d("2/120x80x60, 1/60x40x40"), [[2, 120, 80, 60], [1, 60, 40, 40]]);
  assert.deepEqual(d("2/120x80x60\n1/60x40x40"), [[2, 120, 80, 60], [1, 60, 40, 40]]);
  for (const s of ["2 @ 120x80x60", "120x80x60/2", "120x80x60x2", "2x120x80x60", "120x80x60 (2)", "2 pcs 120x80x60", "120x80x60 cm, 2 pcs"])
    assert.deepEqual(d(s), [[2, 120, 80, 60]], s);
});

test("sizes inside free text are read in full, or not at all", () => {
  const d = (s) => { const r = imp.parseDims(s, ""); return r && plain(r).map((x) => [x.p, x.l, x.w, x.h]); };
  const ok = {
    "DIMS: 4 @ 120 x 100 x 150 / 6 @ 80 x 60 x 50 cms": [[4, 120, 100, 150], [6, 80, 60, 50]],
    "2 skids 120x100x150 call 0900 000000": [[2, 120, 100, 150]],
    "ROSES IN BOXES 100X40X30 40PCS KEEP COOL": [[40, 100, 40, 30]],
    "120x80x60x2 100x60x50x3": [[2, 120, 80, 60], [3, 100, 60, 50]],
    "12Ox80x6O 2pcs": [[2, 120, 80, 60]],
    "DIM/K100/CMT120-80-60/4": [[4, 120, 80, 60]],
    "120x80x60 500kg 2 pcs, 100x60x50 200kg 3 pcs": [[2, 120, 80, 60], [3, 100, 60, 50]],
    "5 pallets 120x100, heights 150,150,140,130,160": [[2, 120, 100, 150], [1, 120, 100, 140], [1, 120, 100, 130], [1, 120, 100, 160]],
    "3 pallets 120x100 height 150": [[3, 120, 100, 150]],
    "1,200x800x600 mm 2 pcs": [[2, 120, 80, 60]],
    "120L x 80W x 60H cm": [[null, 120, 80, 60]],
    "60x40x30 in boxes 12 ctns": [[12, 60, 40, 30]],
    "000-12345675 2x120x80x90": [[2, 120, 80, 90]],
  };
  for (const [s, want] of Object.entries(ok)) assert.deepEqual(d(s), want, s);
  // a range, a half-read list or a count that does not match: back to the user, never a part of the sizes
  for (const s of ["120x80x90-110 cm 3 plts", "2/120x80x60, 1/100x80x50-70", "100-120x80x60", "4 pallets 120x100, heights 150,140", "2/120x80x60, 3 crates 60x40", "BOLTS M10x50x20", "one crate one metre by eighty by ninety", "tel 0900 000000", "000-12345675"])
    assert.equal(d(s), null, s);
});

test("import: sizes in a Remarks column, unclear sizes named, volume compared with the sizes", () => {
  const r = imp.rowsToShips([["AWB", "Goods", "Pieces", "Weight", "Volume m3", "Remarks"],
    ["000-10000011", "Flowers", "10", "500", "", "DIMS: 4 @ 120 x 100 x 150 / 6 @ 80 x 60 x 50 cms"],
    ["000-10000022", "Parts", "2", "90", "", "120x80x90-110 cm"],
    ["000-10000033", "Tools", "1", "40", "", "keep dry"],
    ["000-10000044", "Paper", "2", "80", "5.0", "2 pcs 100x50x50"],
    ["000-10000055", "Books", "2", "80", "0.5", "2 skids 100x50x50"]]);
  assert.deepEqual(plain(brief(r)).map((x) => [x[0], x[1], x[3]]), [["000-10000011", 4, "120x100x150"], ["000-10000011", 6, "80x60x50"], ["000-10000044", 2, "100x50x50"], ["000-10000055", 2, "100x50x50"]]);
  assert.equal(r.info.read[0].got, "4 × 120×100×150, 6 × 80×60×50");
  assert.equal(r.info.read[0].at, 2);
  assert.deepEqual(plain(r.info.cols.find((c) => c.k === "dims")), { k: "dims", name: "Dimensions", col: "F", label: "Remarks", guessed: true }, "a guessed column still shows its own header");
  assert.equal(r.errs.length, 2);
  assert.deepEqual(plain(r.info.chk), ["000-10000044: the sizes make 0.50 m³, the file says 5 m³"]);
  const u = imp.rowsToShips([["AWB", "Pieces", "Weight", "Dims"], ["000-10000011", "3", "90", "120x80x90-110 cm"], ["000-10000022", "5", "90", "2/50x40x30"]]);
  assert.match(u.errs[0], /line 2: no dimensions: “120x80x90-110 cm” is not clear/);
  assert.ok(u.notes.some((n) => /5 pcs in the pieces column, 2 in the sizes/.test(n)), "one size with fewer pieces than the AWB is flagged");
});

test("the text size reader stays fast on hostile text", () => {
  const t0 = performance.now();
  for (const s of ["1".repeat(1900), "1 x ".repeat(480), "120x100 h " + "150 ".repeat(450), "1,".repeat(900), " ".repeat(1900) + "1", "pcs 1 ".repeat(300), "120x80x60 ".repeat(190), "9".repeat(50000)]) imp.parseDims(s, "", true);
  assert.ok(performance.now() - t0 < 1500, "took " + Math.round(performance.now() - t0) + " ms");
});

test("weights and pieces with units and number formats", () => {
  assert.equal(imp.parseWt("1,234.5 kg"), 1234.5);
  assert.equal(imp.parseWt("1.234,5"), 1234.5);
  assert.equal(imp.parseWt("1 234,5"), 1234.5);
  assert.equal(imp.parseWt("450KG"), 450);
  assert.equal(imp.parseWt("990 lbs"), 449.1);
  assert.equal(imp.parseWt("220", "lb"), 99.8, "pounds from the header unit");
  assert.equal(imp.parseWt("2.5 t"), 2500);
  assert.equal(imp.parseWt(""), null);
  assert.deepEqual(["3 pcs", "3 PKG", "3/3", "3"].map(imp.parsePcs), [3, 3, 3, 3]);
});

test("the old simple layout still imports the same way", () => {
  const r = imp.rowsToShips([["AWB", "Goods", "Pieces", "Weight", "L", "W", "H", "DG", "UN"], ["071-12345675", "Paint", "2", "100", "50", "40", "30", "3", "1263"], [], ["", "No AWB box", "1", "10", "30", "30", "30", "", ""]]);
  assert.deepEqual(plain(brief(r)), [["071-12345675", 2, 100, "50x40x30"], ["No AWB 1", 1, 10, "30x30x30"]]);
  assert.equal(r.list[0].dg, "3");
  assert.equal(r.list[0].un, "UN1263");
  const p = imp.rowsToShips([["AWB", "Goods", "Pieces", "Weight per piece", "L", "W", "H"], ["071-1", "Box", "4", "25", "50", "40", "30"]]);
  assert.equal(p.list[0].wt, 100, "weight per piece x pieces");
  const e = imp.rowsToShips([["AWB", "Goods", "Pieces", "Weight", "L", "W", "H"], ["071-1", "Box", "999999", "10", "50", "40", "30"], ["071-2", "Box", "1", "", "50", "40", "30"]]);
  assert.equal(e.list.length, 0);
  assert.equal(e.errs.length, 2);
  assert.match(e.errs[1], /line 3: no weight/);
});

test("sample: title rows, semicolons, 1.234,5 weights, chargeable column, total line", () => {
  const r = readFixture("title-rows-semicolon.csv");
  assert.equal(r.info.hdr, 3, "header on row 4");
  assert.deepEqual(plain(brief(r)), [
    ["071-10000011", 4, 1234.5, "120x80x60"], ["071-10000022", 2, 450, "120x80x60"], ["071-10000033", 1, 86, "100x50x40"],
    ["071-10000044", 3, 300, "120x80x60"], ["071-10000055", 2, 95.5, "60x40x40"], ["071-10000066", 1, 40, "80x60x50"],
  ]);
  assert.equal(r.info.cols.find((c) => c.k === "wt").label, "Gross Wt (kg)");
  assert.ok(r.info.ignored.some((x) => x.label === "Chargeable weight"));
  assert.equal(r.info.skip["total line"], 1);
  assert.equal(r.errs.length, 0);
  assert.deepEqual(plain(r.list[3].shc), ["HEA"]);
});

test("sample: several sizes in one cell split into lines, weight shared by volume", () => {
  const r = readFixture("multi-dims.csv");
  assert.deepEqual(plain(brief(r)), [
    ["071-20000011", 2, 553.8, "120x80x60"], ["071-20000011", 1, 46.2, "60x40x40"],
    ["071-20000022", 2, 449.1, "120x80x60"],
    ["071-20000033", 3, 947, "100x80x50"], ["071-20000033", 2, 303, "80x60x40"],
    ["071-20000044", 3, 120, "80x50x40"],
  ]);
  const w = (awb) => Math.round(r.list.filter((s) => s.awb === awb).reduce((a, s) => a + s.wt, 0) * 10) / 10;
  assert.equal(w("071-20000011"), 600, "the split keeps the AWB weight");
  assert.equal(w("071-20000033"), 1250);
  assert.ok(r.info.ignored.some((x) => /Volume/.test(x.label)));
  assert.equal(r.info.split, 2);
});

test("sample: no header row, columns guessed from content", () => {
  const r = readFixture("no-header.csv");
  assert.equal(r.info.hdr, -1);
  assert.deepEqual(plain(r.info.guessed).sort(), ["awb", "dims", "nat", "pcs", "wt"]);
  assert.ok(r.info.cols.every((c) => c.label === ""), "no header row: every column says no header");
  assert.deepEqual(plain(brief(r)), [["071-30000011", 10, 250, "100x50x40"], ["071-30000022", 2, 40, "60x40x40"], ["071-30000033", 1, 800, "200x120x100"]]);
  assert.equal(r.list[0].nat, "Fresh flowers");
});

test("sample: tabs, L/W/H columns, weight per piece, repeated header", () => {
  const r = readFixture("lwh-tabs.tsv");
  assert.deepEqual(plain(brief(r)), [["071-40000011", 5, 500, "120x80x60"], ["071-40000022", 4, 100, "60x40x40"], ["071-40000033", 2, 180, "100x80x80"]]);
  assert.equal(r.info.skip["repeated header row"], 1);
  assert.equal(r.list[2].un, "UN1263");
});

test("sample (Excel): two-row header, merged AWB cells, empty column and rows", () => {
  const r = readFixture("merged-awb.xlsx");
  assert.equal(r.info.hdr, 3);
  assert.deepEqual(plain(brief(r)), [
    ["071-50000011", 3, 810, "120x80x60"], ["071-50000011", 2, 90, "60x40x40"],
    ["071-50000022", 1, 250, "150x100x90"],
    ["071-50000033", 4, 400, "100x60x50"], ["071-50000033", 4, 200, "50x40x30"],
  ]);
  assert.ok(r.list.every((s) => s.nat), "goods filled down from the merged cell");
  assert.equal(r.info.skip["total line"], 1);
});

test("sample (Excel): inches and pounds converted", () => {
  const r = readFixture("inches-lbs.xlsx");
  assert.deepEqual(plain(brief(r)), [["071-60000011", 2, 499, "119.4x78.7x61"], ["071-60000022", 1, 99.8, "119.4x78.7x61"], ["071-60000033", 3, 149.7, "61x50.8x50.8"]]);
});

test("sizes in plain millimetres are spotted from the column, and a file with no usable columns says so", () => {
  const r = imp.rowsToShips([["AWB", "Pcs", "Weight", "Dims"], ["071-1", "1", "100", "1200x800x600"], ["071-2", "1", "100", "1000x500x400"]]);
  assert.deepEqual(plain(brief(r)).map((x) => x[3]), ["120x80x60", "100x50x40"]);
  assert.ok(r.notes.some((n) => /millimetres/.test(n)));
  const bad = imp.rowsToShips([["Shipper", "Consignee"], ["Sample Co", "Other Co"]]);
  assert.equal(bad.list.length, 0);
  assert.match(bad.errs[0], /no weight or size columns/);
});

test("sample: charter piece list, a Piece ID column is a label and never a piece count", () => {
  const r = readFixture("piece-list.csv");
  assert.equal(r.info.hdr, 7, "the totals block above is not taken as the header");
  assert.deepEqual(plain(brief(r)), [["PC-001", 1, 517, "105x78x62"], ["PC-002", 1, 654, "106x79x79"], ["PC-003", 1, 729, "107x80x96"]]);
  assert.ok(r.notes.some((n) => /Piece ID/.test(n)));
  for (const h of ["Piece ID", "Pcs no.", "Item code", "Ref"]) assert.equal(imp.headerField(h).k, "ref", h);
  for (const h of ["No. of pcs", "Number of pieces"]) assert.equal(imp.headerField(h).k, "pcs", h);
  assert.equal(imp.parsePcs("PC-002"), null);
});

test("the downloadable cargo template: every column is understood, examples import, an empty template says what to do", () => {
  const wb = sheetjs.read(fs.readFileSync(new URL("../public/adeyiq/adeyiq-cargo-template.xlsx", import.meta.url)), { type: "buffer" });
  assert.equal(wb.SheetNames[0], "Cargo", "the sheet people fill is the first one (the only one imported)");
  const rows = (n) => sheetjs.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: "" });
  const head = rows("Cargo")[1];
  const want = ["awb", "nat", "pcs", "wt", "wpp", "l", "w", "h", "dg", "un", "sub", "shc", "excl", "ohg", "rate", "prio"];
  assert.deepEqual(plain(head.map((h) => imp.headerField(h).k)), want);
  const csvHead = imp.parseCSV(fs.readFileSync(new URL("../public/adeyiq/adeyiq-cargo-template.csv", import.meta.url), "utf8"))[0];
  assert.deepEqual(plain(csvHead), plain(head), "the CSV template has the same columns");
  const how = rows("How to fill").map((r) => r[0] + "|" + r[1]);
  for (const h of ["Weight kg (total) *", "Length cm *", "Width cm *", "Height cm *"]) assert.ok(how.some((x) => x.startsWith(h + "|Required")), h + " is marked required");
  const r = imp.rowsToShips(rows("Example"));
  assert.equal(r.errs.length, 0, r.errs.join("; "));
  assert.deepEqual(plain(brief(r)), [
    ["000-12345675", 4, 480, "120x80x60"], ["000-12345686", 10, 180, "40x30x30"], ["000-12345690", 2, 300, "100x80x90"],
    ["000-12345701", 30, 450, "100x50x40"], ["No AWB 1", 1, 2400, "300x200x150"],
  ]);
  assert.equal(JSON.stringify(r.list.map((s) => [s.rate, s.prio])), JSON.stringify([[2.4, ""], [2.2, ""], [3.5, "standby"], [2.6, "contract"], [1.3, ""]]), "example rates and priorities import");
  assert.deepEqual([r.list[1].dg, r.list[1].un, r.list[4].excl, r.list[4].ohg, plain(r.list[3].shc)], ["3", "UN1263", true, 10, ["PER", "COL"]]);
  const empty = imp.rowsToShips(rows("Cargo"));
  assert.equal(empty.list.length, 0);
  assert.match(empty.errs[0], /no cargo lines under the header/);
});

// Load planning (buildUlds + planLoad), read from the same page. The page reads its settings from input fields,
// so $() returns the default value of each settings input; the aircraft is chosen through acNow().
const inputDefaults = {};
for (const m of html.matchAll(/<input id="(\w+)" type="number" value="([^"]*)"/g)) inputDefaults[m[1]] = m[2];
const planSrc =
  "var SEL,ships,M2={on:false,cur:'USD',rev:true};\n" +
  slice("const DG=[", "\n") + "\n" + slice("const CAO_UN=", "\n") + "\n" +
  slice("const ULD={", "\n};") + "\n};\n" + slice("const AC=[", "\n];") + "\n];\n" +
  "const R=k=>Number($(k).value)||0;\nconst acNow=()=>AC.find(a=>a.id===SEL);\n" +
  slice("function fitsBase", "/* ---------- reading files") +
  slice("function mk(o)", "}}\n") + "}}\n" +
  slice("/* ---------- build ULDs", "/* ---------- 3D ULD") +
  slice("function bounds(prof,z)", "\nlet yaw=") +
  "\nthis.P={run(ac,list){SEL=ac;ships=list.map(mk);const b=buildUlds();return{b,p:planLoad(b)}},R};";
// localStorage stand-in: the user's own max payload per aircraft is kept in this browser only
const store = new Map();
const pctx = { Math, Map, Set, Array, Number, String, JSON, Object, performance, uid: (() => { let n = 0; return () => "p" + ++n; })(),
  $: (id) => ({ value: inputDefaults[id] ?? "" }), fmt: (n, d = 0) => Number(n || 0).toFixed(d), BULKN: null,
  localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) } };
vm.createContext(pctx);
vm.runInContext(planSrc + "\nthis.P.setPayOwn=setPayOwn;this.P.payMax=payMax;this.P.AC=AC;this.P.recommend=list=>recommend(list.map(mk));this.P.uSig=uSig;this.P.setHand=setHand;this.P.M2=M2;this.P.PRANK=PRANK;this.P.chgOf=chgOf;", pctx);
const { run: planRun, R: setting, setPayOwn, payMax, AC, recommend, uSig, setHand, M2, PRANK, chgOf } = pctx.P;
const withPayload = (id, kg, fn) => { setPayOwn(id, kg); try { return fn(); } finally { setPayOwn(id, 0); } };
const onBoardKg = (b) => b.ulds.reduce((s, u) => s + (u.pos ? u.kg : 0), 0);

// heavy charter of low pieces (all under 150 cm): built as lower-deck-contour PMC pallets (163 cm), which the
// 777F main deck must take two abreast like main-deck pallets (27 positions), not one per row (14)
function lowCharter(seed, n = 300, extra = () => ({})) {
  const R = rng(seed), ri = (a, b) => Math.round(a + R() * (b - a));
  return Array.from({ length: n }, (_, i) => ({ id: `c${seed}-${i}`, awb: "", nat: "Goods " + i, pcs: 1, wt: ri(517, 817), l: ri(105, 204), w: ri(78, 122), h: ri(62, 150), ...extra(i) }));
}
function mainRows(b) {
  const rows = {};
  for (const u of b.ulds.filter((u) => u.blk && u.blk.c === "main")) (rows[u.pos[0]] = rows[u.pos[0]] || []).push(u);
  return rows;
}

test("every aircraft has a default max payload (placeholder figures)", () => {
  for (const ac of AC) assert.ok(ac.pay > 0 && payMax(ac) === ac.pay, `${ac.id}: ${ac.pay} kg`);
  assert.equal(AC.find((a) => a.id === "B777F").pay, 102000);
});

test("777F heavy charter (200 t): loads up to the 102 t default max payload, heaviest first, deck checks hold", () => {
  const list = lowCharter(7);
  const { b, p } = planRun("B777F", list);
  const kg = onBoardKg(b), off = b.offload.filter((o) => o.uld);
  assert.equal(p.pay, 102000);
  assert.ok(kg <= 102000 && kg > 95000, `on board ${Math.round(kg)} kg, at or under 102,000 kg and close to it`);
  assert.equal(Math.round(p.onBoard), Math.round(kg), "plan reports the weight on board");
  assert.ok(off.some((o) => /max payload 102000 kg of the Boeing 777 Freighter reached/.test(o.why)), "offloaded ULDs say the max payload was reached");
  assert.ok(off.filter((o) => /max payload/.test(o.why)).every((o) => o.uld.kg + kg > 102000), "every ULD offloaded for payload would have gone over it");
  for (const c of p.C) assert.ok(c.kg <= c.maxKg, `${c.name} within its ${c.maxKg} kg limit`);
  assert.ok(p.index >= setting("rIdxF") && p.index <= setting("rIdxA"), `balance index ${p.index.toFixed(1)} inside the limits`);
  assert.equal(p.issues.filter((i) => i.k === "bad").length, 0, "no limit exceeded");
  for (const [r, us] of Object.entries(mainRows(b))) assert.ok(us.length <= (r === "N" ? 1 : 2), `row ${r}: at most two pallets`);
});

test("a user max payload for the aircraft is respected (lower and higher than the default)", () => {
  const list = lowCharter(7);
  withPayload("B777F", 60000, () => {
    const { b, p } = planRun("B777F", list);
    assert.equal(p.pay, 60000);
    assert.ok(onBoardKg(b) <= 60000 && onBoardKg(b) > 55000, `on board ${Math.round(onBoardKg(b))} kg with a 60,000 kg user figure`);
  });
  assert.equal(planRun("B777F", lowCharter(7, 20)).p.pay, 102000, "back to the default after the user figure is removed");
  assert.equal(withPayload("B747-8F", 50000, () => planRun("B777F", lowCharter(7, 20)).p.pay), 102000, "a figure for another aircraft does not apply");
});

test("777F heavy charter of low pieces, positions the limit: 27 main-deck pallets two abreast, 10 lower-deck", () => {
  const list = lowCharter(7);
  assert.ok(Math.abs(list.reduce((s, x) => s + x.wt, 0) - 200000) < 5000, "about 200 t booked");
  // a high user payload, so the slot model (not the payload) decides how many pallets go on the main deck
  const { b, p } = withPayload("B777F", 250000, () => planRun("B777F", list));
  const placed = b.ulds.filter((u) => u.pos), main = placed.filter((u) => u.blk.c === "main"), lower = placed.filter((u) => u.blk.c !== "main");
  assert.ok(b.capLow && main.every((u) => ULD[u.type].main), "positions are the limit: the main deck gets main-deck pallets (taller, fuller), not lower-deck ones");
  assert.ok(lower.every((u) => u.type === "PMCL"), "lower deck: lower-deck pallets");
  assert.equal(main.length, 27, `main deck takes 27 pallets (got ${main.length})`);
  assert.equal(lower.length, 10, `lower deck takes 10 pallets (got ${lower.length})`);
  const rows = mainRows(b);
  assert.equal(Object.keys(rows).length, 14, "14 main-deck rows");
  for (const [r, us] of Object.entries(rows)) {
    if (r === "N") assert.deepEqual(us.map((u) => u.pos), ["NP"], "the last 777F row is one centreline position");
    else assert.deepEqual(us.map((u) => u.pos).sort(), [r + "L", r + "R"], `row ${r} holds two pallets side by side`);
  }
  for (const c of p.C) assert.ok(c.kg <= c.maxKg, `${c.name} within its ${c.maxKg} kg limit (${Math.round(c.kg)} kg)`);
  assert.ok(p.index >= setting("rIdxF") && p.index <= setting("rIdxA"), `balance index ${p.index.toFixed(1)} inside the limits`);
  assert.equal(p.issues.filter((i) => i.k === "bad").length, 0, "no limit exceeded");
  assert.ok(b.ulds.filter((u) => !u.pos).every((u) => b.offload.some((o) => o.uld === u)), "every ULD without a position is reported as offloaded");
});

test("lower-deck pallets sharing a main-deck row keep DG segregation (class 3 never beside 5.1)", () => {
  const list = lowCharter(11, 200, (i) => (i % 4 === 0 ? { dg: "3", un: "UN1263" } : i % 4 === 2 ? { dg: "5.1", un: "UN1942" } : {}));
  const { b } = withPayload("B777F", 250000, () => planRun("B777F", list));
  const has =(u, cls) => u.items.some((i) => i.s.dg === cls), rows = mainRows(b);
  assert.ok(Object.values(rows).filter((us) => us.length === 2).length >= 10, "pallets are paired two abreast");
  for (const [r, us] of Object.entries(rows)) {
    assert.ok(us.length <= (r === "N" ? 1 : 2), `row ${r}: at most two pallets`);
    assert.ok(!(us.some((u) => has(u, "3")) && us.some((u) => has(u, "5.1"))), `row ${r}: flammable liquids and oxidizers are not side by side`);
  }
});

test("freighters are built on pallets only: no AKE containers on a 777F, AKE still used on a passenger aircraft", () => {
  const small = Array.from({ length: 40 }, (_, i) => ({ awb: "", nat: "Box " + i, pcs: 4, wt: 120, l: 60, w: 40, h: 40 }));
  assert.ok(planRun("B777F", small).b.ulds.every((u) => u.type !== "AKE"), "777F: no AKE");
  assert.ok(planRun("B787-9", small).b.ulds.some((u) => u.type === "AKE"), "787-9: AKE containers for small boxes");
});

test("aircraft recommendation: fewest flights, then the smallest aircraft that carries every piece", () => {
  const r = recommend(lowCharter(7));
  assert.equal(r.best.ac.id, "B777F", `200 t charter: ${r.best.ac.id}`);
  assert.equal(r.best.flights, 2, "200 t needs two 777F flights at 102 t");
  const tall = [{ awb: "", nat: "Machine", pcs: 1, wt: 3000, l: 200, w: 150, h: 220 }];
  assert.equal(recommend(tall).best.ac.g, "freighter", "a 220 cm piece needs a freighter main deck");
  const boxes = [{ awb: "", nat: "Boxes", pcs: 20, wt: 2000, l: 60, w: 40, h: 40 }];
  assert.notEqual(recommend(boxes).best.ac.g, "freighter", "2 t of small boxes fits a passenger aircraft");
  const cao = [{ awb: "", nat: "Batteries", pcs: 2, wt: 200, l: 60, w: 40, h: 40, dg: "9", un: "UN3480" }];
  assert.equal(recommend(cao).best.ac.g, "freighter", "cargo aircraft only goes on a freighter");
  assert.equal(withPayload("B777F", 50000, () => recommend(lowCharter(7)).best.ac.id), "B747-8F", "uses the user payload figure (777F at 50 t needs 4 flights, 747-8F 2)");
});

// changes by hand on the load (offload, load first, maximize to the contour), replayed after every rebuild
const withHand = (id, h, fn) => { setHand(id, { off: [], on: [], max: [], ...h }); try { return fn(); } finally { setHand(id, { off: [], on: [], max: [] }); } };
const pieces = (b) => b.ulds.reduce((s, u) => s + u.items.reduce((a, i) => a + i.p, 0), 0) + b.offload.filter((o) => !o.uld).reduce((s, o) => s + o.s.pcs, 0);

test("by hand: an offloaded ULD can be loaded (a lighter one makes room) and a loaded one offloaded, within payload and balance", () => {
  const list = lowCharter(7), base = planRun("B777F", list);
  const out = base.b.ulds.find((u) => !u.pos), inn = base.b.ulds.filter((u) => u.pos).sort((a, b) => a.kg - b.kg)[0];
  const on = withHand("B777F", { on: [uSig(out)] }, () => planRun("B777F", list));
  const got = on.b.ulds.find((u) => uSig(u) === uSig(out));
  assert.ok(got && got.pos, `${out.id} loaded by hand at ${got && got.pos}`);
  assert.ok(onBoardKg(on.b) <= 102000, "still within the max payload");
  assert.ok(on.p.index >= setting("rIdxF") && on.p.index <= setting("rIdxA"), "still in balance");
  const off = withHand("B777F", { off: [uSig(inn)] }, () => planRun("B777F", list));
  const gone = off.b.ulds.find((u) => uSig(u) === uSig(inn));
  assert.ok(gone && !gone.pos && off.b.offload.some((o) => o.uld === gone && o.why === "offloaded by hand"), `${inn.id} offloaded by hand`);
});

test("by hand: maximize fills a ULD from the not-loaded ULDs inside its contour, keeps every piece and DG rules", () => {
  const list = lowCharter(7), base = planRun("B777F", list);
  // the emptiest placed ULDs with weight to spare: the first one with 3D room for a left-behind piece is maximized
  const from = base.b.ulds.filter((u) => !u.pos).map(uSig);
  let t, mx, nt;
  for (const c of base.b.ulds.filter((u) => u.pos && u.max - u.kg >= 900).sort((a, b) => a.m3 / a.cap - b.m3 / b.cap).slice(0, 5)) {
    t = c; mx = withHand("B777F", { max: [{ t: uSig(c), from }] }, () => planRun("B777F", list)); nt = mx.b.ulds.find((u) => u.id === c.id);
    if (nt && nt.maxed > 0) break;
  }
  assert.ok(nt.kg > t.kg && nt.maxed > 0, `${t.id}: ${Math.round(t.kg)} -> ${Math.round(nt.kg)} kg`);
  assert.ok(nt.kg <= nt.max + 1e-6 && nt.m3 <= nt.cap + 1e-6, "within ULD weight and usable volume");
  assert.equal(packItems(nt.type, nt.items, false).notShown, 0, "every piece fits the 3D contour");
  assert.equal(pieces(mx.b), pieces(base.b), "no piece lost or doubled");
  assert.ok(onBoardKg(mx.b) <= 102000, "still within the max payload");
  const dg = lowCharter(11, 120, (i) => (i % 2 ? { dg: "3", un: "UN1263" } : { dg: "5.1", un: "UN1942" })), bd = planRun("B777F", dg);
  const td = bd.b.ulds.find((u) => u.pos), md = withHand("B777F", { max: [{ t: uSig(td), from: bd.b.ulds.filter((u) => !u.pos).map(uSig) }] }, () => planRun("B777F", dg));
  const ntd = md.b.ulds.find((u) => u.id === td.id), cls = new Set(ntd.items.map((i) => i.s.dg));
  assert.ok(!(cls.has("3") && cls.has("5.1")), "maximize never mixes class 3 with 5.1");
});

// ---------- Module 2 step 1: rate per chargeable kg and priority on each shipment ----------
test("Module 2: rate and priority are read, cleaned and kept", () => {
  const s = mk({ awb: "x", pcs: 1, l: 10, w: 10, h: 10, wt: 5, rate: "2,45", prio: "MAL" });
  assert.equal(s.rate, 2.45);
  assert.equal(s.prio, "mail");
  for (const [p, want] of [["Contract", "contract"], ["allotment", "contract"], ["SBY", "standby"], ["Stand-by", "standby"], ["normal", ""], ["<script>", ""]])
    assert.equal(mk({ prio: p }).prio, want, p);
  assert.equal(mk({ rate: -3 }).rate, 0, "no negative rates");
  assert.equal(mk({ rate: "abc" }).rate, 0);
  assert.equal(mk({ rate: 1e9 }).rate, 100000, "capped");
  assert.equal(mk({}).rate, 0, "no rate = 0");
  const again = mk(JSON.parse(JSON.stringify(s)));
  assert.equal(again.rate, 2.45, "kept when saved and loaded again");
  assert.equal(again.prio, "mail");
});

test("Module 2: Rate and Priority columns are found in a manifest, without hurting weight", () => {
  const k = (h) => imp.headerField(h).k;
  for (const h of ["Rate", "Rate per kg", "Rate USD/kg", "Tariff", "Price per kg", "USD/kg"]) assert.equal(k(h), "rate", h);
  for (const h of ["Priority", "Prio"]) assert.equal(k(h), "prio", h);
  assert.equal(k("Weight kg (total) *"), "wt");
  assert.equal(k("Weight per piece kg"), "wpp");
  const r = imp.rowsToShips([["AWB", "Goods", "Pieces", "Weight kg", "L", "W", "H", "Rate per kg", "Priority"],
    ["000-10079193", "Flowers", "4", "200", "100", "40", "30", "2.60", "Contract"], ["000-10158386", "Mail bags", "2", "40", "60", "40", "40", "3,10", "Mail"]]);
  assert.equal(r.list.length, 2);
  assert.equal(JSON.stringify(r.list.map((s) => [s.rate, s.prio])), JSON.stringify([[2.6, "contract"], [3.1, "mail"]]));
  assert.ok(r.info.cols.some((c) => c.k === "rate") && r.info.cols.some((c) => c.k === "prio"), "shown in the import summary");
});

// ---------- Module 2 step 2: revenue = chargeable kg x rate; must match the M2 sheet of the sample workbook ----------
const rv = (() => {
  const c = vm.createContext({ Math });
  vm.runInContext(slice("const chgOf=", "\n") + "\n" + slice("const uldRev=", "\n") + "\nthis.R={chgOf,revOf,uldRev,uldChg};", c);
  return c.R;
})();
test("Module 2: chargeable weight and revenue follow the M2 sheet (sample workbook, divisor 6000)", () => {
  // goods, pcs, kg, L, W, H, rate: the 18 shipments of adeyiq-sample-3-modules.xlsx
  const S = [[12, 1800, 120, 80, 90, 1.6], [40, 700, 100, 40, 30, 2.6], [20, 900, 80, 60, 50, 2.8], [30, 600, 60, 40, 30, 2.7], [10, 250, 60, 40, 40, 3.4],
    [25, 750, 60, 50, 40, 1.6], [6, 180, 40, 40, 40, 3.0], [4, 200, 60, 40, 40, 3.6], [2, 40, 50, 40, 40, 3.8], [1, 950, 200, 120, 110, 2.2], [8, 160, 50, 40, 40, 3.1],
    [15, 90, 60, 40, 20, 3.5], [5, 60, 40, 30, 30, 1.6], [6, 210, 40, 40, 40, 3.0], [30, 1800, 70, 45, 20, 1.6], [20, 500, 60, 40, 30, 2.3], [4, 800, 400, 30, 30, 1.6], [3, 600, 120, 100, 150, 1.6]]
    .map(([pcs, wt, l, w, h, rate]) => ({ pcs, wt, l, w, h, rate }));
  const chg = S.reduce((t, s) => t + rv.chgOf(s, 6000), 0), rev = S.reduce((t, s) => t + rv.revOf(s, 6000), 0);
  assert.equal(Math.round(chg), 11020, "total chargeable kg (M2 sheet G23)");
  assert.equal(Math.round(rev), 23044, "total revenue USD (M2 sheet I23)");
  assert.equal(rv.chgOf(S[1], 6000), 800, "flowers: volume weight 800 kg beats 700 kg gross");
  assert.equal(rv.revOf({ ...S[0], rate: 0 }, 6000), 0, "no rate = no revenue");
});
test("Module 2: a shipment split over ULDs shares its revenue by pieces", () => {
  const s = { pcs: 10, wt: 1000, l: 100, w: 100, h: 100, rate: 2 }; // chargeable 1,666.7 kg (volume)
  const a = { items: [{ s, p: 4 }] }, b = { items: [{ s, p: 6 }] };
  assert.equal(Math.round(rv.uldRev(a, 6000) + rv.uldRev(b, 6000)), Math.round(rv.revOf(s, 6000)));
  assert.equal(Math.round(rv.uldChg(a, 6000)), Math.round((1666.666 * 4) / 10));
});

// ---------- Module 2 step 3: revenue-first offloading (Contract and Mail kept, then highest revenue; Standby first off) ----------
function m2Charter() {
  // 777F charter over the 102 t payload; every 10th piece is Contract, every 7th Standby, rates 0.8 to 4.0 per kg
  return lowCharter(11, 300, (i) => ({ rate: Math.round((0.8 + ((i * 37) % 33) / 10) * 100) / 100, prio: i % 10 === 0 ? "contract" : i % 7 === 0 ? "standby" : "" }));
}
const rank = (u) => Math.min(...u.items.map((i) => (i.s.prio === "contract" || i.s.prio === "mail" ? 0 : i.s.prio === "standby" ? 2 : 1)));
function withM2(on, rev, fn) { M2.on = on; M2.rev = rev; try { return fn(); } finally { M2.on = false; M2.rev = true; } }
test("Module 2: revenue first keeps Contract on board, flies more revenue than heaviest first, within payload and balance", () => {
  const { b, p } = withM2(true, true, () => planRun("B777F", m2Charter()));
  const c = b.m2cmp, kg = onBoardKg(b), off = b.offload.filter((o) => o.uld);
  assert.ok(c && c.used === "rev" && c.w.offN > 0, "both plans made and compared");
  assert.equal(c.bind, "kg", "the charter runs out of payload, so ULDs are ranked by revenue per kg");
  assert.ok(off.length > 0, "cargo is left behind (payload reached)");
  assert.equal(c.r.prot, 0, "no ULD with Contract or Mail left behind");
  assert.ok(c.r.rev > c.w.rev, `revenue first flies more: ${Math.round(c.r.rev)} vs ${Math.round(c.w.rev)}`);
  assert.equal(JSON.stringify(off.map((o) => o.uld.id).sort()), JSON.stringify([...c.r.ids].sort()), "the reported plan is the one in use");
  assert.ok(kg <= 102000, `on board ${Math.round(kg)} kg within the max payload`);
  for (const x of p.C) assert.ok(x.kg <= x.maxKg, `${x.name} within its limit`);
  assert.ok(p.index >= setting("rIdxF") && p.index <= setting("rIdxA"), `balance index ${p.index.toFixed(1)} inside the limits`);
  assert.equal(p.issues.filter((i) => i.k === "bad").length, 0, "no limit exceeded");
  const flyRank = Math.max(...b.ulds.filter((u) => u.pos).map(rank)), offRank = Math.min(...off.map((o) => rank(o.uld)));
  assert.ok(off.some((o) => rank(o.uld) === 2) || flyRank < 2, "Standby is left behind before other cargo");
  assert.ok(offRank >= 1, "only Normal or Standby ULDs are left behind");
});
test("Module 2: with revenue first switched off the plan is the normal heaviest-first one", () => {
  const plain = planRun("B777F", m2Charter()).b.offload.filter((o) => o.uld).map((o) => o.uld.kg).sort((a, b) => a - b);
  const { b } = withM2(true, false, () => planRun("B777F", m2Charter()));
  assert.equal(b.m2cmp.used, "kg");
  assert.equal(JSON.stringify(b.offload.filter((o) => o.uld).map((o) => o.uld.kg).sort((a, b) => a - b)), JSON.stringify(plain), "same ULDs left behind as without Module 2");
  assert.ok(b.m2cmp.r.rev > b.m2cmp.w.rev, "the comparison still shows what revenue first would fly");
});
test("Module 2: nothing changes when everything flies", () => {
  const small = m2Charter().slice(0, 40);
  const { b } = withM2(true, true, () => planRun("B777F", small));
  assert.equal(b.m2cmp, null, "no comparison when nothing is left behind");
  assert.equal(b.offload.filter((o) => o.uld).length, 0);
});

// ---------- Module 2 P1: minimum charge and surcharges, floor rate, rate sheet ----------
test("Module 2: freight has a minimum charge; fuel and security per chargeable kg and a DG fee are surcharges", () => {
  const c = vm.createContext({ Math, M2: { chg: { min: 50, fuel: 0.5, sec: 0.1, dg: 20 } } });
  vm.runInContext(slice("const chgOf=", "\n") + "\n" + slice("const uldRev=", "\n") + "\nthis.R={frOf,surOf,revOf,partRev};", c);
  const small = { pcs: 1, wt: 10, l: 40, w: 30, h: 30, rate: 2 }, big = { pcs: 2, wt: 300, l: 100, w: 80, h: 60, rate: 2, dg: "3" };
  assert.equal(c.R.frOf(small, 6000), 50, "10 kg × 2 = 20 is below the 50 minimum charge");
  assert.equal(Math.round(c.R.surOf(small, 6000) * 100) / 100, 6, "10 chargeable kg × (0.5 + 0.1)");
  assert.equal(c.R.frOf(big, 6000), 600, "300 chargeable kg (gross beats 160 kg volume) × 2");
  assert.equal(Math.round(c.R.surOf(big, 6000) * 100) / 100, 200, "300 kg × 0.6 per kg plus the 20 DG fee");
  assert.equal(c.R.revOf({ ...big, rate: 0 }, 6000), 0, "no rate: no freight and no surcharges");
  const part = { ...big, pcs: 1, wt: 150, _of: big };
  assert.equal(c.R.partRev(part, 6000), c.R.revOf(big, 6000) / 2, "loose pieces of a split shipment share the minimum charge and fees by pieces");
});
test("Module 2: a shipment below the floor rate is offloaded as early as Standby; Contract and Mail stay protected", () => {
  M2.floor = 2;
  try {
    assert.equal(PRANK({ rate: 1.5, prio: "" }), 2, "below the floor");
    assert.equal(PRANK({ rate: 2.5, prio: "" }), 1, "above the floor");
    assert.equal(PRANK({ rate: 1.5, prio: "contract" }), 0, "Contract stays protected below the floor");
    assert.equal(PRANK({ rate: 0, prio: "" }), 1, "no rate is not flagged");
  } finally { M2.floor = 0; }
  assert.equal(PRANK({ rate: 1.5, prio: "" }), 1, "no floor set: Normal");
});
test("Module 2: a rate sheet matches the most specific line (AWB, then SHC, then goods, then the default)", () => {
  const rows = [["Rates for this flight"], ["AWB", "Goods", "SHC", "Rate per kg", "Priority"], ["", "", "", "1.50", ""], ["", "flowers", "", "2,60", "Contract"],
    ["", "", "PIL", "4.00", ""], ["000-12345675", "", "", "3.10", "Mail"], ["", "bad line", "", "n/a", ""]];
  const { lines, bad } = imp.rsParse(rows);
  assert.equal(lines.length, 4); assert.equal(bad, 1, "a line without a valid rate is skipped and counted");
  const m = (s) => imp.rsMatch(lines, { awb: "", shc: [], nat: "", ...s });
  assert.equal(m({ nat: "Fresh Flowers" }).rate, 2.6, "goods words, comma decimal");
  assert.equal(m({ nat: "Fresh flowers", shc: ["PIL", "COL"] }).rate, 4, "SHC beats goods");
  assert.equal(m({ awb: "000-12345675", nat: "Fresh flowers", shc: ["PIL"] }).rate, 3.1, "AWB beats everything");
  assert.equal(m({ nat: "Machinery" }).rate, 1.5, "the default line");
  assert.equal(imp.rsMatch(imp.rsParse([["Rate"], ["", ""]]).lines, { nat: "x", shc: [] }), null);
  assert.match(imp.rsParse([["AWB", "Goods"], ["1", "x"]]).err, /No rate column/);
});

// ---------- hub plan: ready times, connection rules (MCT), assignment to outbound flights ----------
const hub = (() => {
  const c = vm.createContext({ Math, Date, Number, String, Array, Object, JSON, isNaN, localStorage: { getItem: () => null, setItem() {} } });
  vm.runInContext(slice("/* ---------- hub: connections", "/* ---------- build ULDs") + "\nthis.H={hubMct,hubAssign,hubClean,MCTD};", c);
  return c.H;
})();
test("hub: ready times are read from files day first (ISO safest; Excel's m/d/yy month first)", () => {
  const w = (v) => imp.rowsToShips([["AWB", "Pieces", "Weight", "Dims", "Origin", "Destination", "ETA", "Status", "Through ULD"], ["000-12345675", "2", "100", "60x40x40", v, "nbo", "x", "", ""]]);
  const at = (v) => imp.rowsToShips([["AWB", "Pieces", "Weight", "Dims", "Destination", "ETA"], ["000-12345675", "2", "100", "60x40x40", "NBO", v]]).list[0].rdy;
  assert.equal(at("2026-12-02 14:30"), "2026-12-02T14:30");
  assert.equal(at("02/12/2026 14:30"), "2026-12-02T14:30", "day first");
  assert.equal(at("13/12/2026 06:05"), "2026-12-13T06:05");
  assert.equal(at("12/2/26 14:30"), "2026-12-02T14:30", "Excel text m/d/yy");
  assert.equal(at("not a date"), "");
  const r = imp.rowsToShips([["AWB", "Pcs", "Weight", "Dims", "Origin", "Destination", "Inbound flight", "Ready at hub", "Status", "Through ULD"], ["000-12345675", "2", "100", "60x40x40", "los", "nbo", "adq402", "2026-12-02 09:15", "Booked", "yes"]]);
  const s = r.list[0];
  assert.equal(JSON.stringify([s.org, s.dst, s.inb, s.rdy, s.st, s.thr]), JSON.stringify(["LOS", "NBO", "ADQ402", "2026-12-02T09:15", "booked", true]));
  assert.ok(w("2026-12-02 10:00").list.length === 1);
});
test("hub: the strictest connection rule that fits the shipment counts", () => {
  const m = hub.MCTD, s = (o) => ({ shc: [], dg: "", prio: "", thr: false, ...o });
  assert.equal(hub.hubMct(s({}), m), m.gen);
  assert.equal(hub.hubMct(s({ thr: true }), m), m.thr, "through ULD is quicker");
  assert.equal(hub.hubMct(s({ thr: true, dg: "3" }), m), m.dg, "DG is stricter even in a through ULD");
  assert.equal(hub.hubMct(s({ shc: ["PER", "COL"] }), m), Math.max(m.gen, m.per));
  assert.equal(hub.hubMct(s({ thr: true, prio: "mail" }), m), Math.max(m.thr, m.mail));
});
test("hub: each shipment takes the earliest outbound flight to its destination it can still connect to", () => {
  const H = hub.hubClean({ on: true, mct: { gen: 240, thr: 120 }, flights: [
    { id: "a", no: "ADQ601", dst: "NBO", dep: "2026-12-02T14:00" }, { id: "b", no: "ADQ603", dst: "NBO JNB", dep: "2026-12-02T22:00" }, { id: "c", no: "ADQ701", dst: "ACC", dep: "2026-12-02T12:00" }] });
  const s = (id, o) => ({ id, shc: [], dg: "", prio: "", thr: false, ...o });
  const A = hub.hubAssign([
    s("1", { dst: "NBO", rdy: "2026-12-02T08:00" }), s("2", { dst: "NBO", rdy: "2026-12-02T11:00" }), s("3", { dst: "NBO", rdy: "2026-12-02T11:00", thr: true }),
    s("4", { dst: "JNB", rdy: "2026-12-02T19:30" }), s("5", { dst: "ACC", rdy: "2026-12-02T10:00" }), s("6", { dst: "DXB", rdy: "2026-12-02T08:00" }), s("7", { dst: "NBO" }), s("8", {})], H);
  assert.equal(A["1"].f, "a"); assert.equal(A["1"].k, "ok"); assert.equal(A["1"].wait, 360); assert.equal(A["1"].slack, 120);
  assert.equal(A["2"].f, "b", "3 h before ADQ601 is under the 4 h MCT: next flight"); assert.equal(JSON.stringify(A["2"].missed), JSON.stringify(["a"]));
  assert.equal(A["3"].f, "a", "a through ULD makes the 3 h connection"); assert.equal(A["3"].k, "ok");
  assert.equal(A["4"].f, null, "2.5 h before the last JNB flight"); assert.equal(A["4"].k, "miss"); assert.equal(A["4"].gap, 150);
  assert.equal(A["5"].k, "miss", "ACC leaves 2 h after it is ready");
  assert.equal(A["6"].k, "noflt"); assert.equal(A["7"].f, "a"); assert.equal(A["7"].k, "notime"); assert.equal(A["8"].k, "nodst");
  const t = hub.hubAssign([s("9", { dst: "NBO", rdy: "2026-12-02T09:30" })], H);
  assert.equal(t["9"].k, "tight", "30 min to spare");
});
test("hub: cargo that ends at the hub is import (delivered there), not a missed connection", () => {
  const H = hub.hubClean({ on: true, code: "HUB", flights: [{ id: "a", no: "ADQ801", dst: "XAA", dep: "2026-12-22T12:00" }] });
  const s = (id, o) => ({ id, shc: [], dg: "", prio: "", thr: false, ...o });
  const A = hub.hubAssign([s("1", { dst: "HUB", rdy: "2026-12-22T07:00" }), s("2", { dst: "XAA", rdy: "2026-12-22T07:00" }), s("3", { dst: "XBB", rdy: "2026-12-22T07:00" })], H);
  assert.equal(A["1"].k, "local"); assert.equal(A["1"].f, null, "import is not built for an outbound flight");
  assert.equal(A["2"].f, "a"); assert.equal(A["3"].k, "noflt", "a real missing flight is still flagged");
});

// ---------- Module 2 proration: through cargo earns its revenue over the legs, by distance ----------
const pro = (() => {
  const c = vm.createContext({ Math });
  vm.runInContext(slice("/* Module 2 proration", "/* end proration */") + "\nthis.P={gcKm,routeKm,legShare,pairKey};", c);
  return c.P;
})();
test("proration: great-circle distances from approximate airport positions, your own distance first", () => {
  const near = (v, want, tol) => assert.ok(Math.abs(v - want) <= tol, `${v} km, about ${want}`);
  near(pro.gcKm("ADD", "NBO"), 1160, 40); near(pro.gcKm("NBO", "ADD"), 1160, 40);
  near(pro.gcKm("LHR", "JFK"), 5540, 60); near(pro.gcKm("DXB", "LHR"), 5470, 60);
  assert.equal(pro.gcKm("ADD", "XXX"), null, "unknown airport");
  assert.equal(pro.routeKm("LOS", "ADD", { "ADD-LOS": 4000 }).km, 4000, "own figure (either direction)");
  assert.equal(pro.routeKm("LOS", "ADD", {}).own, false);
});
test("proration: the flight's leg gets its share of the distance; cargo that does not pass the hub keeps 100%", () => {
  const own = { "ADD-LOS": 4000, "ADD-NBO": 1000 }, s = { org: "LOS", dst: "NBO" };
  assert.equal(pro.legShare(s, "ADD", "out", own).share, 0.2, "onward leg 1,000 of 5,000 km");
  assert.equal(pro.legShare(s, "ADD", "in", own).share, 0.8, "first leg 4,000 of 5,000 km");
  assert.equal(pro.legShare({ org: "ADD", dst: "NBO" }, "ADD", "out", own).share, 1, "starts at the hub");
  assert.equal(pro.legShare({ org: "LOS", dst: "ADD" }, "ADD", "in", own).share, 1, "ends at the hub");
  assert.equal(pro.legShare({ org: "", dst: "NBO" }, "ADD", "out", own).share, 1, "no origin");
  const u = pro.legShare({ org: "ZZZ", dst: "NBO" }, "ADD", "out", {});
  assert.ok(u.share === 1 && u.unknown, "unknown distance: 100% and flagged");
});

// ---------- centre load: engines on the main-deck centreline take both sides of every row they cover ----------
test("centre load: a 500×300 cm engine on the 777F takes 2 full rows (4 PMC positions); nothing shares them", () => {
  const eng = { id: "e1", awb: "000-50000011", nat: "Engine in stand", pcs: 1, wt: 6000, l: 500, w: 300, h: 250, eng: true };
  const { b } = planRun("B777F", [eng, ...lowCharter(21, 80)]);
  const e = b.ulds.find((u) => u.items.some((i) => i.s.awb === "000-50000011"));
  assert.ok(e && e.cl && e.rows === 2 && e.type === "PGA" && e.items.length === 1, "own 20 ft pallet, centre load over 2 rows");
  assert.ok(e.pos && e.pos.endsWith("P"), `on the centreline (${e.pos})`);
  const r0 = e.pos.charCodeAt(0), mine = [r0, r0 + 1];
  const others = b.ulds.filter((u) => u !== e && u.blk && u.blk.c === "main" && u.pos && mine.includes(u.pos.charCodeAt(0)));
  assert.equal(others.length, 0, "no other pallet in the engine's rows");
  assert.ok(e.flags.has("Centre load"));
});
test("centre load: a 700 cm engine overhangs into a third row; a narrow one marked by hand also takes the full row", () => {
  const long = { id: "e2", awb: "000-50000022", nat: "Long engine", pcs: 1, wt: 7000, l: 700, w: 280, h: 260, eng: true };
  const { b } = planRun("B777F", [long]);
  const e = b.ulds[0];
  assert.ok(e.cl && e.rows === 3 && e.pos && e.pos.endsWith("P"), `3 rows on the centreline (${e.pos})`);
  const hand = { id: "e3", awb: "000-50000033", nat: "Generator", pcs: 1, wt: 3000, l: 300, w: 220, h: 200, cl: true };
  const h = planRun("B777F", [hand]).b.ulds[0];
  assert.ok(h.cl && h.rows === 1 && h.pos && h.pos.endsWith("P"), `1 row, both sides (${h.pos})`);
  const pax = planRun("B787-9", [long]).b;
  assert.ok(pax.offload.some((o) => o.s.awb === "000-50000022"), "no main deck on a passenger aircraft: offloaded with a reason");
});

// ---------- centre load for any wide or long machinery, and an honest recommendation ----------
test("centre load: a 433×255×155 cm engine stand (not marked as an engine) loads on the 777F, 4 positions each", () => {
  const st = (i) => ({ id: "m" + i, awb: "000-6376629" + i, nat: "ENGINE STAND", pcs: 1, wt: 4500, l: 433, w: 255, h: 155 });
  const { b } = planRun("B777F", [st(0), st(1), st(2)]);
  assert.equal(b.offload.length, 0, "nothing is left out of gauge");
  assert.equal(b.ulds.length, 3); assert.ok(b.ulds.every((u) => u.cl && u.rows === 2 && u.pos && u.pos.endsWith("P")), b.ulds.map((u) => u.pos).join(" "));
  const rows = b.ulds.flatMap((u) => [u.pos.charCodeAt(0), u.pos.charCodeAt(0) + 1]);
  assert.equal(new Set(rows).size, 6, "three stands take six different rows");
});
test("recommendation: only aircraft that can carry every piece; out-of-gauge cargo is never 'carried' by a passenger aircraft", () => {
  const st = { id: "r1", awb: "000-63766290", nat: "ENGINE STAND", pcs: 3, wt: 13500, l: 433, w: 255, h: 155 };
  const r = recommend([st]);
  assert.ok(r.best && r.best.ac.g === "freighter" && !r.best.ac.main.single, `a freighter with pallets two abreast (${r.best && r.best.ac.id})`);
  assert.ok(r.all.filter((x) => x.ac.g !== "freighter").every((x) => !x.all), "no passenger aircraft is offered");
  const huge = { id: "r2", awb: "000-63766291", nat: "Huge", pcs: 1, wt: 5000, l: 1200, w: 400, h: 350 };
  assert.equal(recommend([huge]).best, null, "nothing carries an out-of-gauge piece");
});

// ---------- deck choice on freighters with a main and a lower deck ----------
test("deck choice: Main deck and Lower deck build and load only on that deck; Auto stays free", () => {
  const box = (id, deck, n = 20) => ({ id, awb: "000-7000" + id, nat: "Boxes " + id, pcs: n, wt: n * 40, l: 80, w: 60, h: 50, deck });
  const { b } = planRun("B777F", [box("1001", "main"), box("1002", "lower"), box("1003", "")]);
  const uOf = (id) => b.ulds.filter((u) => u.items.some((i) => i.s.id === id));
  assert.ok(uOf("1001").every((u) => ULD[u.type].main && u.blk && u.blk.c === "main"), "main deck: main-deck pallets on the main deck");
  assert.ok(uOf("1002").every((u) => u.type === "PMCL" && u.blk && u.blk.c !== "main"), "lower deck: lower-deck pallets in the holds");
  assert.ok(uOf("1001").every((u) => u.items.every((i) => i.s.deck !== "lower")) && uOf("1002").every((u) => u.items.every((i) => i.s.deck !== "main")), "no ULD mixes main-only and lower-only cargo");
  const tall = { id: "t1", awb: "000-70009999", nat: "Tall crate", pcs: 1, wt: 900, l: 120, w: 100, h: 200, deck: "lower" };
  const t = planRun("B777F", [tall]).b;
  assert.ok(t.offload.some((o) => /lower deck chosen/.test(o.why)), "too tall for the lower deck: offloaded with the reason");
  const pax = planRun("B787-9", [box("1004", "main")]).b;
  assert.equal(pax.offload.length, 0, "the choice is ignored on aircraft without both decks");
});

// ---------- lower-deck overhang: up to 400 cm on a lower-deck PMC with a 23 cm spacer, +25% chargeable weight ----------
test("lower-deck overhang: a 380 cm piece loads on a 787-9 lower-deck PMC with the spacer, charged +25%", () => {
  const p = (id, l, h) => ({ id, awb: "000-8000" + id, nat: "Long crate", pcs: 1, wt: 600, l, w: 120, h });
  const { b } = planRun("B787-9", [p("1001", 380, 100), p("1002", 380, 140), p("1003", 420, 100)]);
  const u = b.ulds.find((x) => x.items.some((i) => i.s.id === "1001"));
  assert.ok(u && u.type === "PMCL" && u.ldo && u.flags.has("Overhang") && u.pos && u.blk.c !== "main", `own lower-deck PMC in a hold (${u && u.pos})`);
  assert.ok(b.offload.some((o) => o.s.id === "1002"), "140 cm + 23 cm spacer = 163 cm: over the 160 cm build, not loaded");
  assert.ok(b.offload.some((o) => o.s.id === "1003"), "420 cm: longer than 400 cm, not loaded");
  assert.equal(Math.round(chgOf(u.items[0].s, 6000)), 950, "higher of 600 kg gross and 760 kg volumetric, + 25%");
  const plain = planRun("B787-9", [p("1004", 300, 100)]).b;
  assert.equal(Math.round(chgOf(plain.ulds[0].items[0].s, 6000)), 600, "a piece that fits the pallet pays no overhang charge");
  const f = planRun("B777F", [{ ...p("1005", 380, 100), deck: "lower" }]).b;
  assert.ok(f.ulds[0].ldo && f.ulds[0].type === "PMCL", "on a freighter with Lower deck chosen it is built the same way");
});
test("lower-deck overhang: it lies across the hold width on the spacer and takes one position, like any lower-deck pallet", () => {
  const long = { id: "2001", awb: "000-80002001", nat: "Long crate", pcs: 1, wt: 600, l: 380, w: 120, h: 100 };
  const fit = { id: "2002", awb: "000-80002002", nat: "Crates", pcs: 4, wt: 2000, l: 150, w: 100, h: 140 };
  const { b } = planRun("B787-9", [long, fit]);
  const o = b.ulds.find((u) => u.ldo), n = b.ulds.find((u) => !u.ldo && u.type === "PMCL");
  assert.ok(o && n && o.blk && n.blk, "both placed");
  assert.equal(Math.round(o.blk.len), Math.round(n.blk.len), "same hold length as a normal lower-deck pallet");
});
test("lower deck: a refused piece says every limit it breaks and where it can go", () => {
  const big = { id: "b1", awb: "000-63764385", nat: "ENGINE STAND", pcs: 2, wt: 10140, l: 492, w: 250, h: 245 };
  const why = planRun("B787-8", [big]).b.offload[0].why;
  assert.match(why, /too big for the Boeing 787-8 lower deck/);
  assert.match(why, /492 cm long \(up to 400 cm/); assert.match(why, /250 cm wide/); assert.match(why, /245 cm high \+ 23 cm spacer = 268 cm/);
  assert.match(why, /centre load/); assert.doesNotMatch(why, /overhang %/);
  assert.equal(planRun("B777F", [big]).b.offload.length, 0, "on the 777F it loads as a centre load");
});
test("narrow-body bulk: a 342 cm crate is not loaded loose and not recommended for a narrow-body", () => {
  const crate = { id: "n1", awb: "000-90000011", nat: "ENGINE STAND", pcs: 1, wt: 480, l: 342, w: 171, h: 120 };
  const b = planRun("A320neo", [crate]).b;
  assert.ok(b.offload.some((o) => /narrow-body bulk hold takes loose pieces up to 250 cm/.test(o.why)), b.offload.map((o) => o.why).join(" | "));
  const r = recommend([crate]);
  assert.ok(r.best && r.best.ac.g !== "narrow", `recommended: ${r.best && r.best.ac.id}`);
  assert.equal(planRun("A320neo", [{ ...crate, id: "n2", l: 200 }]).b.offload.length, 0, "a 200 cm piece still goes in the bulk hold");
});

// ---------- positions the limit, payload to spare: main-deck pallets stacked to the 300 cm contour ----------
test("777F, 72 t of 132 cm skids: lower-deck pallets capped at the 10 lower positions, stacked main-deck pallets, nothing left behind", () => {
  const L = [[200, 51003.3, 100, 120, 132], [2, 127.5, 100, 120, 33], [6, 1669.2, 100, 120, 144], [20, 4917.7, 102, 122, 132], [15, 3408.8, 102, 122, 122],
    [11, 2173.5, 100, 120, 110], [11, 2202, 100, 120, 125], [9, 886, 102, 122, 37], [18, 5843, 102, 122, 122]].map(([pcs, wt, l, w, h], i) => ({ id: "k" + i, awb: "000-1825341" + i, nat: "Skids", pcs, wt, l, w, h }));
  const { b, p } = planRun("B777F", L);
  assert.ok(b.capLow, "within the max payload, so the lower-deck pallets are capped");
  assert.equal(b.ulds.filter((u) => u.type === "PMCL").length, 10, "as many lower-deck pallets as lower-deck positions");
  assert.equal(b.offload.length, 0, "every ULD has a position");
  assert.equal(Math.round(p.onBoard), 72231, "all 72,231 kg on board");
  assert.ok(b.ulds.some((u) => u.type === "PMCX" && packItems("PMCX", u.items).top > 200), "main-deck pallets stacked above 2 m");
  assert.ok(p.index >= setting("rIdxF") && p.index <= setting("rIdxA"), `balance index ${p.index.toFixed(1)} inside the limits`);
});

// ---------- deck first, then contour: positions to spare, no lower-deck pallets on the main deck ----------
// invented mixed import/transit freighter load (about 90 t, pieces under 160 cm, fewer ULDs than positions)
test("777F within payload, positions to spare: lower-deck pallets only up to the 10 lower positions, main deck gets main-deck pallets", () => {
  const R = rng(23), ri = (a, b) => Math.round(a + R() * (b - a));
  const list = Array.from({ length: 70 }, (_, i) => {
    const pcs = ri(1, 20), l = ri(40, 150), w = ri(30, 110), h = ri(20, 150);
    return { id: "d" + i, awb: "000-6" + String(1000000 + i), nat: "Goods " + i, pcs, wt: Math.round(pcs * l * w * h / 1e6 * 180), l, w, h };
  });
  const kg = list.reduce((t, s) => t + s.wt, 0);
  assert.ok(kg < 102000, `booked ${kg} kg, within the max payload`);
  const { b } = planRun("B777F", list);
  assert.ok(b.capLow, "lower-deck pallets capped");
  assert.ok(b.ulds.filter((u) => u.type === "PMCL" && !u.ldo).length <= 10, "no more lower-deck pallets than lower-deck positions");
  const main = b.ulds.filter((u) => u.blk && u.blk.c === "main");
  assert.ok(main.length > 0 && main.every((u) => ULD[u.type].main), `main deck: main-deck pallets only (${main.map((u) => u.type).join(",")})`);
  assert.equal(b.offload.length, 0, "nothing left behind");
});

// ---------- import and transit kept apart (hub plan on) ----------
// invented incoming 777F to hub HUB: about a third of the cargo ends at the hub, the rest flies on to 6 stations
test("hub plan on: cargo for the hub (import) never shares a ULD with transit cargo", () => {
  const R = rng(31), ri = (a, b) => Math.round(a + R() * (b - a)), D = ["HUB", "HUB", "AAA", "BBB", "CCC", "DDD", "EEE", "FFF"];
  const list = Array.from({ length: 60 }, (_, i) => {
    const pcs = ri(1, 25), l = ri(40, 140), w = ri(30, 110), h = ri(20, 140);
    return { id: "m" + i, awb: "000-5" + String(1000000 + i), nat: "Goods " + i, pcs, wt: Math.round(pcs * l * w * h / 1e6 * 200), l, w, h, dst: D[i % D.length] };
  });
  const mixed = (b) => b.ulds.filter((u) => { const f = new Set(u.items.map((i) => (i.s.dst === "HUB" ? "imp" : "trs"))); return f.size > 1; }).length;
  const off = planRun("B777F", list).b;
  assert.ok(mixed(off) > 0, "without the hub plan the builder mixes them (the case is a real test)");
  pctx.HUB = { on: true, code: "HUB" };
  try {
    const { b, p } = planRun("B777F", list);
    assert.equal(mixed(b), 0, "no ULD mixes import with transit");
    assert.equal(b.offload.length, 0, "nothing left behind");
    assert.equal(pieces(b), pieces(off), "same pieces built");
    assert.equal(p.issues.filter((i) => i.k === "bad").length, 0, "no limit exceeded");
    assert.ok(b.ulds.length <= off.ulds.length + 2, `at most 2 extra ULDs (${off.ulds.length} -> ${b.ulds.length})`);
  } finally { delete pctx.HUB; }
});

// ---------- length and width as typed do not change the build ----------
test("length and width order: 120x100 and 100x120 skids pack the same on every pallet and build the same flight", () => {
  for (const [a, b, h] of [[120, 100, 132], [122, 102, 122], [150, 80, 60]]) for (const t of ["PMCL", "PMC6", "PMC7", "AKE"]) {
    const n = (l, w) => 12 - packItems(t, [{ s: { id: "o", l, w, h, wt: 1200, pcs: 12 }, p: 12 }]).notShown;
    assert.equal(n(a, b), n(b, a), `${a}x${b}x${h} on ${t}`);
  }
  assert.equal(12 - packItems("PMCL", [{ s: { id: "o", l: 120, w: 100, h: 132, wt: 1200, pcs: 12 }, p: 12 }]).notShown, 6, "3 x 2 skids on a lower-deck PMC either way");
  const fl = (sw) => planRun("B777F", [[200, 51003.3, 132], [6, 1669.2, 144], [20, 4917.7, 132]].map(([pcs, wt, h], i) => ({ id: "w" + i, awb: "000-1234567" + i, nat: "Skids", pcs, wt, l: sw ? 100 : 120, w: sw ? 120 : 100, h })));
  const A = fl(false), B = fl(true);
  assert.equal(A.b.ulds.length, B.b.ulds.length, "same number of ULDs");
  assert.equal(A.b.offload.length, B.b.offload.length, "same left behind");
  assert.equal(Math.round(A.p.onBoard), Math.round(B.p.onBoard), "same weight on board");
});

// ---------- learn from real flights: AdeyIQ re-plans a real build-up and compares ----------
{
  vm.runInContext("this.P.learn=()=>learnRun()", pctx);
  const learn = (ac, cargo) => { pctx.P.run(ac, cargo); return pctx.P.learn(); };
  test("real flight: AdeyIQ re-plans the cargo and compares weight, ULDs and pieces with the real build-up", () => {
    const L = learn("B777F", JSON.parse(fs.readFileSync(new URL("./flights/sample-b777f-one-layer.json", import.meta.url), "utf8")).cargo);
    assert.equal(L.real.ulds, 10); assert.equal(L.real.kg, 36000); assert.equal(L.real.pcs, 60);
    assert.equal(Math.round(L.ade.kg), 38800, "AdeyIQ also takes the two lines the real flight left behind");
    assert.equal(L.verdict.k, "good"); assert.match(L.verdict.t, /^AdeyIQ loads 2,?800 kg more than the real flight/);
    assert.equal(L.ade.pcs, 84, "every piece on board");
    assert.equal(L.issues.length, 0, L.issues.map((i) => i.t).join("; "));
  });
  test("real flight: a real ULD AdeyIQ cannot rebuild is reported by its real ULD number, and no file means no comparison", () => {
    const L = learn("B777F", [{ awb: "000-90003001", pcs: 8, l: 120, w: 100, h: 160, wt: 4000, nat: "Tall skids", act: "PMC 77001 AD" }]);
    assert.equal(L.real.ulds, 1);
    assert.ok(L.issues.some((i) => i.k === "pack" && i.t.startsWith("PMC77001AD: AdeyIQ could not fit its 8 pieces")), L.issues.map((i) => i.t).join("; "));
    assert.equal(learn("B777F", [{ awb: "000-90003002", pcs: 2, l: 120, w: 100, h: 100, wt: 500 }]), null);
  });
  test("real flights in test/flights: AdeyIQ is never worse than the real build-up", () => {
    const dir = new URL("./flights/", import.meta.url);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const c = JSON.parse(fs.readFileSync(new URL(f, dir), "utf8"));
      const L = learn(c.ac, c.cargo);
      assert.ok(L, f + ": no Actual ULD lines");
      assert.notEqual(L.verdict.k, "bad", `${f}: ${L.verdict.t}; ${L.issues.map((i) => i.t).join("; ")}`);
    }
  });
  test("real flight: 88 in pallets and main-deck containers are read as main-deck units, and ULD tare is compared", () => {
    const sk = (awb, act, pcs = 4) => ({ awb, pcs, l: 120, w: 100, h: 100, wt: pcs * 250, nat: "Skids", act });
    const L = learn("B777F", [sk("000-90005001", "PAJ 10001 AD"), sk("000-90005002", "PMC 20001 AD"), sk("000-90005003", "AMJ 30001 AD"),
      { awb: "000-90005004", pcs: 10, l: 50, w: 40, h: 40, wt: 200, nat: "Boxes", act: "AKE 40001 AD" }]);
    assert.match(L.real.types, /1 × PAJ 88 in/); assert.match(L.real.types, /2 × Pallet/); assert.match(L.real.types, /1 × AKE/);
    assert.equal(L.real.tare, 120 + 130 + 130 + 80, "PAJ 120, PMC and AMJ 130, AKE 80 kg");
    assert.ok(L.ade.tare > 0, "AdeyIQ plan tare");
    assert.equal(L.issues.length, 0, L.issues.map((i) => i.t).join("; "));
  });
  test("real flight replay: more real pallets than main-deck positions puts the small, low ones on the lower deck; BULK lines fly loose", () => {
    // invented 777F flight: 27 tall pallets (main deck only, under the 193 cm side of contour X), 3 low pallets and 1 loose line in the bulk hold
    const tall = Array.from({ length: 27 }, (_, i) => ({ awb: "000-9101" + String(i).padStart(4, "0"), pcs: 6, l: 120, w: 100, h: 190, wt: 1800, nat: "Machinery", act: "PMC " + (21000 + i) + " AD" }));
    const lowP = Array.from({ length: 3 }, (_, i) => ({ awb: "000-9102" + String(i).padStart(4, "0"), pcs: 40, l: 60, w: 40, h: 40, wt: 600, nat: "Boxes", act: "PMC " + (22000 + i) + " AD" }));
    const loose = { awb: "000-91030001", pcs: 20, l: 60, w: 40, h: 40, wt: 300, nat: "Boxes", act: "BULK 1" };
    const L = learn("B777F", [...tall, ...lowP, loose]);
    assert.equal(L.real.ulds, 30, "the BULK line is not counted as a ULD");
    assert.deepEqual([...L.lowDeck].sort(), lowP.map((s) => s.act.replace(/ /g, "")).sort(), "the 3 low pallets replay on the lower deck");
    assert.equal(L.issues.length, 0, L.issues.map((i) => i.t).join("; "));
    // no more real pallets than main-deck positions: the replay keeps them all on the main deck
    const L2 = learn("B777F", [...tall.slice(0, 20), ...lowP]);
    assert.equal(L2.lowDeck.length, 0, "fewer real pallets than main-deck positions: nothing moved");
  });
}
test("manual 88 in pallet (PAJ): its own type and limit; only contours the main deck can take", () => {
  const pal = (h) => [{ awb: "000-90006001", pcs: 4, l: 120, w: 100, h, wt: 800, pin: "PAJ:1" }];
  const low = planRun("B777F", pal(150)).b.ulds.find((u) => u.manual);
  assert.equal(low.type, "PAJ5", "218 cm contour is enough"); assert.equal(low.max, 6684 - 120, "cargo limit = 6,684 kg max gross less the 120 kg tare"); assert.equal(low.id, "PAJ-M1");
  assert.equal(planRun("B777F", pal(260)).b.ulds.find((u) => u.manual).type, "PAJ7");
  assert.equal(planRun("B767-300F", pal(230)).b.ulds.find((u) => u.manual).type, "PAJ6", "767F main deck: up to 244 cm");
  const p = planRun("B777F", pal(150)).b.ulds.find((u) => u.manual);
  assert.ok(p.pos && p.blk.c === "main", "the PAJ is loaded on the main deck");
});
test("ULD master data: tare per type, PGA 244 cm with 13,065 kg, main-deck PMC 6,674 kg", () => {
  assert.equal(ULD.PMC6.tare, 130); assert.equal(ULD.PAJ6.tare, 120); assert.equal(ULD.PGA.tare, 543);
  assert.equal(ULD.PGA.H, 244); assert.equal(setting("rPga"), 13065); assert.equal(setting("rPmcM"), 6674); assert.equal(setting("rPaj"), 6684);
});
test("777F ULDs from the airline's 777F ULD sheet: contour X across the 244 cm side, 20 ft pallet 300 cm, lower deck 157.5 cm; other aircraft unchanged", () => {
  const { b } = planRun("B777F", [{ awb: "000-90007001", pcs: 9, l: 120, w: 100, h: 132, wt: 2700, nat: "Skids" }]);
  assert.ok(b.ulds.every((u) => u.type === "PMCX" || u.type === "PMCL"), b.ulds.map((u) => u.type).join(","));
  assert.equal(JSON.stringify(ULD.PMCX.prof), "[[0,0],[244,0],[244,193],[117,300],[0,300]]");
  assert.deepEqual(Array.from([ULD.PMCX.W, ULD.PMCX.Dp, ULD.PMCX.H, ULD.PMCX.tare, ULD.PMCX.vol]), [244, 318, 300, 120, 19]);
  assert.equal(vm.runInContext("JSON.stringify([ULD.PGA.H,ULD.PGA.tare,ULD.PMCL.H,ULD.PMCL.tare])", pctx), "[300,550,157.5,120]", "777F 20 ft and lower-deck pallets");
  // the expert's 777F build: 6 skids of 120 × 100 × 132 cm on the floor and 3 on top inside the contour
  const n = (l, w) => 12 - packItems("PMCX", [{ s: { id: "x", l, w, h: 132, wt: 3000, pcs: 12 }, p: 12 }]).notShown;
  assert.equal(n(120, 100), 9, "9 skids on a code X pallet"); assert.equal(n(100, 120), 9, "either way round");
  planRun("B747-8F", [{ awb: "000-90007002", pcs: 2, l: 120, w: 100, h: 100, wt: 500 }]);
  assert.equal(vm.runInContext("JSON.stringify([ULD.PGA.H,ULD.PGA.tare,ULD.PMCL.H])", pctx), "[244,543,163]", "back to the general figures on another aircraft");
});
test("heavy pieces load low: a heavy piece never sits on a much lighter one, on the small and the big packer", () => {
  const heavyOnLight = (boxes) => boxes.filter((top) => top.z0 > 0.5 && boxes.some((b) => b !== top && Math.abs(b.z1 - top.z0) < 0.5 && Math.min(b.x1, top.x1) - Math.max(b.x0, top.x0) > 0.5 && Math.min(b.y1, top.y1) - Math.max(b.y0, top.y0) > 0.5 && b.p.kg < top.p.kg * 2 / 3)).length;
  // the owner's 777F pallet: 8 pieces of 100 × 120 × 144 cm at 225 kg and 7 skids of 102 × 122 × 37 cm at 98 kg
  const r = packItems("PMCX", [{ s: { id: "h", l: 100, w: 120, h: 144, wt: 1797, pcs: 8 }, p: 8 }, { s: { id: "l", l: 102, w: 122, h: 37, wt: 689, pcs: 7 }, p: 7 }]);
  assert.equal(r.notShown, 0, "all 15 pieces fit");
  assert.ok(r.boxes.filter((b) => b.p.s.id === "h").every((b) => b.z0 < 0.5 || r.boxes.some((x) => x.p.s.id === "h" && Math.abs(x.z1 - b.z0) < 0.5)), "the 225 kg pieces stand on the pallet or on each other");
  assert.equal(heavyOnLight(r.boxes), 0, "no heavy piece on a light skid");
  // over 160 pieces (layer packer): heavy cartons below light ones
  const big = packItems("PMCX", [{ s: { id: "lt", l: 60, w: 40, h: 30, wt: 900, pcs: 100 }, p: 100 }, { s: { id: "hv", l: 60, w: 40, h: 30, wt: 3000, pcs: 100 }, p: 100 }]);
  assert.equal(heavyOnLight(big.boxes), 0, "layer packer: no 30 kg carton on a 9 kg one");
});
test("real flight column: ULD, ULD no and Built on are the actual ULD; Through ULD and Exclusive ULD keep their meaning", () => {
  for (const h of ["ULD", "ULD no", "ULD number", "Actual ULD", "Built on", "ULD ID"]) assert.equal(imp.headerField(h).k, "act", h);
  assert.equal(imp.headerField("Through ULD").k, "thr"); assert.equal(imp.headerField("Exclusive ULD (yes/no)").k, "excl");
  const r = imp.rowsToShips([["AWB", "Pieces", "Weight kg", "L", "W", "H", "ULD"], ["000-90004001", "6", "1200", "120", "100", "100", "PMC 12345 AD"], ["000-90004002", "2", "300", "100", "80", "60", ""]]);
  assert.equal(JSON.stringify(r.list.map((s) => s.act)), JSON.stringify(["PMC12345AD", ""]));
});

test("777F bulk hold: a pallet with no free position is loaded loose in the bulk hold (17 m³, 4,082 kg, 84 × 112 cm door)", () => {
  // invented flower charter: 8,200 boxes of 98 × 33 × 21 cm, more pallets than the 27 main-deck and 10 lower-deck positions
  const cargo = Array.from({ length: 33 }, (_, i) => ({ awb: "000-9100" + String(i).padStart(4, "0"), nat: "Cut flowers", pcs: i < 32 ? 250 : 200, wt: (i < 30 ? 250 : 200) * 12.2, l: 98, w: 33, h: 21 }));
  const { b, p } = planRun("B777F", cargo);
  const bulkKg = b.bulk.reduce((s, h) => s + h.usedKg, 0), bulkM3 = b.bulk.reduce((s, h) => s + h.used, 0);
  assert.ok(bulkKg > 0 && bulkKg <= 4082, "loose cargo in the bulk hold, within 4,082 kg: " + bulkKg);
  assert.ok(bulkM3 <= 17 + 1e-6);
  assert.ok(p.issues.some((i) => /loaded loose in the bulk hold/.test(i.t)), p.issues.map((i) => i.t).join("; "));
  assert.equal(Math.round(p.onBoard), Math.round(b.ulds.reduce((s, u) => s + (u.pos ? u.kg : 0), 0) + bulkKg));
  // a piece too big for the bulk door stays offloaded
  const big = planRun("B777F", [...cargo, { awb: "000-91009999", nat: "Machine", pcs: 1, wt: 900, l: 150, w: 120, h: 130 }]);
  assert.ok(!big.b.bulk.some((h) => h.items.some((x) => (x._of || x).awb === "000-91009999")), "150 × 120 × 130 cm does not go through 84 × 112 cm");
});

test("777F bulk hold: pieces too big for the 84 × 112 cm bulk door never go loose, and the hold stays within 17 m³ and 4,082 kg", () => {
  // invented flower charters around a full freighter, each with fruit skids of 120 × 100 × 128 cm
  const fl = (n, pcs) => ({ awb: "000-920000" + n, nat: "Cut flowers", pcs, wt: pcs * 11, l: 98, w: 33, h: 21 });
  for (const c of [2950, 3000, 3100]) for (const sk of [1, 2]) {
    const cargo = [fl(1, 3400), fl(2, 2000), fl(3, c), { awb: "000-92000099", nat: "Fresh fruit", pcs: sk, wt: 320 * sk, l: 120, w: 100, h: 128 }];
    const { b, p } = planRun("B777F", cargo);
    const loose = b.bulk.flatMap((h) => h.items.map((x) => x._of || x));
    assert.ok(!loose.some((x) => x.awb === "000-92000099"), "skids are never loose");
    assert.ok(b.bulk.every((h) => h.usedKg <= 4082 + 1e-6 && h.used <= h.m3 + 1e-6));
    const placed = b.ulds.reduce((s, u) => s + (u.pos ? u.kg : 0), 0) + b.bulk.reduce((s, h) => s + h.usedKg, 0);
    assert.equal(Math.round(p.onBoard), Math.round(placed), "on board = positioned ULDs + bulk hold");
    const sk2 = b.ulds.find((u) => u.items.some((x) => x.s.awb === "000-92000099"));
    assert.ok(sk2 && (sk2.pos || b.offload.some((o) => o.uld === sk2)), "the skid pallet has a position or is reported offloaded");
  }
});

// ---------- expert user test findings (invented data) ----------
const dgBox = (id, dg, un) => ({ id, awb: "000-1000000" + id, nat: "DG box " + id, pcs: 1, wt: 25, l: 45, w: 35, h: 35, dg, un });
test("hand-built pallet: class 3 and 5.1 put on the same manual pallet are split onto separate pallets, never loaded together", () => {
  for (const deck of ["lower", "main", ""]) {
    const { b, p } = planRun("B777F", [{ ...dgBox("7", "3", "UN1263"), pin: "PMC:1", deck }, { ...dgBox("4", "5.1", "UN1498"), pin: "PMC:1", deck }]);
    assert.ok(b.ulds.every((u) => !u.items.some((i) => u.items.some((j) => conflict(i.s, j.s)))), `${deck || "auto"}: no ULD holds both`);
    assert.equal(b.offload.length, 0, "both still fly");
    assert.ok(b.manualWarn.some((w) => /kept apart/.test(w)), "the user is told why the pallet was split");
    assert.ok(!b.manualWarn.some((w) => /did not fit/.test(w)), "not reported as a full pallet");
    assert.ok(b.ulds.every((u) => u.pos), "both placed");
  }
});
test("hand-built pallet: a piece heavier than the pallet limit is not loaded, with the reason", () => {
  const { b } = planRun("B777F", [{ id: "w1", awb: "000-10000020", nat: "Press", pcs: 1, wt: 7200, l: 110, w: 100, h: 85, pin: "PMC:1", deck: "main" }]);
  assert.ok(b.ulds.every((u) => u.kg + ULD[u.type].tare <= setting(ULD[u.type].maxKey) + 1e-6), "no ULD over its max gross");
  assert.ok(b.offload.some((o) => o.s.id === "w1" && /heavier/.test(o.why)), "offloaded with the reason");
});
test("ULD limits are max gross: cargo + tare stays within the AKE / PMC max", () => {
  const { b } = planRun("B787-9", [{ id: "a1", awb: "000-10000030", nat: "Engine part", pcs: 1, wt: 1588, l: 100, w: 95, h: 90 }]);
  assert.ok(b.ulds.length && b.ulds.every((u) => u.kg + ULD[u.type].tare <= setting(ULD[u.type].maxKey) + 1e-6), b.ulds.map((u) => u.type + " " + u.kg).join());
  const many = planRun("B777F", lowCharter(5, 80)).b;
  assert.ok(many.ulds.every((u) => u.kg + ULD[u.type].tare <= setting(ULD[u.type].maxKey) + 1e-6), "automatic pallets within max gross");
});
test("hand-built pallet with Lower deck chosen: a lower-deck pallet in a lower hold", () => {
  const { b } = planRun("B777F", [{ ...dgBox("7", "3", "UN1263"), pin: "PMC:1", deck: "lower" }]);
  assert.ok(b.ulds.every((u) => u.type === "PMCL" && u.blk && u.blk.c !== "main"), b.ulds.map((u) => u.type + "@" + u.pos).join());
});
test("full 777F: no hold over its weight limit", () => {
  const sizes = [[120, 80, 90], [100, 80, 70], [90, 60, 60], [120, 100, 120], [80, 60, 50]];
  const list = Array.from({ length: 50 }, (_, i) => { const [l, w, h] = sizes[i % 5]; return { id: "c" + i, awb: "000-2" + String(1000001 + i), nat: "Goods", pcs: 8, wt: 1800, l, w, h }; });
  list.push({ id: "x", awb: "000-20000099", nat: "Machinery", pcs: 15, wt: 30000, l: 80, w: 60, h: 60 });
  const { p } = planRun("B777F", list);
  for (const c of p.C) assert.ok(c.kg <= c.maxKg + 1e-6, `${c.name}: ${Math.round(c.kg)} of ${c.maxKg} kg`);
});
