import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { aiMetamodelAttributeSchema, aiMetamodelRequestSchema, aiProposalLimits } from "@shared/ai-metamodel";
import { GeminiMetamodelError, proposeMetamodel } from "./gemini-metamodel";

/** Answers every call to Gemini with `answer`, and returns the bodies that were sent. */
function mockGemini(t: TestContext, answer: () => Response) {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-server-key";
  t.after(() => {
    if (previousKey) process.env.GEMINI_API_KEY = previousKey;
    else delete process.env.GEMINI_API_KEY;
  });
  const sent: any[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return answer();
  });
  return sent;
}

const answerWith = (proposal: unknown, finishReason = "STOP") => () =>
  new Response(JSON.stringify({ candidates: [{ finishReason, content: { parts: [{ text: typeof proposal === "string" ? proposal : JSON.stringify(proposal) }] } }] }));
const request = (vocabulary: object) =>
  aiMetamodelRequestSchema.parse({ prompt: "Add a sensor", currentModel: { nodes: [], edges: [] }, ...vocabulary });
const saying = (status: number, text: RegExp) => (error: unknown) =>
  error instanceof GeminiMetamodelError && error.status === status && text.test(error.message);

test("Gemini is offered exactly the kinds and relationships the metamodel has switched on", async (t) => {
  const sent = mockGemini(t, answerWith({ summary: "ok", nodes: [], edges: [] }));
  await proposeMetamodel(request({ allowedNodeKinds: ["object", "event"], allowedRelationTypes: ["association"] }));
  const { properties } = sent[0].generationConfig.responseSchema;
  assert.deepEqual(properties.nodes.items.properties.kind.enum, ["object", "event"]);
  assert.deepEqual(properties.edges.items.properties.relation.enum, ["association"]);
  assert.deepEqual(properties.nodes.items.properties.attributes.items.properties.type.enum, aiMetamodelAttributeSchema.shape.type.options);
  assert.deepEqual([properties.nodes.maxItems, properties.edges.maxItems], [aiProposalLimits.nodes, aiProposalLimits.edges]);
});

test("a metamodel that offers no kind of relationship can still be given elements", async (t) => {
  // Every kind of relationship can be unticked in the project's Edit dialog; the request was then refused.
  const sent = mockGemini(t, answerWith({ summary: "ok", nodes: [] }));
  const proposal = await proposeMetamodel(request({ allowedRelationTypes: [] }));
  assert.deepEqual(proposal.edges, []);
  const schema = sent[0].generationConfig.responseSchema;
  assert.equal("edges" in schema.properties, false);
  assert.deepEqual(schema.required, ["summary", "nodes"]);
});

test("a wrong key is named, although Gemini answers it with 400", async (t) => {
  mockGemini(t, () => new Response(JSON.stringify({ error: { code: 400, details: [{ reason: "API_KEY_INVALID" }] } }), { status: 400 }));
  await assert.rejects(proposeMetamodel(request({})), saying(503, /rejected the configured API key/));
});

test("another bad request is not blamed on the key", async (t) => {
  mockGemini(t, () => new Response("{}", { status: 400 }));
  await assert.rejects(proposeMetamodel(request({})), saying(502, /\(400\)/));
});

test("a proposal that was cut off says so", async (t) => {
  mockGemini(t, answerWith('{"summary": "A large mod', "MAX_TOKENS"));
  await assert.rejects(proposeMetamodel(request({})), saying(502, /too long/));
});
