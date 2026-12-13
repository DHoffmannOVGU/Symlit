import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_PROJECT_SYMBOLS,
  MAX_SVG_LENGTH,
  projectSymbolsSchema,
  readProjectSymbols,
  symbolDataUrl,
  symbolIconName,
  symbolIdOf,
} from "./symbols";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>';
// A 1 x 1 PNG.
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const tank = { id: "tank01", name: "Tank", kind: "svg" as const, data: svg, followColour: true };

test("an element refers to a symbol as custom:<id>; other icon names are not symbols", () => {
  assert.equal(symbolIconName("tank01"), "custom:tank01");
  assert.equal(symbolIdOf("custom:tank01"), "tank01");
  assert.equal(symbolIdOf("Factory"), null);
  assert.equal(symbolIdOf(undefined), null);
});

test("SVG and PNG symbols are accepted; anything else is refused with a reason", () => {
  assert.ok(projectSymbolsSchema.safeParse([tank, { id: "logo1", name: "Logo", kind: "png", data: png }]).success);
  const refused = (symbol: unknown) => {
    const result = projectSymbolsSchema.safeParse([symbol]);
    assert.equal(result.success, false);
    return result.success ? "" : result.error.errors[0].message;
  };
  assert.match(refused({ ...tank, data: "<html></html>" }), /not an SVG/);
  assert.match(refused({ ...tank, data: svg + " ".repeat(MAX_SVG_LENGTH) }), /at most 20 kB/);
  assert.match(refused({ ...tank, kind: "png" }), /not a PNG/);
  assert.match(refused({ ...tank, name: "  " }), /needs a name/);
  refused({ ...tank, id: "../x" });
  assert.equal(projectSymbolsSchema.safeParse([tank, tank]).success, false, "ids are unique");
  const many = Array.from({ length: MAX_PROJECT_SYMBOLS + 1 }, (_, index) => ({ ...tank, id: `tank${index}` }));
  assert.equal(projectSymbolsSchema.safeParse(many).success, false);
});

test("reading a file keeps the usable symbols and drops the rest", () => {
  assert.deepEqual(readProjectSymbols(undefined), []);
  assert.deepEqual(readProjectSymbols("nope"), []);
  assert.deepEqual(readProjectSymbols([tank, { id: "bad" }, tank, { id: "logo1", name: "Logo", kind: "png", data: png }]), [
    tank,
    { id: "logo1", name: "Logo", kind: "png", data: png, followColour: false },
  ]);
});

test("a symbol's data URL holds the image", () => {
  assert.equal(symbolDataUrl({ kind: "png", data: png }), `data:image/png;base64,${png}`);
  const url = symbolDataUrl(tank);
  assert.ok(url.startsWith("data:image/svg+xml;charset=utf-8,"));
  assert.equal(decodeURIComponent(url.split(",")[1]), svg);
  assert.doesNotMatch(url, /["\\\n]/, "safe inside a quoted CSS url()");
});
