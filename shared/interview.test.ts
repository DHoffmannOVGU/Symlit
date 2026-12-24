import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAnswers, openQuestionsText, plural, questionsFor, valueKey, type InterviewAnswer, type InterviewMetamodel, type InterviewModel, type InterviewQuestion } from "./interview";

const metamodel: InterviewMetamodel = {
  types: [
    { id: "plant", label: "Plant", attributes: [] },
    { id: "vessel", label: "Vessel", abstract: true, attributes: [] },
    { id: "tank", label: "Tank", attributes: [{ id: "v", name: "volume", type: "number", unit: "m³", value: "" }, { id: "t", name: "total", type: "derived", value: "" }] },
    { id: "stage", label: "Stage", attributes: [] },
  ],
  relations: [
    { id: "has", label: "has tank", edgeType: "composition", sourceTypeId: "plant", targetTypeId: "vessel", targets: { min: 1, max: null }, sources: { min: 1, max: 1 }, attributes: [{ name: "quantity", type: "number", value: "" }] },
    { id: "then", label: "then", edgeType: "association", sourceTypeId: "stage", targetTypeId: "stage" },
  ],
  parents: { tank: ["vessel"] },
};
const empty: InterviewModel = { elements: [], links: [] };
const answer = (question: InterviewQuestion, said: Partial<InterviewAnswer>): InterviewAnswer => {
  const { key, kind, before, after, elementId, typeId, relationId, direction, attribute, linkTo } = question;
  return { key, kind, before, after, elementId, typeId, relationId, direction, attribute, linkTo, reply: "given", ...said };
};
const ask = (answers: InterviewAnswer[], model = empty, options = {}) => questionsFor(metamodel, model, answers, options);

test("an empty model is asked about the whole first, then its parts, then what the parts need", () => {
  const first = ask([])[0];
  assert.equal(first.after, "is a Plant");
  const said = [answer(first, { picks: [{ id: "p", name: "Riverside", typeId: "plant" }] })];

  const second = ask(said)[0];
  assert.equal(second.before, "Riverside has tank");
  assert.equal(second.many, true);
  // The relationship is to an abstract type: a new one is of a type that specializes it.
  assert.deepEqual(second.newTypes, [{ id: "tank", label: "Tank" }]);
  said.push(answer(second, { picks: [{ id: "a", name: "Basin", typeId: "tank" }] }));

  const third = ask(said)[0];
  assert.equal(third.before, "Riverside has tank Basin, with quantity");
  said.push(answer(third, { value: "4" }));

  const fourth = ask(said, empty, { waiting: new Map([[valueKey("a", "volume"), ["“total” of Basin"]]]) })[0];
  assert.equal(`${fourth.before} … ${fourth.after}`, "Basin has volume … m³");
  assert.equal(fourth.why, "“total” of Basin is calculated with it.");
  said.push(answer(fourth, { value: "1200" }));

  const model = applyAnswers(metamodel, empty, said);
  assert.deepEqual(model.added, [{ source: "p", target: "a", relationId: "has", values: { quantity: "4" } }]);
  assert.equal(model.elements.find((element) => element.id === "a")?.attributes[0].value, "1200");
  // Calculated values are never asked for.
  assert.ok(!ask(said).some((question) => question.attribute === "total"));
});

test("an answer about an element whose own answer was taken back says nothing", () => {
  const first = ask([])[0];
  const said = [answer(first, { picks: [{ id: "p", name: "Riverside", typeId: "plant" }] })];
  said.push(answer(ask(said)[0], { picks: [{ id: "a", name: "Basin", typeId: "tank" }] }));
  const model = applyAnswers(metamodel, empty, said.slice(1));
  assert.deepEqual([model.elements, model.added], [[], []]);
});

const tanks = (names: string[]): InterviewModel => ({
  elements: [
    { id: "p", name: "Plant 1", typeId: "plant", attributes: [] },
    ...names.map((name, index) => ({ id: name, name, typeId: "tank", attributes: [{ id: "v", name: "volume", type: "number", unit: "m³", value: index < names.length - 1 ? String(100 * (index + 1)) : "" }] })),
  ],
  links: names.slice(0, -1).map((name) => ({ source: "p", target: name, relationId: "has" })),
});

test("what the others of its type have is the reason to ask", () => {
  const model = tanks(["A", "B", "C", "D"]);
  const questions = ask([], model);
  const volume = questions.find((question) => question.key === valueKey("D", "volume"))!;
  assert.equal(volume.why, "All 3 other Tanks have it.");
  assert.equal(volume.others, "100 to 300 m³");
  const owner = questions.find((question) => question.relationId === "has" && question.elementId === "D")!;
  assert.equal(`${owner.before}…${owner.after}`, "…has tank D");
  assert.equal(owner.many, false);
});

test("after “nothing”, the same is asked less of the others of that type", () => {
  const model: InterviewModel = { elements: ["A", "B", "C"].map((name) => ({ id: name, name, typeId: "stage", attributes: [] })), links: [{ source: "A", target: "B", relationId: "then" }] };
  const before = ask([], model);
  const question = before.find((candidate) => candidate.key === "link:then:out:B")!;
  assert.match(question.why, /does the chain end here/);
  const other = (list: InterviewQuestion[]) => list.find((candidate) => candidate.key === "link:then:out:C")!.score;
  assert.ok(other(ask([answer(question, { reply: "none" })], model)) < other(before));
});

test("open questions are listed by who would know", () => {
  const question = ask([], tanks(["A", "B"]))[0];
  const text = openQuestionsText("Plant", [answer(question, { reply: "unknown" }), answer(question, { reply: "unknown", ask: "Anna" })]);
  assert.ok(text.indexOf("For Anna") < text.indexOf("For somebody who knows"));
  assert.match(text, /_____/);
});

test("types in the plural", () => {
  assert.deepEqual(["Tank", "Category", "Launch", "Survey"].map(plural), ["Tanks", "Categories", "Launches", "Surveys"]);
});
