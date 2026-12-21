/**
 * Cargo formats AdeyIQ reads from a cargo management system such as CargoSpot (CHAMP), kept free of framework
 * imports so it can be unit-tested (test/cargo.test.ts) and used by the API routes in app/api/v1/*.
 *
 * Inputs (what CargoSpot can give today, without new IT work):
 * - FFM: the IATA Cargo-IMP flight manifest message (which AWB is on which ULD or in bulk, per unloading point)
 * - manifest rows: the Excel manifest from Export Manifest > Prints > Excel, as rows of cells
 * - DIM text: piece dimensions per AWB (Full AWB > DIM, or the FWB/FFM DIM lines)
 * Output: AdeyIQ cargo lines (one per AWB per ULD) with totals and warnings. Nothing is invented: a line without
 * piece dimensions is returned without them and with a warning, because AdeyIQ cannot build a ULD from weight alone.
 */

export const API_VERSION = "1";

export type Size = { pcs: number; l: number; w: number; h: number };
export type CargoLine = {
  awb: string;
  org: string;
  dst: string;
  pcs: number;
  wt: number;
  m3?: number;
  totalPcs?: number;
  nat: string;
  shc: string[];
  dg: string;
  uld: string;
  uldType: string;
  sizes: Size[];
};
export type Uld = { id: string; type: string; dst: string; awbs: number; pcs: number; kg: number };
export type Flight = { no: string; date: string; org: string; reg: string };
export type ImportResult = {
  source: "ffm" | "manifest-rows";
  flight: Flight | null;
  lines: CargoLine[];
  ulds: Uld[];
  totals: { awbs: number; lines: number; pcs: number; kg: number; ulds: number; bulkKg: number; withSizes: number };
  warnings: string[];
};

const LB = 0.45359237;
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** IATA dangerous goods special handling codes and the DG class AdeyIQ uses for segregation. ELI/ELM (lithium
 * batteries in Section II) are not fully regulated and get no class. */
export const DG_SHC: Record<string, string> = {
  REX: "1", RXB: "1.4", RXC: "1.4", RXD: "1.4", RXE: "1.4", RXG: "1.4", RXS: "1.4S",
  RFG: "2.1", RNG: "2.2", RCL: "2.2", RPG: "2.3",
  RFL: "3", RFS: "4.1", RSC: "4.2", RFW: "4.3", ROX: "5.1", ROP: "5.2", RPB: "6.1", RIS: "6.2",
  RRY: "7", RRW: "7", RCM: "8", RMD: "9", RSB: "9", RLI: "9", RLM: "9", RBI: "9", RBM: "9",
};
export const dgOf = (shc: string[]) => shc.map((c) => DG_SHC[c]).find(Boolean) || "";

