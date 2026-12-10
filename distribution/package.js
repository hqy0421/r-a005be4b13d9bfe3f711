import { inspectEnvelope } from "../intake/envelope.js";
import { cropRaster } from "../intake/raster.js";
import { deliveryKey } from "../topology/closure.js";
import { planRelease } from "./plan.js";

function copyRows(rows, positions) {
  return positions.map(position => structuredClone(rows[position]));
}

function compareRegion(left, right) {
  return (left.y - right.y) || (left.x - right.x) ||
    (left.height - right.height) || (left.width - right.width);
}

function cropName(base, region, used) {
  const suffix = ".crop-" + region.x + "-" + region.y + "-" + region.width + "x" + region.height;
  let candidate = base.slice(0, 48 - suffix.length) + suffix;
  let attempt = 1;
  while (used.has(candidate)) {
    attempt += 1;
    const tail = "-" + attempt;
    candidate = base.slice(0, 48 - suffix.length - tail.length) + suffix + tail;
  }
  used.add(candidate);
  return candidate;
}

function packPayloads(source, deliveries) {
  const ordered = [...deliveries].sort((left, right) =>
    left.position - right.position ||
    (left.region ? 1 : 0) - (right.region ? 1 : 0) ||
    (left.region && right.region ? compareRegion(left.region, right.region) : 0));
  const used = new Set(source.payloads.map(row => row.name));
  const names = new Map();
  const payloads = ordered.map(delivery => {
    const original = source.payloads[delivery.position];
    if (!delivery.region) {
      return structuredClone(original);
    }
    const name = cropName(original.name, delivery.region, used);
    names.set(deliveryKey(delivery.position, delivery.region), name);
    return {
      name,
      encoding: "raster",
      value: cropRaster(original.value, delivery.region)
    };
  });
  return { names, payloads };
}

export function assembleRelease(catalog, review, selection) {
  const plan = planRelease(catalog, review, selection);
  if (!plan.ready) {
    const first = plan.refused[0];
    const reason = first ? first.root + " / " + first.key + " / " + first.code : "empty selection";
    throw new Error("Packing stopped: " + reason);
  }
  const source = catalog.shipment;
  const packed = packPayloads(source, plan.deliveries);
  const entries = copyRows(source.entries, plan.entries);
  for (const [index, position] of plan.entries.entries()) {
    const check = catalog.inspections[position];
    if (!check.region) {
      continue;
    }
    entries[index].payload = packed.names.get(deliveryKey(check.payloadPosition, check.region));
    delete entries[index].region;
  }
  const bundle = {
    format: source.format,
    name: source.name,
    roots: plan.roots.map(id => structuredClone(catalog.root(id))),
    entries,
    payloads: packed.payloads
  };
  inspectEnvelope(bundle);
  return {
    format: "assetgate-release/1",
    manifest: {
      roots: plan.roots,
      entries: bundle.entries.map(row => row.id),
      payloads: bundle.payloads.map(row => row.name),
      decodedBytes: plan.bytes
    },
    bundle
  };
}

export function releaseText(release) {
  return JSON.stringify(release);
}

export function deliveryName(label) {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "");
  return (slug || "local-package") + ".release.json";
}
