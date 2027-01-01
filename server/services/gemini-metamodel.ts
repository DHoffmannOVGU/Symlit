import { z } from "zod";
import {
  aiMetamodelAttributeSchema,
  aiMetamodelProposalSchema,
  aiProposalLimits,
  type AiMetamodelRequest,
  type AiMetamodelProposal,
} from "@shared/ai-metamodel";

/** The part of Gemini's generateContent response the assistant reads. */
const geminiResponseSchema = z.object({
  candidates: z
    .array(z.object({
      content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).optional() }).optional(),
      finishReason: z.string().optional(),
    }))
    .optional(),
});

export class GeminiMetamodelError extends Error {
  constructor(message: string, public readonly status = 502) {
    super(message);
  }
}

/**
 * Gemini's structured-output schema. It offers only the kinds and relationships
 * the metamodel has switched on, so Gemini cannot propose another one; without
 * any kind of relationship, it has no relationships to fill in.
 */
const responseSchemaFor = ({ allowedNodeKinds, allowedRelationTypes }: AiMetamodelRequest) => ({
  type: "OBJECT",
  properties: {
    summary: { type: "STRING", description: "A concise explanation of the proposed additions." },
    nodes: {
      type: "ARRAY",
      maxItems: aiProposalLimits.nodes,
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING", description: "Unique temporary id using letters, numbers, underscore or dash." },
          kind: { type: "STRING", enum: allowedNodeKinds },
          name: { type: "STRING" },
          description: { type: "STRING" },
          attributes: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                name: { type: "STRING" }, description: { type: "STRING" },
                type: { type: "STRING", enum: [...aiMetamodelAttributeSchema.shape.type.options] },
                unit: { type: "STRING" }, options: { type: "ARRAY", items: { type: "STRING" } },
              },
              required: ["name", "description", "type", "unit", "options"],
            },
          },
        },
        required: ["id", "kind", "name", "description", "attributes"],
      },
    },
    ...(allowedRelationTypes.length ? {
      edges: {
        type: "ARRAY",
        maxItems: aiProposalLimits.edges,
        items: {
          type: "OBJECT",
          properties: {
            source: { type: "STRING" }, target: { type: "STRING" },
            relation: { type: "STRING", enum: allowedRelationTypes },
            label: { type: "STRING" }, description: { type: "STRING" },
          },
          required: ["source", "target", "relation", "label", "description"],
        },
      },
    } : {}),
    warnings: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
  required: ["summary", "nodes", ...(allowedRelationTypes.length ? ["edges"] : [])],
});

export const DEFAULT_GEMINI_MODELS = [
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
];

/**
 * Models are tried in order until one is available for the key.
 * GEMINI_MODEL may hold one model or a comma-separated fallback list.
 */
export function geminiModels(value = process.env.GEMINI_MODEL): string[] {
  const configured = (value ?? "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
  return configured.length ? configured : DEFAULT_GEMINI_MODELS;
}

export async function proposeMetamodel(input: AiMetamodelRequest): Promise<AiMetamodelProposal> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new GeminiMetamodelError("AI modeling is not configured. Set GEMINI_API_KEY on the server.", 503);
  const models = geminiModels();
  const history = input.messages.map((message) => `${message.role.toUpperCase()}: ${message.content}`).join("\n");
  const prompt = [
    "You are a systems metamodeling assistant. Return a proposal containing additions only; never delete or silently modify existing elements.",
    "Use existing node ids in edge endpoints when connecting to the current model. Use proposed temporary ids for new nodes.",
    "For generalization edges, source is the specialized child and target is the general parent. Prefer a small, coherent model over unnecessary detail.",
    "Choose relation semantics deliberately: association is a general link; aggregation and composition are hollow and filled whole-part links; generalization and realization use hollow target triangles; dependency is a dashed usage link.",
    `Allowed node kinds: ${input.allowedNodeKinds.join(", ")}`,
    `Allowed relationship types: ${input.allowedRelationTypes.join(", ") || "none"}`,
    "Do not emit a node kind or relationship type outside the allowed vocabulary. If the request needs an unsupported concept, explain the limitation in warnings and propose the closest allowed alternative.",
    `Current metamodel JSON:\n${JSON.stringify(input.currentModel)}`,
    history ? `Recent conversation:\n${history}` : "",
    `User request:\n${input.prompt}`,
  ].filter(Boolean).join("\n\n");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  let response: Response | undefined;
  try {
    for (const model of models) {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: "Create precise, user-friendly systems metamodel proposals as valid structured JSON." }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 8192, responseMimeType: "application/json", responseSchema: responseSchemaFor(input) },
        }),
        signal: controller.signal,
      });
      // 404 means this model is not available for the key: try the next one.
      if (response.status !== 404) break;
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new GeminiMetamodelError("Gemini timed out while creating the proposal.", 504);
    throw new GeminiMetamodelError("Could not reach Gemini.");
  } finally {
    clearTimeout(timeout);
  }
  if (!response?.ok) {
    if (!response) throw new GeminiMetamodelError("Gemini returned no response.");
    if (response.status === 429) throw new GeminiMetamodelError("Gemini quota is currently exhausted. Try again shortly.", 429);
    // A wrong key answers 400 with this reason, a key without access 401 or 403.
    const keyRefused = response.status === 400 && (await response.text().catch(() => "")).includes("API_KEY_INVALID");
    if (keyRefused || response.status === 401 || response.status === 403) throw new GeminiMetamodelError("Gemini rejected the configured API key.", 503);
    if (response.status === 404) throw new GeminiMetamodelError(`None of the Gemini models (${models.join(", ")}) is available for this API key. Set GEMINI_MODEL to a model your key can use.`);
    throw new GeminiMetamodelError(`Gemini could not create a proposal (${response.status}).`);
  }
  let body: unknown;
  try { body = await response.json(); } catch { throw new GeminiMetamodelError("Gemini returned an unreadable response."); }
  const envelope = geminiResponseSchema.safeParse(body);
  const candidate = envelope.success ? envelope.data.candidates?.[0] : undefined;
  if (candidate?.finishReason === "MAX_TOKENS") throw new GeminiMetamodelError("Gemini's proposal was too long and was cut off. Ask for fewer elements at once.");
  const text = candidate?.content?.parts?.map((part) => part.text ?? "").join("");
  if (!text) throw new GeminiMetamodelError("Gemini returned no proposal.");
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new GeminiMetamodelError("Gemini returned malformed JSON."); }
  const parsed = aiMetamodelProposalSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.length ? issue.path.join(".") : "proposal";
    throw new GeminiMetamodelError(
      `Gemini returned an invalid proposal at ${path}: ${issue?.message ?? "check the structured output."}`,
    );
  }
  // Items the metamodel cannot take (a kind that is switched off, an unknown end)
  // are not refused here: the panel reviews each item and names what is wrong.
  return parsed.data;
}
