import assert from "node:assert/strict";
import test from "node:test";
import { aiMetamodelAttributeSchema, aiMetamodelNodeKindEnum } from "@shared/ai-metamodel";
import { magicRelationTypeEnum } from "@shared/metamodel-setup";
import { proposeMetamodel } from "./gemini-metamodel";

test("Gemini is asked for exactly the kinds, attribute types and relationships the proposal schema accepts", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-server-key";
  let body: { generationConfig: { responseSchema: any } } | undefined;
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ summary: "ok", nodes: [], edges: [] }) }] } }] }), { status: 200 });
  };
  try {
    await proposeMetamodel({ prompt: "Add a sensor", messages: [], currentModel: { nodes: [], edges: [] }, allowedNodeKinds: [...aiMetamodelNodeKindEnum], allowedRelationTypes: [...magicRelationTypeEnum] });
    const schema = body!.generationConfig.responseSchema.properties;
    assert.deepEqual(schema.nodes.items.properties.kind.enum, [...aiMetamodelNodeKindEnum]);
    assert.deepEqual(schema.nodes.items.properties.attributes.items.properties.type.enum, aiMetamodelAttributeSchema.shape.type.options);
    assert.deepEqual(schema.edges.items.properties.relation.enum, [...magicRelationTypeEnum]);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey) process.env.GEMINI_API_KEY = previousKey;
    else delete process.env.GEMINI_API_KEY;
  }
});