/** AWB number "000-12345675": 3-digit airline prefix and 8-digit serial whose last digit is the first seven mod 7. */
export function normAwb(v: unknown): string {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3)}` : "";
}
export const awbCheckOk = (awb: string) => /^\d{3}-\d{8}$/.test(awb) && Number(awb.slice(4, 11)) % 7 === Number(awb[11]);

/** "PMC12345XX" -> "PMC"; BULK / BLK / empty -> "BULK" */
export function uldTypeOf(id: string): string {
  const u = id.toUpperCase().replace(/\s+/g, "");
  if (!u || /^(BULK|BLK|LOOSE)$/.test(u)) return "BULK";
  const m = u.match(/^([A-Z]{3})\d{4,5}[A-Z0-9]{2,3}$/);
  return m ? m[1] : "";
}

function summarise(source: ImportResult["source"], flight: Flight | null, lines: CargoLine[], warnings: string[]): ImportResult {
  const ul = new Map<string, Uld>();
  for (const l of lines) {
    if (l.uld === "BULK") continue;
    const u = ul.get(l.uld) || { id: l.uld, type: l.uldType, dst: l.dst, awbs: 0, pcs: 0, kg: 0 };
    u.awbs++;
    u.pcs += l.pcs;
    u.kg = round(u.kg + l.wt);
    ul.set(l.uld, u);
  }
  const kg = round(lines.reduce((t, l) => t + l.wt, 0));
  return {
    source,
    flight,
    lines,
    ulds: [...ul.values()],
    totals: {
      awbs: new Set(lines.map((l) => l.awb)).size,
      lines: lines.length,
      pcs: lines.reduce((t, l) => t + l.pcs, 0),
      kg,
      ulds: ul.size,
      bulkKg: round(lines.filter((l) => l.uld === "BULK").reduce((t, l) => t + l.wt, 0)),
      withSizes: lines.filter((l) => l.sizes.length).length,
    },
    warnings,
  };
}

/* ---------- FFM (Cargo-IMP flight manifest) ---------- */
/* Lines read: FFM/<version>; 1/<flight>/<ddMMM>/<origin>[/<registration>]; <unloading point>; ULD/<id> (or BULK);
 * <awb><org><dst>/<T|P|S|D><pcs><K|L><weight>[MC<m3>][DG<density>][T<total pcs>]/<goods>; /<SHC>/<SHC>…;
 * DIM/…CMT<l>-<w>-<h>/<pcs> (or INH for inches); OCI/OSI/COR lines are skipped; CONT or LAST ends the message. */
const RE_FLIGHT = /^\d+\/([A-Z0-9]{2}[A-Z]?\d{1,4}[A-Z]?)\/(\d{2}[A-Z]{3})(?:\d{4})?\/([A-Z]{3})(?:\/([A-Z0-9-]+))?/;
const RE_CONS = /^(\d{3})-?(\d{8})([A-Z]{3})([A-Z]{3})\/([TPSD])(\d+)([KL])(\d+(?:\.\d+)?)((?:[A-Z]{1,2}\d+(?:\.\d+)?)*)(?:\/(.*))?$/;
const RE_DIM = /(CMT|INH)(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\/(\d+)/g;

export function sizesFrom(text: string): Size[] {
  const out: Size[] = [];
  for (const m of text.matchAll(RE_DIM)) {
    const k = m[1] === "INH" ? 2.54 : 1;
    out.push({ pcs: Number(m[5]), l: Math.round(Number(m[2]) * k), w: Math.round(Number(m[3]) * k), h: Math.round(Number(m[4]) * k) });
  }
  return out;
}

export function parseFFM(text: string): ImportResult {
  const warnings: string[] = [];
  const raw = String(text ?? "").replace(/\r/g, "").split("\n").map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (!raw.length || !/^FFM\/\d+/.test(raw[0])) throw new Error("not an FFM message: the first line must be FFM/<version>");
  let flight: Flight | null = null, dst = "", uld = "BULK";
  const lines: CargoLine[] = [];
  let last: CargoLine | null = null;
  const unknown: string[] = [];
  for (const s of raw.slice(1)) {
    if (/^(CONT|LAST)$/.test(s)) break;
    let m: RegExpMatchArray | null;
    if (!flight && (m = s.match(RE_FLIGHT))) { flight = { no: m[1], date: m[2], org: m[3], reg: m[4] || "" }; continue; }
    if (/^[A-Z]{3}(\/.*)?$/.test(s) && !/^(ULD|DIM|OCI|OSI|COR|SSR)\b/.test(s)) { dst = s.slice(0, 3); uld = "BULK"; last = null; continue; }
    if ((m = s.match(/^ULD\/([A-Z0-9]+)/))) {
      uld = m[1] === "BLK" ? "BULK" : m[1];
      if (!uldTypeOf(uld)) warnings.push(`ULD ${uld}: not a ULD number (3-letter type, serial, owner code)`);
      last = null;
      continue;
    }
    if ((m = s.match(RE_CONS))) {
      const awb = `${m[1]}-${m[2]}`, wt = Number(m[8]) * (m[7] === "L" ? LB : 1);
      const ex = m[9] || "", vol = ex.match(/MC(\d+(?:\.\d+)?)/), tot = ex.match(/(?:^|[A-Z\d.])T(\d+)/);
      last = { awb, org: m[3], dst: m[4], pcs: Number(m[6]), wt: round(wt), nat: (m[10] || "").trim(), shc: [], dg: "", uld, uldType: uldTypeOf(uld), sizes: [] };
      if (vol) last.m3 = Number(vol[1]);
      if (tot && m[5] !== "T") last.totalPcs = Number(tot[1]);
      if (dst && m[4] !== dst) last.dst = m[4];
      if (!awbCheckOk(awb)) warnings.push(`${awb}: check digit does not match`);
      lines.push(last);
      continue;
    }
    if (last && /^\/[A-Z]{3}(\/[A-Z]{3})*$/.test(s)) { last.shc.push(...s.slice(1).split("/")); last.dg = dgOf(last.shc); continue; }
    if (last && /^\/?DIM\//.test(s)) { last.sizes.push(...sizesFrom(s)); continue; }
    if (/^(OCI|OSI|COR|SSR|SCI|\/)/.test(s)) continue;
    unknown.push(s);
  }
  if (!flight) warnings.push("no flight line (1/<flight>/<date>/<origin>)");
  if (unknown.length) warnings.push(`${unknown.length} line${unknown.length > 1 ? "s" : ""} not read, first: ${unknown[0].slice(0, 40)}`);
  return finish("ffm", flight, lines, warnings);
}

/* ---------- Excel manifest rows ---------- */
/* The header row is found by its AWB column; other columns by name. A ULD can be its own column, or a group row
 * (a ULD number alone on a row) above its AWBs, as printed manifests do. */
const COLS: [keyof typeof COLRE, RegExp][] = [];
const COLRE = {
  awb: /\b(awb|air ?waybill|mawb)\b/i,
  uld: /\b(uld|unit|container|pallet|uld ?no)\b/i,
  pcs: /\b(pcs|pieces|pce|no\.? ?of ?p(ie)?c(e)?s?)\b/i,
  wt: /\b(weight|wgt|wt|gross|kg)\b/i,
  shc: /\b(shc|special ?handling|sph)\b/i,
  dst: /\b(dest|destination|dst|to)\b/i,
  org: /\b(orig|origin|from)\b/i,
  nat: /\b(goods|nature|description|commodity|contents)\b/i,
  vol: /\b(vol|volume|m3|cbm)\b/i,
};
for (const k of Object.keys(COLRE) as (keyof typeof COLRE)[]) COLS.push([k, COLRE[k]]);

export function parseManifestRows(rows: unknown[][]): ImportResult {
  const warnings: string[] = [];
  const cell = (r: unknown[], i: number) => (i >= 0 ? String(r[i] ?? "").trim() : "");
  const hi = rows.findIndex((r) => Array.isArray(r) && r.some((c) => COLRE.awb.test(String(c ?? ""))));
  if (hi < 0) throw new Error("no header row with an AWB column");
  const head = rows[hi].map((c) => String(c ?? ""));
  const col: Record<string, number> = {};
  for (const [k, re] of COLS) col[k] = head.findIndex((h, i) => re.test(h) && !Object.values(col).includes(i));
  if (col.pcs < 0 || col.wt < 0) throw new Error("the header needs pieces and weight columns");
  /* printed manifests (CargoSpot "Manifest per ULD" to Excel) use merged cells: a value can sit up to two columns
     left of its header, so the nearest filled cell is read */
  const near = (r: unknown[], i: number, skip: number[] = []) => {
    if (i < 0) return "";
    for (const j of [i, i - 1, i - 2, i + 1]) if (j > col.awb && !skip.includes(j) && !Object.entries(col).some(([k, c]) => c === j && c !== i && k !== "awb") && cell(r, j)) return cell(r, j);
    return "";
  };
  const num = (v: string) => Number(v.replace(/,(?=\d{3}\b)/g, "").replace(",", ".").replace(/[^\d.]/g, ""));
  /* flight from the page header: "Flight No./Date:", carrier, number, date; "Registration:"; "Point of Loading:" */
  let flight: Flight | null = null;
  const label = (re: RegExp) => {
    for (const r of rows.slice(0, hi)) {
      if (!Array.isArray(r)) continue;
      const i = r.findIndex((c) => re.test(String(c ?? "")));
      if (i >= 0) return r.slice(i + 1).map((c) => String(c ?? "").trim()).filter(Boolean);
    }
    return [];
  };
  const fn = label(/flight\s*no/i);
  if (fn.length >= 2 && /^[A-Z0-9]{2}$/i.test(fn[0])) flight = { no: (fn[0] + fn[1]).toUpperCase(), date: fn[2] || "", org: (label(/point of loading/i)[0] || "").toUpperCase().slice(0, 3), reg: (label(/registration/i)[0] || "").toUpperCase() };
  const lines: CargoLine[] = [];
  let uld = "BULK", skipped = 0;
  for (const r of rows.slice(hi + 1)) {
    if (!Array.isArray(r)) continue;
    const awb = normAwb(cell(r, col.awb));
    if (!awb) {
      const u = r.map((c) => String(c ?? "").trim().toUpperCase()).find((c) => uldTypeOf(c) && c !== "");
      const filled = r.map((c) => String(c ?? "").trim()).filter(Boolean);
      if (u) uld = uldTypeOf(u) === "BULK" ? "BULK" : u.replace(/\s+/g, "");
      /* a text line under an AWB line is the rest of its goods description */
      else if (lines.length && filled.length === 1 && !/\d/.test(filled[0]) && !/^total/i.test(filled[0])) lines[lines.length - 1].nat = (lines[lines.length - 1].nat + " · " + filled[0]).slice(0, 80);
      else if (r.some((c) => String(c ?? "").trim()) && !/^(total|page|date prepared|air waybill)/i.test(String(r.find((c) => String(c ?? "").trim()) ?? "").trim())) skipped++;
      continue;
    }
    /* pieces may read "200 / 3,500": pieces on this ULD of the AWB's total */
    const pv = near(r, col.pcs), pm = pv.match(/^([\d,]+)\s*(?:\/\s*([\d,]+))?$/);
    const pcs = pm ? num(pm[1]) : num(pv), wt = num(near(r, col.wt));
    if (!(pcs > 0) || !(wt > 0)) { warnings.push(`${awb}: pieces or weight missing, line not read`); continue; }
    const id = col.uld >= 0 && cell(r, col.uld) ? cell(r, col.uld).toUpperCase().replace(/\s+/g, "") : uld;
    const cells = r.map((c) => String(c ?? "").trim().toUpperCase());
    /* no SHC column: a cell of 3-letter codes only ("PEF PER EAP"); no origin/destination columns: "XHQ-XAA" */
    const shcCell = col.shc >= 0 ? cell(r, col.shc).toUpperCase() : cells.find((c, i) => i !== col.nat && /^[A-Z]{3}(\s+[A-Z]{3})+$/.test(c)) || "";
    const shc = shcCell.split(/[^A-Z]+/).filter((c) => c.length === 3);
    const od = cells.find((c) => /^[A-Z]{3}-[A-Z]{3}$/.test(c)) || "";
    const vol = Number(cell(r, col.vol).replace(",", "."));
    const line: CargoLine = { awb, org: (cell(r, col.org) || od.slice(0, 3)).toUpperCase().slice(0, 3), dst: (cell(r, col.dst) || od.slice(4)).toUpperCase().slice(0, 3), pcs, wt: round(wt), nat: near(r, col.nat).slice(0, 60), shc, dg: dgOf(shc), uld: uldTypeOf(id) === "BULK" ? "BULK" : id, uldType: uldTypeOf(id), sizes: [] };
    if (pm && pm[2] && num(pm[2]) !== pcs) line.totalPcs = num(pm[2]);
    if (vol > 0) line.m3 = vol;
    if (!awbCheckOk(awb)) warnings.push(`${awb}: check digit does not match`);
    lines.push(line);
  }
  if (skipped) warnings.push(`${skipped} row${skipped > 1 ? "s" : ""} without an AWB or ULD number skipped`);
  return finish("manifest-rows", flight, lines, warnings);
}

/* ---------- DIM text ---------- */
/** "000-12345675 2x120x80x90, 1 x 60x40x40" (pieces x L x W x H cm), one AWB per line; inches with "in". */
export function parseDims(text: string): Map<string, Size[]> {
  const out = new Map<string, Size[]>();
  for (const s of String(text ?? "").split(/\r?\n/)) {
    const am = s.match(/\d{3}\s*-?\s*\d{8}/), awb = normAwb(am ? am[0] : "");
    if (!am || !awb) continue;
    const rest = s.slice((am.index || 0) + am[0].length), k = /\b(in|inch|inches|inh)\b/i.test(rest) ? 2.54 : 1, list = out.get(awb) || [];
    for (const m of rest.matchAll(/(\d+)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/gi))
      list.push({ pcs: Number(m[1]), l: Math.round(Number(m[2]) * k), w: Math.round(Number(m[3]) * k), h: Math.round(Number(m[4]) * k) });
    list.push(...sizesFrom(rest.toUpperCase()));
    if (list.length) out.set(awb, list);
  }
  return out;
}

/** Adds piece sizes to the lines of each AWB. Sizes of an AWB split over ULDs are not shared out by guesswork:
 * each line gets the AWB's size list when there is one size, otherwise a warning to confirm. */
export function applyDims(r: ImportResult, dims: Map<string, Size[]>): ImportResult {
  for (const l of r.lines) {
    const d = dims.get(l.awb);
    if (!d || l.sizes.length) continue;
    const kinds = new Set(d.map((s) => `${s.l}x${s.w}x${s.h}`));
    if (kinds.size === 1) l.sizes = [{ ...d[0], pcs: l.pcs }];
    else if (r.lines.filter((x) => x.awb === l.awb).length === 1) l.sizes = d.map((s) => ({ ...s }));
    else r.warnings.push(`${l.awb}: several piece sizes and the AWB is on more than one ULD: confirm which pieces are on ${l.uld}`);
  }
  return finish(r.source, r.flight, r.lines, r.warnings);
}

const SIZE_WARN = /: sizes cover \d+ of \d+ pieces$|no piece dimensions: add them/;
function finish(source: ImportResult["source"], flight: Flight | null, lines: CargoLine[], warnings: string[]): ImportResult {
  /* size warnings are worked out again from the lines (they change when DIM text is added) */
  const w = [...new Set(warnings)].filter((x) => !SIZE_WARN.test(x));
  for (const l of lines) {
    const n = l.sizes.reduce((t, s) => t + s.pcs, 0);
    if (l.sizes.length && n !== l.pcs) w.push(`${l.awb}${l.uld !== "BULK" ? ` on ${l.uld}` : ""}: sizes cover ${n} of ${l.pcs} pieces`);
  }
  const noSize = lines.filter((l) => !l.sizes.length);
  if (noSize.length) w.push(`${noSize.length} line${noSize.length > 1 ? "s have" : " has"} no piece dimensions: add them (CargoSpot Full AWB > DIM) before building ULDs; AdeyIQ does not guess sizes`);
  return summarise(source, flight, lines, [...new Set(w)]);
}

/* ---------- AdeyIQ builder rows ---------- */
/** Rows for the builder's file import (AWB, Goods, Pieces, Weight, L, W, H, SHC, DG, Origin, Destination, ULD):
 * one row per size. Lines without sizes are left out and listed in the result's warnings. */
export function toBuilderRows(r: ImportResult): string[][] {
  const rows = [["AWB", "Goods", "Pieces", "Weight kg", "L", "W", "H", "SHC", "DG", "Origin", "Destination", "ULD"]];
  for (const l of r.lines) {
    const n = l.sizes.reduce((t, s) => t + s.pcs, 0);
    if (!l.sizes.length || n !== l.pcs) continue;
    for (const s of l.sizes) rows.push([l.awb, l.nat, String(s.pcs), String(round((l.wt * s.pcs) / l.pcs)), String(s.l), String(s.w), String(s.h), l.shc.join(" "), l.dg, l.org, l.dst, l.uld === "BULK" ? "" : l.uld]);
  }
  return rows;
}
