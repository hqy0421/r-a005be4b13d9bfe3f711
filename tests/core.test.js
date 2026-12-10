import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Catalog } from "../topology/catalog.js";
import { LIMITS } from "../intake/envelope.js";
import { textInspection, textPage } from "../intake/text.js";
import { rasterInspection, rasterPixels } from "../intake/raster.js";
import { receiveRelease } from "../distribution/receipt.js";
import { ReceivingDesk } from "../workbench/desk.js";
import { traceWindow } from "../review/reader.js";
import { regionDocument } from "./region-fixture.js";

const example = readFileSync(new URL("../samples/lakeside.json", import.meta.url), "utf8");
const newDocument = () => JSON.parse(example);
const open = (document = newDocument()) => {
  const desk = new ReceivingDesk(() => new Date("2026-12-08T12:00:00Z"));
  desk.open(JSON.stringify(document));
  return desk;
};

test("sample independently clears two doors and isolates two reasons", () => {
  const desk = open();
  assert.equal(desk.summary().readyCount, 2);
  assert.deepEqual(desk.incidents().map(item => item.code), ["missing-link", "byte-mismatch"]);
  assert.equal(desk.catalog.locate("wrong-size").check.content, null);
  assert.equal(desk.catalog.locate("welcome").check.content.value.includes("接待"), true);
});

test("envelope errors keep the open desk and its selection", () => {
  const desk = open();
  desk.select("notice", true);
  assert.throws(() => desk.open("{}"), { code: "format" });
  assert.throws(() => desk.open("部".repeat(LIMITS.documentBytes)), { code: "envelope-size" });
  assert.deepEqual([...desk.selection], ["notice"]);
  assert.equal(desk.catalog.shipment.name, "Lakeside displays");
});

test("duplicate entries never resolve even when both copy the same payload", () => {
  const data = newDocument();
  data.entries.push(structuredClone(data.entries.find(row => row.id === "caption")));
  const desk = open(data);
  assert.equal(desk.review.roots.get("notice").closure.ready, false);
  assert.deepEqual(desk.catalog.locate("caption").positions, [4, 8]);
  assert.deepEqual(desk.incidents().find(item => item.target === "caption").roots, ["pier", "notice"]);
});

test("ambiguous payload keys and mismatched kinds have distinct receiving reasons", () => {
  const data = newDocument();
  data.payloads.push(structuredClone(data.payloads[0]));
  data.payloads[2].encoding = "raster";
  const catalog = new Catalog(JSON.stringify(data));
  assert.equal(catalog.locate("welcome").check.issues[0].code, "payload-ambiguous");
  assert.equal(catalog.locate("caption").check.issues[0].code, "encoding");
});

test("UTF-8 byte measurement and page bounds use valid complete characters", () => {
  const value = "页\r\n松\n" + Array.from({ length: 15 }, (_, i) => String(i)).join("\n");
  const check = textInspection(value);
  assert.equal(check.bytes, new TextEncoder().encode(value).length);
  assert.deepEqual(textPage(check, -1, 2).lines, ["页", "松"]);
  assert.deepEqual(textPage(check, 800, 2).lines, ["14"]);
  assert.equal(textInspection("山".repeat(3000)).problem, "text-limit");
});

test("raster admission checks exact runs and decodes colors in reading order", () => {
  const { value } = newDocument().payloads[1];
  const checked = rasterInspection(value);
  assert.equal(checked.bytes, 48);
  assert.deepEqual(checked.frequencies, [3, 3, 6]);
  assert.deepEqual([...rasterPixels(checked).slice(0, 4)], [33, 76, 67, 255]);
  value.rows[1][1][1] = 1;
  assert.deepEqual(rasterInspection(value), { problem: "image-width", row: 2 });
});

test("shared routes are expanded by position while cycle detection follows ancestry", () => {
  const data = newDocument();
  data.entries[0].items.push("tile-group");
  const desk = open(data);
  const first = desk.review.roots.get("pier");
  assert.equal(first.closure.leaves, 5);
  assert.equal(first.closure.payloads.size, 3);
  assert.equal(first.closure.ready, true);
  data.entries[2].items.push("pier-sequence");
  const cyclic = open(data);
  const blocked = cyclic.review.roots.get("pier").closure;
  assert.deepEqual(blocked.failures.map(item => item.key), ["root.2.3", "root.3.3"]);
  assert.equal(blocked.ready, false);
});

