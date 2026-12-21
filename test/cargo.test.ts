// Unit tests for the cargo formats (lib/cargo.ts) and the v1 import API (lib/cargo-api.ts). Run: npm test
// All data is invented: airline prefix 000, flight AD801, stations XHQ/XAA/XBB.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { applyDims, awbCheckOk, dgOf, normAwb, parseDims, parseFFM, parseManifestRows, toBuilderRows, uldTypeOf } from "../lib/cargo.ts";
import { handleCargoImport, IMPORT_LIMIT } from "../lib/cargo-api.ts";
import { resetRateLimits } from "../lib/api.ts";

const FFM = `FFM/8
1/AD801/22DEC/XHQ/ADIQ1
XAA
ULD/PMC10001AD
000-10000001XHQXAA/T10K1000MC4.2/MACHINE PARTS
/SPX
DIM/K1000CMT120-80-90/10
000-20000002XHQXAA/P4K400T6/TEXTILES
ULD/AKE20002AD
000-20000002XHQXAA/P2K200/TEXTILES
000-30000003XHQXAA/T1L110/PAINT
/RFL
OSI/HANDLE WITH CARE
XBB
000-40000004XHQXBB/T3K90/SPARES
LAST
`;

test("AWB numbers: normalised and check digit (first seven digits mod 7)", () => {
  assert.equal(normAwb("000 1234 5675"), "000-12345675");
  assert.equal(normAwb("12345"), "");
  assert.ok(awbCheckOk("000-12345675"));
  assert.ok(!awbCheckOk("000-12345678"));
  assert.equal(uldTypeOf("PMC10001AD"), "PMC");
  assert.equal(uldTypeOf("bulk"), "BULK");
  assert.equal(uldTypeOf("TOTAL"), "");
  assert.equal(dgOf(["SPX", "RFL"]), "3");
  assert.equal(dgOf(["ELI"]), "", "lithium Section II is not a DG class");
});

test("FFM: flight, ULDs, bulk, split AWB, pounds, SHC to DG class, DIM lines", () => {
  const r = parseFFM(FFM);
  assert.deepEqual(r.flight, { no: "AD801", date: "22DEC", org: "XHQ", reg: "ADIQ1" });
  assert.equal(r.lines.length, 5);
  const [a, b, c, d, e] = r.lines;
  assert.deepEqual([a.awb, a.uld, a.uldType, a.pcs, a.wt, a.m3, a.nat, a.shc.join()], ["000-10000001", "PMC10001AD", "PMC", 10, 1000, 4.2, "MACHINE PARTS", "SPX"]);
  assert.deepEqual(a.sizes, [{ pcs: 10, l: 120, w: 80, h: 90 }]);
  assert.deepEqual([b.awb, b.pcs, b.totalPcs, b.uld], ["000-20000002", 4, 6, "PMC10001AD"]);
  assert.deepEqual([c.awb, c.pcs, c.uld, c.uldType], ["000-20000002", 2, "AKE20002AD", "AKE"]);
  assert.deepEqual([d.wt, d.dg, d.shc.join()], [49.9, "3", "RFL"], "110 lb = 49.9 kg");
  assert.deepEqual([e.uld, e.dst], ["BULK", "XBB"], "after a new unloading point the cargo is in bulk until a ULD line");
  assert.deepEqual(r.ulds.map((u) => [u.id, u.awbs, u.pcs, u.kg]), [["PMC10001AD", 2, 14, 1400], ["AKE20002AD", 2, 3, 249.9]]);
  assert.deepEqual([r.totals.awbs, r.totals.pcs, r.totals.kg, r.totals.ulds, r.totals.bulkKg, r.totals.withSizes], [4, 20, 1739.9, 2, 90, 1]);
  assert.ok(r.warnings.some((w) => /4 lines have no piece dimensions.*does not guess/.test(w)));
  assert.ok(!r.warnings.some((w) => /not read/.test(w)), "OSI lines are skipped quietly");
});

test("FFM: refuses other text, flags unread lines and bad check digits", () => {
  assert.throws(() => parseFFM("FWB/16\n000-10000001"), /not an FFM message/);
  const r = parseFFM("FFM/8\n1/AD801/22DEC/XHQ\nXAA\n000-10000008XHQXAA/T1K10/X\nHELLO WORLD\nLAST");
  assert.ok(r.warnings.includes("000-10000008: check digit does not match"));
  assert.ok(r.warnings.some((w) => /1 line not read, first: HELLO WORLD/.test(w)));
});

test("DIM text: pieces x L x W x H per AWB, inches converted, sizes never shared out by guesswork", () => {
  const dims = parseDims("000-20000002 6x80x60x50\n000-30000003: 1 x 40x35x35\n000 40000004 3*20*20*20 in\nno awb 1x1x1x1");
  assert.deepEqual(dims.get("000-40000004"), [{ pcs: 3, l: 51, w: 51, h: 51 }]);
  const r = applyDims(parseFFM(FFM), dims);
  assert.deepEqual(r.lines[1].sizes, [{ pcs: 4, l: 80, w: 60, h: 50 }], "one size: each ULD line gets its own pieces");
  assert.deepEqual(r.lines[2].sizes, [{ pcs: 2, l: 80, w: 60, h: 50 }]);
  assert.equal(r.totals.withSizes, 5);
  assert.ok(!r.warnings.some((w) => /no piece dimensions/.test(w)));
  const two = applyDims(parseFFM(FFM), parseDims("000-20000002 3x80x60x50 3x100x60x50"));
  assert.ok(two.warnings.some((w) => /000-20000002: several piece sizes .* confirm which pieces are on PMC10001AD/.test(w)));
  assert.equal(two.lines[1].sizes.length, 0);
});

