import assert from "node:assert/strict";
import test from "node:test";
import type { Project } from "@shared/schema";
import { projectsRemovedWithTutorial, tutorialSteps } from "@shared/tutorial";
import { BASICS_TUTORIAL } from "@shared/tutorial-basics";
import { REUSE_TUTORIAL } from "@shared/tutorial-reuse";
import { EMPTY_TUTORIAL_PROGRESS, type TutorialProgress } from "./tutorial-progress";
import {
  continuesOnProjectList,
  findTutorialProjects,
  latestTutorialRun,
  removedWithTutorial,
  resumeScope,
  tutorialWorkspaceState,
} from "./tutorial-projects";

// Which projects form a tutorial run, which ones go when it is removed, and
// where a run continues. Projects are told apart by their template id and,
// between runs, by the order they were created in (their ids).

const project = (
  id: number,
  name: string,
  projectType: "metamodel" | "instance",
  templateId: string | null,
  referencedMetamodels: number[] = [],
) => ({ id, name, projectType, templateId, referencedMetamodels }) as unknown as Project;

const ids = (projects: Array<{ id: number }> | undefined) => (projects ?? []).map((candidate) => candidate.id);

// Two runs of the reuse tutorial (it has a second metamodel, an extra), a copy
// of each run's model, one run of basics with a copy, and an unrelated project.
const reuseRun1 = [
  project(1, "Sensor node types", "metamodel", "tutorial-reuse"),
  project(2, "Radio modules", "metamodel", "tutorial-reuse+extra", [1]),
  project(3, "Sensor node S1", "instance", "tutorial-reuse", [1]),
];
const reuseRun2 = [
  project(10, "Sensor node types", "metamodel", "tutorial-reuse"),
  project(11, "Radio modules", "metamodel", "tutorial-reuse+extra", [10]),
  project(12, "Sensor node S1", "instance", "tutorial-reuse", [10]),
];
const basicsRun = [
  project(20, "Drone types", "metamodel", "tutorial"),
  project(21, "Delivery drones", "instance", "tutorial", [20]),
];
const copyOfRun1 = project(5, "Copy of Sensor node S1", "instance", null, [1, 2]);
const copyOfRun2 = project(15, "Copy of Sensor node S1", "instance", null, [10]);
const copyOfBasics = project(25, "Copy of Delivery drones", "instance", null, [20]);
const unrelated = project(30, "My own model", "instance", null, [99]);
const all = [...reuseRun1, copyOfRun1, ...reuseRun2, copyOfRun2, ...basicsRun, copyOfBasics, unrelated];

test("a run is the tutorial's projects between one of its metamodels and the next", () => {
  const run = findTutorialProjects(reuseRun1[2], all)!;
  assert.equal(run.tutorial, REUSE_TUTORIAL);
  assert.equal(run.metamodel.id, 1);
  assert.equal(run.instance?.id, 3);
  assert.deepEqual(ids(run.extras), [2]);
  assert.deepEqual(ids(run.variants), [5], "the copy of the second run's model is not this run's");

  const second = findTutorialProjects(reuseRun2[1], all)!;
  assert.equal(second.metamodel.id, 10);
  assert.equal(second.instance?.id, 12);
  assert.deepEqual(ids(second.extras), [11]);
  assert.deepEqual(ids(second.variants), [15]);
});

test("a copy of a tutorial's model belongs to its run only when the tutorial works in copies", () => {
  assert.equal(findTutorialProjects(copyOfRun1, all)?.metamodel.id, 1);
  assert.equal(findTutorialProjects(copyOfBasics, all), null);
  assert.deepEqual(findTutorialProjects(basicsRun[1], all)?.variants, []);
  assert.equal(findTutorialProjects(unrelated, all), null);
  assert.equal(findTutorialProjects(undefined, all), null);
  assert.equal(findTutorialProjects(reuseRun1[0], undefined), null);
});

test("the latest run of a tutorial is the one with the newest metamodel; newest copies come first", () => {
  const extraCopy = project(16, "Second copy", "instance", null, [10]);
  const run = latestTutorialRun(REUSE_TUTORIAL, [...all, extraCopy])!;
  assert.equal(run.metamodel.id, 10);
  assert.deepEqual(ids(run.variants), [16, 15]);
  assert.equal(latestTutorialRun(REUSE_TUTORIAL, basicsRun), null);
});

