import test from "node:test";
import assert from "node:assert/strict";
import { isValidDragDiagnostic } from "../electron/drag-diagnostics.cjs";
function validRecord() {
  const rect = { x: 0, y: 0, width: 240, height: 260, top: 0, right: 240, bottom: 260, left: 0 };
  return {
    dragId: "drag-1730000000000-1", event: "before-move",
    renderer: {
      timestamp: 42.5, viewport: { width: 240, height: 260 }, devicePixelRatio: 1.5,
      containerRect: { ...rect }, imageRect: { ...rect },
      naturalImage: { width: 512, height: 512 }, computedTransform: "none"
    },
    pointer: { clientX: 40, clientY: 50, movementX: 5, movementY: -2 }
  };
}
test("accepts a bounded, correlated renderer diagnostic record", () => {
  assert.equal(isValidDragDiagnostic(validRecord()), true);
});
test("rejects malformed, unexpected, or oversized diagnostic payloads", () => {
  const invalid = [
    null, [], { ...validRecord(), unexpected: true },
    { ...validRecord(), dragId: "../../outside" }, { ...validRecord(), event: "arbitrary-command" },
    { ...validRecord(), renderer: { ...validRecord().renderer, devicePixelRatio: Infinity } },
    { ...validRecord(), renderer: { ...validRecord().renderer, computedTransform: "x".repeat(129) } },
    { ...validRecord(), pointer: { ...validRecord().pointer, clientX: NaN } },
    { ...validRecord(), renderer: { ...validRecord().renderer, imageRect: { x: 0 } } }
  ];
  for (const request of invalid) assert.equal(isValidDragDiagnostic(request), false);
});
