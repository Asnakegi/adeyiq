# AdeyIQ API: connecting a cargo system (CargoSpot first)

AdeyIQ plans ULD build-up, loads and revenue. To do that without people retyping cargo, it needs the airline's cargo
data from its cargo management system. CargoSpot (CHAMP) is the first target because it is what our test airline uses.
This page says what data each module needs, where CargoSpot has it, how AdeyIQ can get it, and what is built.

Rules that hold for every connection:
- **Read only.** AdeyIQ never writes to CargoSpot. Plans go back as drafts for a person to enter and approve.
- **Advisory.** Limits in AdeyIQ are placeholders; any plan needs qualified operational approval.
- **The airline decides.** Cargo data belongs to the airline. Live connections need the airline's IT consent and,
  for CHAMP's APIs, a CHAMP agreement.
- **No guessing.** Missing data (for example piece dimensions) is reported, never invented.

## 1. What each module needs

| Module | Needs | Where CargoSpot has it (seen in the app, read only) | Electronic form |
|---|---|---|---|
| 1 Cargo Builder | AWB, pieces, weight, piece dimensions, SHC/DG, destination | Export Manifest (AWB per ULD or BULK); Full AWB > DIM (sizes) | FFM (manifest), FWB (AWB with DIM lines) |
| 1 Builder: aircraft and ULDs | ULD types, contours, tare, max gross; aircraft positions | Master Data > ULD Types, ULD Type Config, ULD Contour Group, Aircraft Type | not seen as a message; CHAMP ULD API (partner) |
| 1 Builder: actual build to learn from | ULD number per AWB, ULD type, what flew | Export Manifest; Reports > Flight Summary Loose & BUP; Manifest by AWB | FFM, UCM |
| 2 Revenue | rate or charge per AWB, booked vs flown | Booking, Full AWB charges; Reports > Booked v/s Actual | FWB (rates), booking API (partner) |
| Hub plan | ready time at hub, onward flight | Transfer Monitoring; Import Flight Check-In | FFM of the inbound flight, FSU status |
| 3 Capacity marketplace | space left per flight | Flight Utilization (master data), flight lists | booking API (partner) |

Verified: the screens and reports listed were seen in CargoSpot menus (20 Dec 2026). On 21 Dec 2026 both readers
were checked on one real departed 777F flight (43 lines, 37 ULDs plus bulk), read only and kept on the owner's
computer: the FFM and the Excel export gave the same AWB, ULD, pieces, weight and SHC on every line, and the same
totals as CargoSpot's departure record. Not verified: the content of CHAMP's partner APIs (behind registration).

Where to find them in CargoSpot (read only):
- **FFM:** Export Manifest > query the flight (F7, OK) > Show Messages > the FFM record. The text can be copied.
- **Excel manifest:** Export Manifest > the flight > Prints > Manifest per ULD > Excel (an `.xls` file). Shipper and
  consignee are left off. Its layout: page header with flight, registration and point of loading; a header row
  (AIR WAYBILL, PIECES, WEIGHT, NATURE OF GOODS, OFFICIAL USE); a row per ULD number (or BULK) above its AWB rows;
  pieces as "200 / 3,500" for a split AWB; SHC codes under OFFICIAL USE; route as "ORG-DST" (e.g. "XHQ-XAA"); a Total row per ULD.
  Merged cells put values up to two columns left of their header; the reader allows for that.
- Neither has piece dimensions: they come from Full AWB > DIM (or FWB DIM lines).

## 2. Ways to connect, easiest first

1. **Files, today, no IT work.** Export Manifest > Prints > Excel, plus the DIM list per AWB. Upload to AdeyIQ.
2. **Messages, small IT work.** The airline's message system copies FFM (and FWB for dimensions) to AdeyIQ's API.
   FFM/FWB are IATA Cargo-IMP standards, so this also works for airlines on other cargo systems.