test("the project list as a step sees it: the run's own projects and its metamodels", () => {
  const run = findTutorialProjects(reuseRun1[0], all)!;
  const workspace = tutorialWorkspaceState(run, all);
  assert.deepEqual(workspace.tutorialMetamodels, [1, 2]);
  assert.deepEqual(
    ids(workspace.projects.filter((candidate) => candidate.ofTutorial)),
    [1, 2, 3],
  );
  assert.deepEqual(workspace.projects.find((candidate) => candidate.id === 5), {
    id: 5,
    name: "Copy of Sensor node S1",
    kind: "instance",
    templateId: null,
    metamodels: [1, 2],
    ofTutorial: false,
  });
});

test("removing a tutorial removes all its runs and, when it works in copies, the copies; models first", () => {
  const reuse = projectsRemovedWithTutorial(all, REUSE_TUTORIAL);
  assert.deepEqual(ids(reuse).sort((a, b) => a - b), [1, 2, 3, 5, 10, 11, 12, 15]);
  const firstMetamodel = reuse.findIndex((candidate) => candidate.projectType === "metamodel");
  assert.ok(reuse.slice(firstMetamodel).every((candidate) => candidate.projectType === "metamodel"), "models first");

  // Basics has no steps in a copy: a copy of its model is the learner's, and stays.
  assert.deepEqual(ids(projectsRemovedWithTutorial(all, BASICS_TUTORIAL)).sort((a, b) => a - b), [20, 21]);
  // Without a tutorial, all of them.
  assert.deepEqual(
    ids(projectsRemovedWithTutorial(all)).sort((a, b) => a - b),
    [1, 2, 3, 5, 10, 11, 12, 15, 20, 21],
  );

  const named = removedWithTutorial(all, REUSE_TUTORIAL);
  assert.deepEqual(
    named.filter((candidate) => candidate.yours).map((candidate) => candidate.name),
    ["Copy of Sensor node S1", "Copy of Sensor node S1"],
  );
  assert.deepEqual(removedWithTutorial(undefined, REUSE_TUTORIAL), []);
});

test("a run continues on the project list for a step there, or for a step in a copy while there is none", () => {
  const steps = tutorialSteps(REUSE_TUTORIAL);
  const before = (stepId: string): TutorialProgress => {
    const index = steps.findIndex((step) => step.id === stepId);
    const done = steps.slice(0, index).map((step) => step.id);
    return {
      ...EMPTY_TUTORIAL_PROGRESS,
      completed: done,
      recapped: REUSE_TUTORIAL.lessons
        .filter((lesson) => lesson.steps.every((step) => done.includes(step.id)))
        .map((lesson) => lesson.id),
    };
  };
  const run = findTutorialProjects(reuseRun1[0], all)!;
  const noCopy = { ...run, variants: [] };

  assert.equal(resumeScope(REUSE_TUTORIAL, EMPTY_TUTORIAL_PROGRESS), "metamodel");
  assert.equal(continuesOnProjectList(run, EMPTY_TUTORIAL_PROGRESS), false);

  assert.equal(resumeScope(REUSE_TUTORIAL, before("duplicate")), "projects");
  assert.equal(continuesOnProjectList(run, before("duplicate")), true);

  assert.equal(resumeScope(REUSE_TUTORIAL, before("rename-node")), "variant");
  assert.equal(continuesOnProjectList(run, before("rename-node")), false, "the copy is there");
  assert.equal(continuesOnProjectList(noCopy, before("rename-node")), true, "the copy is made on the project list");

  // While a lesson's question waits, the run is where that lesson ended.
  const copyLesson = REUSE_TUTORIAL.lessons.find((lesson) => lesson.steps.some((step) => step.id === "duplicate"))!;
  const waiting = { ...before("duplicate"), completed: [...before("duplicate").completed, ...copyLesson.steps.map((step) => step.id)] };
  assert.ok(copyLesson.question, "the lesson has a question");
  assert.equal(resumeScope(REUSE_TUTORIAL, waiting), copyLesson.steps[copyLesson.steps.length - 1].scope);

  const finished: TutorialProgress = {
    ...EMPTY_TUTORIAL_PROGRESS,
    completed: steps.map((step) => step.id),
    recapped: REUSE_TUTORIAL.lessons.map((lesson) => lesson.id),
  };
  assert.equal(resumeScope(REUSE_TUTORIAL, finished), null);
  assert.equal(continuesOnProjectList(run, finished), false);
});
