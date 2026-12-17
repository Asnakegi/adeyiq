// The home page's aircraft and ULD explorer and hero picture copy reference data from the Cargo Builder (build.html)
// and the aircraft data page (aircraft-data.html). These checks fail when a copy drifts from its source.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = (p) => fs.readFileSync(new URL("../public/adeyiq/" + p, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const build = read("build.html"), data = read("aircraft-data.html"), home = read("home.js");
const literal = (src, name, open, close) => {
  const re = new RegExp(`const ${name}=(\\${open}[\\s\\S]*?\\n?\\${close});`);
  const m = src.match(re);
  assert.ok(m, `const ${name} found`);
  return vm.runInNewContext("(" + m[1] + ")");
};
const plain = (v) => JSON.parse(JSON.stringify(v));

test("home.js B_ULD equals build.html ULD (contours, sizes, volumes)", () => {
  assert.deepEqual(plain(literal(home, "B_ULD", "{", "}")), plain(literal(build, "ULD", "{", "}")));
});
test("home.js B_AC equals build.html AC (decks, rows, positions)", () => {
  assert.deepEqual(plain(literal(home, "B_AC", "[", "]")), plain(literal(build, "AC", "[", "]")));
});
test("home.js REF_AC equals aircraft-data.html AC (doors, holds, sources)", () => {
  assert.deepEqual(plain(literal(home, "REF_AC", "[", "]")), plain(literal(data, "AC", "[", "]")));
});
test("home.js REF_ULD equals aircraft-data.html ULD (codes, bases, max gross)", () => {
  assert.deepEqual(plain(literal(home, "REF_ULD", "[", "]")), plain(literal(data, "ULD", "[", "]")));
});
test("every aircraft on the aircraft data page is in the builder, and the reverse", () => {
  const ref = literal(data, "AC", "[", "]").filter((r) => r.length > 1).map((r) => r[0]).sort();
  const b = literal(build, "AC", "[", "]").map((a) => a.name).sort();
  assert.deepEqual(plain(ref), plain(b));
});
test("ULD max gross kg on the data page match the builder's default limits", () => {
  const ref = literal(data, "ULD", "[", "]"), want = { rAke: ref[0][5], rAkh: ref[1][5], rPmcL: ref[2][5], rPmcM: ref[3][5], rPagN: ref[5][5], rPga: ref[6][5] };
  for (const [id, kg] of Object.entries(want)) assert.match(build, new RegExp(`id="${id}" type="number" value="${kg}"`), id);
});
