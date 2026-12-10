import { deliveryKey, explainSharing } from "../topology/closure.js";

export function planRelease(catalog, review, selected) {
  const chosen = [...new Set(selected)];
  const refused = [];
  const entries = new Set();
  const deliveries = new Map();
  const roots = [];
  const allocations = [];
  let bytes = 0;
  for (const id of chosen) {
    const assessment = review.roots.get(id);
    if (!assessment) {
      refused.push({ root: id, key: "root", code: "unknown-root" });
      continue;
    }
    const { closure, trace } = assessment;
    if (!closure.ready) {
      for (const visit of closure.failures) {
        for (const reason of visit.reasons) {
          refused.push({
            root: id,
            key: visit.key,
            target: visit.target,
            code: reason.code
          });
        }
      }
      continue;
    }
    const newEntries = [];
    const newPayloads = [];
    let additionalBytes = 0;
    for (const position of closure.entries) {
      if (!entries.has(position)) {
        entries.add(position);
        newEntries.push(position);
      }
      const check = catalog.inspections[position];
      if (check.payloadPosition === null) {
        continue;
      }
      const key = deliveryKey(check.payloadPosition, check.region);
      if (deliveries.has(key)) {
        continue;
      }
      deliveries.set(key, {
        position: check.payloadPosition,
        region: check.region,
        bytes: check.measured
      });
      newPayloads.push(check.payloadPosition);
      additionalBytes += check.measured;
    }
    bytes += additionalBytes;
    allocations.push({
      id,
      newEntries,
      newPayloads,
      additionalBytes,
      wholeBytes: closure.byteLength
    });
    roots.push(trace.root.id);
  }
  const delivered = [...deliveries.values()];
  return {
    ready: chosen.length > 0 && !refused.length,
    chosen,
    roots,
    refused,
    entries: [...entries].sort((a, b) => a - b),
    deliveries: delivered,
    payloads: [...new Set(delivered.map(item => item.position))].sort((a, b) => a - b),
    bytes,
    allocations,
    sharing: explainSharing(catalog, review.roots, chosen)
  };
}

export function packingRows(catalog, plan) {
  const included = new Set(plan.payloads);
  const inventory = catalog.payloadInventory();
  return inventory.map(item => {
    const owners = item.owners.map(position => catalog.inspections[position]);
    const approved = owners.find(check => !check.issues.length);
    const loadedBy = plan.allocations.find(row => row.newPayloads.includes(item.position));
    let disposition = "outside selection";
    if (item.state === "ambiguous" || item.state === "isolated") {
      disposition = "isolated";
    } else if (!item.owners.length) {
      disposition = "unclaimed";
    } else if (included.has(item.position)) {
      disposition = plan.ready ? "packed" : "pending";
    }
    return {
      ...item,
      ownerNames: owners.map(owner => owner.id ?? "#" + (owner.position + 1)),
      measured: approved?.measured ?? null,
      loadedBy: loadedBy?.id ?? null,
      disposition
    };
  });
}
