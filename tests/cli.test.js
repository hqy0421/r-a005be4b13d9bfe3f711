import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../workbench/cli.js";
import { regionDocument } from "./region-fixture.js";

const sample = fileURLToPath(new URL("../samples/lakeside.json", import.meta.url));
const base = fileURLToPath(new URL("../.cache", import.meta.url));

test("CLI inspection and traces report the state of each real front door", async () => {
  const { code, document } = await runCli(["inspect", sample]);
  assert.equal(code, 0);
  assert.deepEqual(document.frontDoors.map(door => [door.id, door.ready]),
    [["pier", true], ["notice", true], ["draft", false]]);
  const trace = await runCli(["trace", sample, "draft"]);
  assert.equal(trace.code, 2);
  assert.deepEqual(trace.document.visits.filter(visit => visit.status === "blocked").map(visit => visit.key),
    ["root.2", "root.3"]);
});

test("CLI stops blocked packing, verifies a real file and protects an existing destination", async () => {
  await mkdir(base, { recursive: true });
  const folder = await mkdtemp(join(base, "native-"));
  const output = join(folder, "checked.json");
  try {
    const refused = await runCli(["pack", sample, output, "notice", "draft"]);
    assert.equal(refused.code, 2);
    await assert.rejects(readFile(output), { code: "ENOENT" });
    const packed = await runCli(["pack", sample, output, "notice"]);
    assert.equal(packed.code, 0);
    const read = await runCli(["verify", output, sample]);
    assert.deepEqual(read.document.comparison.roots, [{ id: "notice", state: "matches", changed: [] }]);
    await assert.rejects(runCli(["pack", sample, output, "pier"]), { code: "EEXIST" });
    assert.deepEqual(JSON.parse(await readFile(output, "utf8")).manifest.roots, ["notice"]);
  } finally {
    assert.ok(resolve(folder).startsWith(resolve(base) + sep));
    await rm(folder, { recursive: true, force: true });
  }
});

test("CLI packs only the lent region and refuses an out-of-bounds selection", async () => {
  await mkdir(base, { recursive: true });
  const folder = await mkdtemp(join(base, "region-"));
  try {
    const shipment = join(folder, "region.json");
    await writeFile(shipment, JSON.stringify(regionDocument()));
    const output = join(folder, "left.release.json");
    const packed = await runCli(["pack", shipment, output, "left"]);
    assert.equal(packed.code, 0);
    const delivery = JSON.parse(await readFile(output, "utf8"));
    assert.deepEqual(delivery.manifest.payloads, ["tile-pixels.crop-0-0-2x3"]);
    assert.equal(delivery.manifest.decodedBytes, 24);
    const verified = await runCli(["verify", output, shipment]);
    assert.deepEqual(verified.document.comparison.roots, [{ id: "left", state: "matches", changed: [] }]);
    const crossed = regionDocument();
    crossed.entries[1].region = { x: 3, y: 0, width: 2, height: 3 };
    await writeFile(shipment, JSON.stringify(crossed));
    const refused = await runCli(["pack", shipment, join(folder, "crossed.release.json"), "left"]);
    assert.equal(refused.code, 2);
    assert.deepEqual(refused.document.refused.map(item => item.code), ["region-outside"]);
    await assert.rejects(readFile(join(folder, "crossed.release.json")), { code: "ENOENT" });
  } finally {
    assert.ok(resolve(folder).startsWith(resolve(base) + sep));
    await rm(folder, { recursive: true, force: true });
  }
});