test("trace filters retain contextual ancestors", () => {
  const desk = open();
  const assessment = desk.review.roots.get("draft");
  assert.deepEqual(traceWindow(assessment, "blocked", "absent").map(visit =>
    [visit.key, visit.contextOnly]), [["root", true], ["root.3", false]]);
  desk.setCursor("draft", "root.2");
  assert.equal(desk.reader().mode, "isolated");
  assert.throws(() => desk.setCursor("draft", "root.2.2"), /does not belong/u);
  assert.equal(desk.reader().id, "wrong-size");
});

test("a hold removes actual packing clearance for all dependent doors", () => {
  const desk = open();
  desk.select("pier", true);
  desk.select("notice", true);
  assert.equal(desk.plan().ready, true);
  desk.setCursor("pier", "root.2.2");
  desk.updateHold("tile-group", "Second reviewer requested");
  assert.equal(desk.cursor.key, "root");
  assert.equal(desk.plan().ready, false);
  assert.throws(() => desk.dispatch(), /manual-hold/u);
  assert.deepEqual(desk.journal.view("held").items[0].impacts, {
    lost: ["pier"], gained: [], unchangedBlocked: ["draft"]
  });
  desk.updateHold("tile-group", "", true);
  assert.equal(desk.plan().ready, true);
});

test("an unresolved chosen door stops the entire release", () => {
  const desk = open();
  desk.select("pier", true);
  desk.select("draft", true);
  assert.throws(() => desk.dispatch(), /Packing stopped: draft/u);
  assert.equal(desk.handover(), null);
  assert.equal(desk.packing().find(row => row.name === "welcome-copy").disposition, "pending");
});

test("the delivered bundle contains only reachable rows and counts shared bytes once", () => {
  const desk = open();
  desk.select("pier", true);
  desk.select("notice", true);
  const parent = desk.catalog.shipment;
  const expected = parent.entries.find(row => row.id === "caption").bytes;
  assert.equal(desk.plan().sharing[0].savedBytes, expected);
  const raw = JSON.parse(desk.dispatch());
  assert.deepEqual(raw.manifest.payloads, ["welcome-copy", "tile-pixels", "label-copy"]);
  assert.deepEqual(raw.manifest.entries, ["pier-sequence", "welcome", "tile-group", "tile", "caption"]);
  assert.equal(raw.manifest.decodedBytes, desk.handover().summary.bytes);
  assert.equal(parent.payloads.length, 6);
});

test("receiving checks actual membership and declared manifest separately", () => {
  const desk = open();
  desk.select("notice", true);
  const original = desk.dispatch();
  const changed = JSON.parse(original);
  changed.bundle.payloads.push({ name: "plain-spare", encoding: "utf8", value: "unclaimed" });
  assert.throws(() => receiveRelease(JSON.stringify(changed)), /unassigned payload/u);
  const inaccurate = JSON.parse(original);
  inaccurate.manifest.decodedBytes += 1;
  assert.throws(() => receiveRelease(JSON.stringify(inaccurate)), /Manifest byte count/u);
  assert.equal(desk.handover().summary.roots[0].id, "notice");
});

test("workspace replacement clears selection and holds and compares with the delivered snapshot", () => {
  const desk = open();
  desk.select("pier", true);
  desk.dispatch();
  desk.updateHold("tile", "Review color tile");
  assert.equal(desk.handover().comparison.roots[0].state, "blocked");
  const revised = newDocument();
  const label = revised.entries.find(entry => entry.id === "caption");
  label.title = "Revised pier label";
  desk.open(JSON.stringify(revised));
  assert.equal(desk.holds.reasons.size, 0);
  assert.equal(desk.selection.size, 0);
  assert.deepEqual(desk.handover().comparison.roots, [{ id: "pier", state: "changed", changed: ["caption"] }]);
});

