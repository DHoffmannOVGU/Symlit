import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

/*
 * Guided tutorials that live outside the app (docs/wiki/Tutorial-*.md), written as browser tests.
 *
 * A guide holds the text of each step next to the code that carries it out. Running it as a test
 * keeps the page true:
 *  - a step that no longer works fails, as in any browser test;
 *  - every **bold** word in a step is a label the reader has to find, so it must be on screen while
 *    the step is carried out. A renamed button fails the guide until its text is corrected;
 *  - every `code` in a step is something the reader types, so it must be in a field or on screen;
 *  - the page in docs/wiki must be the one this guide writes.
 *
 * `npm run guides` writes the pages and takes their pictures. Pictures are not compared.
 */

const UPDATE = !!process.env.UPDATE_GUIDES;
const WIKI = path.resolve("docs/wiki");

export interface GuideInfo {
  /** The file in scenarios/ this guide leads through, without `.md`. Its goal opens the page. */
  scenario: string;
  /** The wiki page, without `.md`. */
  page: string;
  title: string;
  minutes: number;
  /** What the reader can do afterwards. */
  learn: string[];
  /** Projects the guide creates; ones left from an earlier run are deleted first. */
  projects: string[];
}

export interface Guide {
  page: Page;
  /** Starts a section, with an optional paragraph of explanation. */
  section(title: string, text?: string): void;
  /** A paragraph between steps. Labels in it are not checked. */
  say(text: string): void;
  /** One numbered step: what the reader does, and the code that does it. */
  step(text: string, act: () => Promise<void>): Promise<void>;
  /** What the reader should see now, and the assertion that it is so. */
  see(text: string, check: () => Promise<void>): Promise<void>;
  picture(name: string, alt: string, options?: { of?: Locator; mark?: Locator[] }): Promise<void>;
  click(target: string | Locator): Promise<void>;
  type(field: string | Locator, text: string): Promise<void>;
  choose(list: string | Locator, option: string): Promise<void>;
  /** Records what is on screen, for steps that use helpers other than the ones here. */
  look(): Promise<void>;
}

const wrapped = (text: string) => text.replace(/\s+/g, " ").trim();

/** The text under a heading of a scenario file. */
function scenarioPart(id: string, heading: string) {
  const file = path.resolve("scenarios", `${id}.md`);
  const part = readFileSync(file, "utf8").split(/^## /m).find((candidate) => candidate.startsWith(`${heading}\n`));
  if (!part) throw new Error(`${file} has no heading "${heading}"`);
  return wrapped(part.slice(heading.length));
}

/** Every line, label, placeholder and field value now visible on the page. */
const readScreen = (page: Page) =>
  page.evaluate(() => {
    const seen = document.body.innerText.split("\n");
    for (const element of document.querySelectorAll<HTMLElement>("[aria-label], [title], input, textarea")) {
      if (!element.checkVisibility()) continue;
      seen.push(element.getAttribute("aria-label") ?? "", element.getAttribute("title") ?? "");
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) seen.push(element.value);
    }
    return seen;
  });