3. **CHAMP Cargospot APIs, partner work.** CHAMP publishes REST APIs (bookings, AWB, ULD search and more) on its
   developer portal, developer.champ.aero, under an API partner program. Needs the airline's consent and a CHAMP
   agreement; then AdeyIQ can read bookings, AWBs with dimensions and ULD data directly.
   The public catalogue (seen 21 Dec 2026, about 35 APIs) has no manifest (FFM) read API, so FFM stays the source
   for what is on which ULD. The ones AdeyIQ would use, read only:

   | CHAMP API (catalogue name) | What it gives | AdeyIQ use |
   |---|---|---|
   | Cargospot Manage Bookings V2 (retrieve) | bookings per flight | cargo to plan before acceptance (Module 1), rates (Module 2) |
   | Cargospot Publish Bookings (outbound) | booking updates as they happen | keep a plan current without polling |
   | Cargospot Get Flight Capacity | capacity and allotments per flight | space still sellable (Module 2), offers (Module 3) |
   | Cargospot Search Unit Load Devices | ULDs available in Cargospot | ULD stock for the build |
   | Cargospot Operational Flight APIs | flight / transport means details | aircraft type and registration per flight |
   | Cargospot Track & Trace | status per AWB | ready time at the hub (hub plan) |

   The catalogue also has write APIs (acceptance, Update Dimension Details, Scale Weight, Update ULD Acceptance
   Details). AdeyIQ does not use them: it never writes to CargoSpot. Joining the developer portal is free; the
   Partner Program has a small yearly fee (CHAMP's page).
4. **IATA ONE Record (data model 3.x).** The industry's API standard (pieces, ULDs via UnitComposition). Later, as
   airlines and CHAMP expose it.

## 3. AdeyIQ API v1

Base: `https://adeyiq.vercel.app/api/v1`. `GET /api/v1` lists the endpoints and their status.

### Available: `POST /api/v1/cargo/import`
Reads cargo and returns AdeyIQ cargo lines. Stateless: the request is not stored or logged. 512 KB max,
30 requests per minute per client.

- `text/plain` body: an FFM message.
- `application/json` body:
  - `{ "format": "ffm", "text": "FFM/8\n…", "dims": "…" }`
  - `{ "format": "manifest-rows", "rows": [["AWB","Pcs","Weight",…], …], "dims": "…" }`: the Excel manifest as rows.
  - `dims` (optional): one AWB per line, `000-12345675 2x120x80x90, 1x60x40x40` (pieces × L × W × H cm; `in` for inches).

Reply 200:
```json
{ "ok": true, "apiVersion": "1",
  "result": { "source": "ffm", "flight": { "no": "AD801", "date": "22DEC", "org": "XHQ", "reg": "ADIQ1" },
    "lines": [{ "awb": "000-10000001", "org": "XHQ", "dst": "XAA", "pcs": 10, "wt": 1000, "m3": 4.2,
                "nat": "MACHINE PARTS", "shc": ["SPX"], "dg": "", "uld": "PMC10001AD", "uldType": "PMC",
                "sizes": [{ "pcs": 10, "l": 120, "w": 80, "h": 90 }] }],
    "ulds": [{ "id": "PMC10001AD", "type": "PMC", "dst": "XAA", "awbs": 2, "pcs": 14, "kg": 1400 }],
    "totals": { "awbs": 4, "lines": 5, "pcs": 20, "kg": 1739.9, "ulds": 2, "bulkKg": 90, "withSizes": 1 },
    "warnings": ["4 lines have no piece dimensions: …"] },
  "builderRows": [["AWB","Goods","Pieces","Weight kg","L","W","H","SHC","DG","Origin","Destination","ULD"], …] }
```
Errors: 400 unreadable (short reason), 413 too large, 415 other content type, 429 too many requests.

What it reads from FFM: flight line, unloading points, `ULD/` lines (and bulk), consignment lines (pieces, K or L
weight, MC volume, T total pieces of a split AWB, goods), SHC lines (DG SHC codes give the DG class used for
segregation, e.g. RFL → 3, ROX → 5.1), `DIM` lines in cm or inches. OCI/OSI lines are skipped. AWB check digits are
checked. `builderRows` holds only lines with complete sizes, ready for the builder's file import.

Example: `curl -H "Content-Type: text/plain" --data-binary @manifest.ffm https://adeyiq.vercel.app/api/v1/cargo/import`

### Planned
| Endpoint | Module | What it does | Needs first |
|---|---|---|---|
| `POST /api/v1/plan` | 1 | Cargo lines + aircraft → ULDs, positions, balance check, offloads with reasons | Move the engine out of build.html into a shared module the server can run |
| `POST /api/v1/compare` | 1 (learn) | Actual manifest (FFM) vs AdeyIQ plan → ULD count, mix, utilisation, verdict | `/plan` |
| `POST /api/v1/plan/export` | 1 | Plan as a draft UCM/FFM-style text for load control to check and enter | `/plan`; never sent to CargoSpot by AdeyIQ |
| `POST /api/v1/revenue` | 2 | Revenue per flight, left behind, space still sellable | `/plan`; rates in the cargo lines |
| `GET/POST /api/v1/capacity` | 3 | Open capacity offers and bids | Accounts and storage (see 4) |
| `GET /api/v1/reference/ulds` | all | The airline's own ULD types, contours, tare, max gross (from CargoSpot master data) instead of placeholders | An airline's file or the CHAMP ULD API |

## 4. Security and what changes when data is stored
- v1 import stores nothing, so it needs no account. It is rate limited and size limited.
- Anything that stores airline data (Module 3 offers, saved plans, an airline's ULD tables) needs per-airline API
  keys, storage with access control, a retention period and an update to the privacy notice before it goes live.
- Server-to-server calls (an airline's message system) are expected to come without a browser Origin; browsers on
  other sites cannot read the replies (no CORS headers are sent).

## 5. What the owner needs to do
1. Done 21 Dec 2026: one real FFM and one Excel manifest were read and checked (kept local, never committed).
2. Ask the airline's cargo IT whether FFM/FWB copies can be sent to an address or endpoint AdeyIQ reads.
3. Register on **developer.champ.aero** (free; the account is the owner's own: name, email, company, password,
   CHAMP's terms) and ask about the API partner program, with the airline's agreement.
4. Decide on accounts and storage before Module 3 or saved plans.