test("the delivered reader uses its verified snapshot even after the source workspace changes", () => {
  const desk = open();
  desk.select("notice", true);
  desk.dispatch();
  const revised = newDocument();
  revised.payloads[2].value = "New dock";
  revised.entries[4].bytes = 8;
  desk.open(JSON.stringify(revised));
  assert.equal(desk.receiptReader.open().page.lines[0], "North pier");
  assert.throws(() => desk.receiptReader.go("pier", "root"), /not delivered/u);
  assert.equal(desk.receiptReader.selection.rootId, "notice");
});

test("work queue supports paging, search and a distinct payload disposition", () => {
  const desk = open();
  desk.inventory.size = 2;
  desk.inventory.set("kind", "text");
  desk.inventory.page = 10;
  const view = desk.inventory.result(desk.queue);
  assert.equal(view.page, 1);
  assert.equal(view.total, 4);
  desk.inventory.set("term", "draft byte-mismatch");
  assert.deepEqual(desk.inventory.result(desk.queue).items.map(row => row.id), ["wrong-size"]);
  assert.equal(desk.packing().find(row => row.name === "unclaimed-copy").disposition, "unclaimed");
});

test("packing a lent region delivers only the cropped piece", () => {
  const desk = open(regionDocument());
  assert.equal(desk.summary().readyCount, 2);
  assert.equal(desk.review.roots.get("left").closure.byteLength, 24);
  desk.select("left", true);
  const raw = JSON.parse(desk.dispatch());
  assert.deepEqual(raw.manifest.entries, ["left-door", "left-tile"]);
  assert.deepEqual(raw.manifest.payloads, ["tile-pixels.crop-0-0-2x3"]);
  assert.equal(raw.manifest.decodedBytes, 24);
  const entry = raw.bundle.entries.find(row => row.id === "left-tile");
  assert.equal(entry.payload, "tile-pixels.crop-0-0-2x3");
  assert.equal("region" in entry, false);
  const [payload] = raw.bundle.payloads;
  assert.equal(payload.value.width, 2);
  assert.equal(payload.value.height, 3);
  assert.deepEqual(payload.value.palette, ["#214c43", "#92ab9a"]);
  assert.deepEqual(payload.value.rows, [[[0, 2]], [[0, 1], [1, 1]], [[1, 2]]]);
  desk.receiptReader.go("left", "root.1");
  const reading = desk.receiptReader.open();
  assert.equal(reading.width, 2);
  assert.equal(reading.height, 3);
  assert.deepEqual([...reading.pixels], [
    33, 76, 67, 255, 33, 76, 67, 255,
    33, 76, 67, 255, 146, 171, 154, 255,
    146, 171, 154, 255, 146, 171, 154, 255
  ]);
  assert.equal(desk.catalog.shipment.payloads[0].value.width, 4);
  assert.deepEqual(desk.catalog.shipment.entries[1].region, { x: 0, y: 0, width: 2, height: 3 });
});

test("two positions lending different regions of one plate each read their own piece", () => {
  const desk = open(regionDocument());
  desk.select("left", true);
  desk.select("right", true);
  const raw = JSON.parse(desk.dispatch());
  assert.deepEqual(raw.manifest.payloads, ["tile-pixels.crop-0-0-2x3", "tile-pixels.crop-2-0-2x3"]);
  assert.equal(raw.manifest.decodedBytes, 48);
  assert.ok(raw.bundle.payloads.every(payload => payload.name !== "tile-pixels"));
  assert.equal(raw.bundle.entries.find(row => row.id === "right-tile").payload,
    "tile-pixels.crop-2-0-2x3");
  desk.receiptReader.go("left", "root.1");
  const left = desk.receiptReader.open();
  desk.receiptReader.go("right", "root.1");
  const right = desk.receiptReader.open();
  assert.deepEqual([...left.pixels.slice(0, 8)], [33, 76, 67, 255, 33, 76, 67, 255]);
  assert.deepEqual([...right.pixels.slice(0, 8)], [228, 200, 117, 255, 228, 200, 117, 255]);
  assert.deepEqual([...right.pixels.slice(8, 12)], [146, 171, 154, 255]);
  assert.equal(left.width, 2);
  assert.equal(right.width, 2);
  assert.deepEqual(right.palette.map(item => item.color), ["#e4c875", "#92ab9a"]);
});