test("builder rows: one row per size, weight shared by pieces, lines without sizes left out", () => {
  const r = applyDims(parseFFM(FFM), parseDims("000-20000002 6x80x60x50"));
  const rows = toBuilderRows(r);
  assert.deepEqual(rows[0], ["AWB", "Goods", "Pieces", "Weight kg", "L", "W", "H", "SHC", "DG", "Origin", "Destination", "ULD"]);
  assert.deepEqual(rows.slice(1).map((x) => [x[0], x[2], x[3], x[11]]), [["000-10000001", "10", "1000", "PMC10001AD"], ["000-20000002", "4", "400", "PMC10001AD"], ["000-20000002", "2", "200", "AKE20002AD"]]);
});

test("Excel manifest rows: header found by name, ULD group rows, BULK, thousands separators", () => {
  const r = parseManifestRows([
    ["Export manifest AD801 22DEC XHQ"],
    ["AWB", "Pcs", "Weight (kg)", "SHC", "Dest", "Nature of goods"],
    ["PMC10001AD"],
    ["000-10000001", "10", "1,000", "SPX", "XAA", "Machine parts"],
    ["000-30000003", "1", "49.9", "RFL", "XAA", "Paint"],
    ["BULK"],
    ["000-40000004", "3", "90", "", "XBB", "Spares"],
    ["000-12345678", "1", "5", "", "XAA", "Sample"],
    ["000-50000005", "", "", "", "XAA", "Empty"],
    ["Total", "15", "1,144.9"],
  ]);
  assert.deepEqual(r.lines.map((l) => [l.awb, l.uld, l.pcs, l.wt, l.dg]), [
    ["000-10000001", "PMC10001AD", 10, 1000, ""], ["000-30000003", "PMC10001AD", 1, 49.9, "3"], ["000-40000004", "BULK", 3, 90, ""], ["000-12345678", "BULK", 1, 5, ""],
  ]);
  assert.ok(r.warnings.includes("000-12345678: check digit does not match"));
  assert.ok(r.warnings.includes("000-50000005: pieces or weight missing, line not read"));
  assert.throws(() => parseManifestRows([["Pcs", "Weight"]]), /no header row with an AWB column/);
  assert.throws(() => parseManifestRows([["AWB", "Goods"]]), /pieces and weight columns/);
});

// ---------- API ----------
let ip = 0;
const req = (body: string, type = "text/plain", h: Record<string, string> = {}) =>
  new Request("https://adeyiq.example/api/v1/cargo/import", { method: "POST", headers: { "content-type": type, "x-forwarded-for": `10.1.0.${++ip}`, ...h }, body });
beforeEach(() => resetRateLimits());

test("API: an FFM as text/plain comes back as cargo lines and builder rows", async () => {
  const r = await handleCargoImport(req(FFM));
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.apiVersion, "1");
  assert.equal((r.body.result as { totals: { lines: number } }).totals.lines, 5);
  assert.equal((r.body.builderRows as string[][]).length, 2);
});

test("API: JSON with manifest rows and DIM text", async () => {
  const body = JSON.stringify({ format: "manifest-rows", rows: [["AWB", "Pieces", "Weight"], ["000-40000004", "3", "90"]], dims: "000-40000004 3x50x40x30" });
  const r = await handleCargoImport(req(body, "application/json"));
  assert.equal(r.status, 200);
  assert.deepEqual((r.body.builderRows as string[][])[1].slice(0, 7), ["000-40000004", "", "3", "90", "50", "40", "30"]);
});

test("API: refuses bad input with a short reason and no internals", async () => {
  assert.equal((await handleCargoImport(req("x", "application/xml"))).status, 415);
  assert.equal((await handleCargoImport(req("{nope", "application/json"))).status, 400);
  const f = await handleCargoImport(req(JSON.stringify({ format: "xls" }), "application/json"));
  assert.deepEqual([f.status, f.body.error], [400, 'format must be "ffm" or "manifest-rows"']);
  const n = await handleCargoImport(req("hello"));
  assert.deepEqual([n.status, n.body.ok], [400, false]);
  assert.match(String(n.body.error), /not an FFM message/);
  assert.equal((await handleCargoImport(req("x", "text/plain", { "content-length": String(IMPORT_LIMIT.maxBody + 1) }))).status, 413);
  assert.equal((await handleCargoImport(req("x".repeat(IMPORT_LIMIT.maxBody + 1)))).status, 413);
});

test("API: rate limited per client", async () => {
  const one = () => handleCargoImport(new Request("https://adeyiq.example/api/v1/cargo/import", { method: "POST", headers: { "content-type": "text/plain", "x-forwarded-for": "10.9.9.9" }, body: FFM }));
  for (let i = 0; i < IMPORT_LIMIT.perMinute; i++) assert.equal((await one()).status, 200);
  assert.equal((await one()).status, 429);
});
