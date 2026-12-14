import assert from "node:assert/strict";
import test from "node:test";
import { cleanMetadata, metadataText } from "./attribute-metadata";

test("metadata is stored trimmed, without empty entries, each key once (#54)", () => {
  assert.deepEqual(
    cleanMetadata([
      { key: " Source ", value: " Ørsted annual report 2023, p. 12 " },
      { key: "Author", value: "" },
      { key: "", value: "orphan" },
      { key: "source", value: "a second source" },
      { key: "Confidence", value: "assumed" },
      "junk",
      null,
    ]),
    [
      { key: "Source", value: "Ørsted annual report 2023, p. 12" },
      { key: "Confidence", value: "assumed" },
    ],
  );
  assert.deepEqual(cleanMetadata(undefined), []);
  assert.deepEqual(cleanMetadata({ Source: "x" }), []);
  assert.equal(metadataText([{ key: "Source", value: "DEA" }, { key: "Author", value: "DH" }]), "Source: DEA · Author: DH");
});