test("a full lending and a cropped lending of one plate travel as separate payloads", () => {
  const data = regionDocument();
  data.roots.push({ id: "whole", title: "Whole plate", entry: "whole-door" });
  data.entries.push(
    { id: "whole-door", title: "Whole lending", kind: "index", items: ["whole-tile"] },
    { id: "whole-tile", title: "Whole tile", kind: "image", payload: "tile-pixels", bytes: 48 }
  );
  const desk = open(data);
  desk.select("left", true);
  desk.select("whole", true);
  const raw = JSON.parse(desk.dispatch());
  assert.deepEqual(raw.manifest.payloads, ["tile-pixels", "tile-pixels.crop-0-0-2x3"]);
  assert.equal(raw.manifest.decodedBytes, 72);
  assert.equal(raw.bundle.entries.find(row => row.id === "whole-tile").payload, "tile-pixels");
  desk.receiptReader.go("whole", "root.1");
  assert.equal(desk.receiptReader.open().width, 4);
  desk.receiptReader.go("left", "root.1");
  assert.equal(desk.receiptReader.open().width, 2);
});

test("a region crossing the plate edge isolates the entry and stops its door from packing", () => {
  const data = regionDocument();
  data.entries[1].region = { x: 3, y: 0, width: 2, height: 3 };
  const desk = open(data);
  const check = desk.catalog.locate("left-tile").check;
  assert.deepEqual(check.issues.map(item => item.code), ["region-outside"]);
  assert.equal(desk.review.roots.get("left").closure.ready, false);
  assert.equal(desk.review.roots.get("right").closure.ready, true);
  assert.deepEqual(desk.incidents().map(item => item.code), ["region-outside"]);
  desk.select("left", true);
  assert.equal(desk.plan().ready, false);
  assert.deepEqual(desk.plan().refused.map(item => item.code), ["region-outside"]);
  assert.throws(() => desk.dispatch(), /Packing stopped: left/u);
  const solo = open(regionDocument());
  solo.select("right", true);
  const raw = JSON.parse(solo.dispatch());
  assert.deepEqual(raw.manifest.payloads, ["tile-pixels.crop-2-0-2x3"]);
});

test("region declarations face intake validation", () => {
  const sized = regionDocument();
  sized.entries[1].bytes = 48;
  assert.deepEqual(open(sized).catalog.locate("left-tile").check.issues.map(item => item.code),
    ["byte-mismatch"]);
  const onText = newDocument();
  onText.entries[1].region = { x: 0, y: 0, width: 1, height: 1 };
  assert.deepEqual(open(onText).catalog.locate("welcome").check.issues.map(item => item.code),
    ["entry-field"]);
  const extra = regionDocument();
  extra.entries[1].region.label = "left";
  extra.entries[1].bytes = 48;
  assert.deepEqual(open(extra).catalog.locate("left-tile").check.issues.map(item => item.code),
    ["region-field"]);
  const broken = regionDocument();
  broken.entries[1].region = { x: 0, y: 0, width: 2.5, height: 3 };
  broken.entries[1].bytes = 48;
  assert.deepEqual(open(broken).catalog.locate("left-tile").check.issues.map(item => item.code),
    ["region-extent"]);
});

test("the delivered crop compares clean against the unchanged workspace", () => {
  const desk = open(regionDocument());
  desk.select("left", true);
  desk.dispatch();
  assert.deepEqual(desk.handover().comparison.roots, [{ id: "left", state: "matches", changed: [] }]);
  const revised = regionDocument();
  revised.entries[1].region = { x: 0, y: 0, width: 1, height: 3 };
  revised.entries[1].bytes = 12;
  desk.open(JSON.stringify(revised));
  assert.deepEqual(desk.handover().comparison.roots,
    [{ id: "left", state: "changed", changed: ["left-tile"] }]);
});

test("the source reader keeps the whole plate and notes the lent region", () => {
  const desk = open(regionDocument());
  desk.setCursor("left", "root.1");
  const reading = desk.reader();
  assert.equal(reading.width, 4);
  assert.equal(reading.measured, 24);
  assert.deepEqual(reading.region, { x: 0, y: 0, width: 2, height: 3 });
});
