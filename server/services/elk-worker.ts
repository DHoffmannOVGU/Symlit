import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import type { ElkNode } from "elkjs/lib/elk-api";

/*
 * ELK in a thread of its own. Placing a diagram whose relationships run
 * criss-cross can take ELK minutes, during which the server's one thread
 * would answer nobody. Here it goes on answering, and a layout that takes
 * too long is given up.
 */

/** How long ELK may take for one graph. Diagrams people draw take well under a second. */
const LIMIT_MS = 10_000;

export class LayoutTooLongError extends Error {
  readonly status = 400;
  constructor() {
    super("The relationships of this diagram are too entangled to lay it out. Split it into several diagrams.");
  }
}

const WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const ELK = require(workerData);
const elk = new (ELK.default ?? ELK)();
parentPort.on("message", (graph) => {
  elk.layout(graph).then(
    (laidOut) => parentPort.postMessage({ laidOut }),
    (error) => parentPort.postMessage({ failed: String((error && error.message) || error) }),
  );
});`;

/** The thread, and what the graph it works on waits for. */
interface Running {
  thread: Worker;
  settle?: (outcome: { laidOut?: ElkNode; error?: Error }) => void;
}
let running: Running | undefined;

function start(): Running {
  // The built server is one CommonJS file; in development and tests this is a module.
  const elk = createRequire(typeof __filename === "string" ? __filename : import.meta.url).resolve("elkjs/lib/elk.bundled.js");
  const started: Running = { thread: new Worker(WORKER, { eval: true, execArgv: [], workerData: elk, resourceLimits: { maxOldGenerationSizeMb: 512 } }) };
  const ended = (error: Error) => {
    if (running === started) running = undefined;
    started.settle?.({ error });
  };
  started.thread.on("message", ({ laidOut, failed }: { laidOut?: ElkNode; failed?: string }) => started.settle?.(laidOut ? { laidOut } : { error: new Error(failed) }));
  started.thread.on("error", (error: NodeJS.ErrnoException) => ended(error.code === "ERR_WORKER_OUT_OF_MEMORY" ? new LayoutTooLongError() : error));
  started.thread.on("exit", () => ended(new Error("The layout ended without an answer.")));
  return started;
}

function layoutNow(graph: ElkNode, limit: number): Promise<ElkNode> {
  const current = (running ??= start());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      running = undefined;
      current.settle?.({ error: new LayoutTooLongError() });
      void current.thread.terminate();
    }, limit);
    current.settle = ({ laidOut, error }) => {
      clearTimeout(timer);
      current.settle = undefined;
      // A waiting thread does not keep the process from ending; the timer does while it works.
      current.thread.unref();
      if (laidOut) resolve(laidOut);
      else reject(error);
    };
    current.thread.postMessage(graph);
  });
}

let last: Promise<unknown> = Promise.resolve();

/** ELK's answer for a graph; graphs take turns. */
export function elkLayout(graph: ElkNode, limit = LIMIT_MS): Promise<ElkNode> {
  const answer = last.then(() => layoutNow(graph, limit));
  last = answer.catch(() => undefined);
  return answer;
}