export function guide(info: GuideInfo, walk: (guide: Guide) => Promise<void>) {
  test(`guide: ${info.title}`, async ({ browser, baseURL, request }) => {
    test.setTimeout(180_000);
    for (const project of await (await request.get("/api/projects")).json()) {
      if (info.projects.includes(project.name)) await request.delete(`/api/projects/${project.id}`);
    }
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: UPDATE ? 2 : 1,
      reducedMotion: "reduce",
      colorScheme: "light",
    });
    const page = await context.newPage();

    const lines: string[] = [
      `<!-- Written by e2e/guides (scenario ${info.scenario}). Change the guide there, then run: npm run guides -->`,
      `# ${info.title}`,
      "",
      `> ${scenarioPart(info.scenario, "Goal")}`,
      "",
      `About ${info.minutes} minutes. Afterwards you can:`,
      "",
      ...info.learn.map((item) => `- ${item}`),
      "",
    ];
    let number = 0;
    let seen = new Set<string>();
    const look = async () => {
      for (const line of await readScreen(page)) seen.add(wrapped(line).toLowerCase());
    };
    /** Whether a text the step names was on screen: a label as a whole, typed text also within a longer one. */
    const missing = (text: string) => [
      ...[...text.matchAll(/\*\*(.+?)\*\*/g)].map((match) => match[1]).filter((label) => !seen.has(label.toLowerCase())),
      ...[...text.matchAll(/`(.+?)`/g)]
        .map((match) => match[1])
        .filter((typed) => ![...seen].some((line) => line.includes(typed.toLowerCase()))),
    ];
    const locate = (target: string | Locator, find: (name: string) => Locator) =>
      typeof target === "string" ? find(target) : target;

    const self: Guide = {
      page,
      look,
      section(title, text) {
        number = 0;
        lines.push(`## ${title}`, "", ...(text ? [wrapped(text), ""] : []));
      },
      say: (text) => void lines.push(wrapped(text), ""),
      async step(text, act) {
        await test.step(wrapped(text), async () => {
          seen = new Set();
          await look();
          await act();
          await expect
            .poll(async () => (await look(), missing(text)), { message: `On screen during the step "${wrapped(text)}"` })
            .toEqual([]);
        });
        number += 1;
        lines.push(`${number}. ${wrapped(text)}`, "");
      },
      async see(text, check) {
        await test.step(`See: ${wrapped(text)}`, check);
        lines.push(`**You should see:** ${wrapped(text)}`, "");
      },
      async picture(name, alt, { of, mark = [] } = {}) {
        const file = `images/${info.page.toLowerCase()}-${name}.png`;
        lines.push(`![${alt}](${file})`, "");
        if (!UPDATE) {
          expect(existsSync(path.join(WIKI, file)), `${file} exists (npm run guides takes it)`).toBe(true);
          return;
        }
        const boxes = await Promise.all(mark.map(async (locator) => (await locator.boundingBox())!));
        await page.evaluate((rings) => {
          const style = document.createElement("style");
          // Messages such as "Saved" come and go: a picture shows what stays.
          style.textContent = `[role="region"][aria-label^="Notifications"] { visibility: hidden !important }
            .guide-ring { position: fixed; z-index: 99999; border: 3px solid #e11d48; border-radius: 10px; pointer-events: none }`;
          style.className = "guide-only";
          document.head.append(style);
          for (const ring of rings) {
            const div = document.createElement("div");
            div.className = "guide-only guide-ring";
            Object.assign(div.style, {
              left: `${ring.x - 6}px`, top: `${ring.y - 6}px`, width: `${ring.width + 12}px`, height: `${ring.height + 12}px`,
            });
            document.body.append(div);
          }
        }, boxes);
        mkdirSync(path.join(WIKI, "images"), { recursive: true });
        await page.mouse.move(2, 2);
        await (of ?? page).screenshot({ path: path.join(WIKI, file), animations: "disabled", caret: "hide" });
        await page.evaluate(() => document.querySelectorAll(".guide-only").forEach((element) => element.remove()));
      },
      async click(target) {
        await locate(target, (name) => page.getByRole("button", { name, exact: true })).click();
        await look();
      },
      async type(field, text) {
        await locate(field, (name) => page.getByRole("textbox", { name, exact: true })).fill(text);
        await look();
      },
      async choose(list, option) {
        await locate(list, (name) => page.getByRole("combobox", { name, exact: true })).click();
        await look();
        await page.getByRole("option", { name: option, exact: true }).click();
        await look();
      },
    };

    await walk(self);
    await context.close();

    const written = `${lines.join("\n").trimEnd()}\n`;
    const file = path.join(WIKI, `${info.page}.md`);
    if (UPDATE) writeFileSync(file, written);
    else expect(readFileSync(file, "utf8"), `${info.page}.md is what the guide writes (run: npm run guides)`).toBe(written);
  });
}
