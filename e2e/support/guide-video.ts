import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";

/*
 * Films a guide: the app as the guide drives it, a visible pointer, and the text of the current step
 * below. Needs ffmpeg. The browser reports a frame whenever the page changes; how long each one is
 * shown is decided here, so waiting for the app costs no time in the film and texts can be read.
 */

const WIDTH = 1280;
const HEIGHT = 800;
const CAPTION = 96;
const SCALE = 1.5;
/** The longest a frame stays when nothing moves, unless a text needs reading. */
const IDLE = 0.5;

const html = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\*(.+?)\*/g, "<i>$1</i>")
    .replace(/`(.+?)`/g, "<code>$1</code>");

export async function startFilm(page: Page, title: string) {
  const work = mkdtempSync(path.join(tmpdir(), "guide-video-"));
  const frames: Array<{ file: string; at: number; caption: number; hold: number }> = [];
  const captions: Array<{ kind: string; text: string; speed: number }> = [{ kind: "", text: title, speed: 1 }];
  let filming = true;

  await page.addInitScript(() => {
    const pointer = document.createElement("div");
    pointer.setAttribute("aria-hidden", "true");
    pointer.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11.5-6.6.9L16 21.6l-3 1.4-3.5-7.3L4 20z" fill="#111" stroke="#fff" stroke-width="1.6"/></svg>';
    pointer.style.cssText =
      "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transition:transform .12s linear;transform:translate(640px,420px)";
    const ring = document.createElement("div");
    ring.style.cssText =
      "position:absolute;left:-14px;top:-15px;width:34px;height:34px;border-radius:50%;background:#2563eb55;opacity:0";
    pointer.prepend(ring);
    const show = () => document.documentElement.append(pointer);
    if (document.documentElement) show();
    else document.addEventListener("DOMContentLoaded", show);
    const follow = (event: MouseEvent) => {
      if (!pointer.isConnected) show();
      pointer.style.transform = `translate(${event.clientX - 4}px,${event.clientY - 2}px)`;
    };
    for (const name of ["mousemove", "dragover"] as const) window.addEventListener(name, follow, true);
    window.addEventListener("mousedown", () => (ring.style.opacity = "1"), true);
    for (const name of ["mouseup", "dragend", "drop"]) window.addEventListener(name, () => (ring.style.opacity = "0"), true);
  });

  const session = await page.context().newCDPSession(page);
  session.on("Page.screencastFrame", (event) => {
    void session.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {});
    if (!filming) return;
    const file = path.join(work, `${String(frames.length).padStart(5, "0")}.jpg`);
    writeFileSync(file, Buffer.from(event.data, "base64"));
    frames.push({ file, at: event.metadata.timestamp ?? Date.now() / 1000, caption: captions.length - 1, hold: 0 });
  });
  await session.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: WIDTH * SCALE, maxHeight: HEIGHT * SCALE });

  /** Keeps the picture as it is now for `seconds`. */
  const hold = async (seconds: number) => {
    await page.waitForTimeout(250);
    const last = frames.at(-1);
    if (last) last.hold += seconds;
  };

  return {
    hold,
    /** Shows the text of a step, or of what should be seen, long enough to read it. */
    async caption(kind: string, text: string, speed = 1) {
      captions.push({ kind, text, speed });
      const last = frames.at(-1);
      // The new text appears over the picture as it is: the page itself has not changed.
      if (last) frames.push({ ...last, at: last.at, caption: captions.length - 1, hold: 0.8 + text.split(" ").length * 0.14 });
    },
    async stop(file: string, poster: string) {
      filming = false;
      await session.send("Page.stopScreencast");
      const strip = await page.context().newPage();
      await strip.setViewportSize({ width: WIDTH, height: CAPTION });
      const strips: string[] = [];
      for (const [index, { kind, text, speed }] of captions.entries()) {
        await strip.setContent(`<style>
          body { margin: 0; height: ${CAPTION}px; display: flex; align-items: center; gap: 20px; padding: 0 28px; box-sizing: border-box;
            background: #0f172a; color: #f8fafc; font: 20px/1.4 Inter, system-ui, sans-serif }
          .kind { flex: none; color: #93c5fd; font-weight: 600 }
          code { font: 18px "JetBrains Mono", monospace; background: #334155; border-radius: 4px; padding: 1px 6px }
          </style>${kind ? `<span class="kind">${html(kind)}</span>` : ""}<span>${html(text)}${speed > 1 ? " <i>(shown faster)</i>" : ""}</span>`);
        strips.push(path.join(work, `caption-${index}.png`));
        await strip.screenshot({ path: strips[index] });
      }
      const seconds = frames.map((frame, index) => {
        const next = frames[index + 1];
        const moving = Math.min(Math.max((next ? next.at : frame.at + 2) - frame.at, 0), IDLE);
        return moving / captions[frame.caption].speed + frame.hold;
      });
      const list = (name: string, files: string[]) => {
        const entries = files.map((entry, index) => `file '${entry}'\nduration ${seconds[index].toFixed(4)}`);
        writeFileSync(path.join(work, name), `${entries.join("\n")}\nfile '${files.at(-1)}'\n`);
        return path.join(work, name);
      };
      mkdirSync(path.dirname(file), { recursive: true });
      const size = `${WIDTH * SCALE}:-2`;
      execFileSync("ffmpeg", [
        "-y", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", list("frames.txt", frames.map((frame) => frame.file)),
        "-f", "concat", "-safe", "0", "-i", list("captions.txt", frames.map((frame) => strips[frame.caption])),
        "-filter_complex", `[0]fps=20,scale=${size}[app];[1]fps=20,scale=${size}[text];[app][text]vstack,format=yuv420p`,
        "-c:v", "libx264", "-preset", "slow", "-crf", "27", "-tune", "animation", "-movflags", "+faststart", file,
      ]);
      // The poster: the last picture of the film under a play button.
      const last = readFileSync(frames.at(-1)!.file).toString("base64");
      await strip.setViewportSize({ width: 960, height: 600 });
      await strip.setContent(`<body style="margin:0"><img src="data:image/jpeg;base64,${last}" style="width:960px;height:600px;display:block">
        <div style="position:absolute;inset:0;background:#0f172a66;display:grid;place-items:center">
        <svg width="120" height="120" viewBox="0 0 120 120"><circle cx="60" cy="60" r="58" fill="#2563eb"/><path d="M46 34l44 26-44 26z" fill="#fff"/></svg></div>`);
      await strip.screenshot({ path: poster });
      rmSync(work, { recursive: true });
      return seconds.reduce((sum, value) => sum + value, 0);
    },
  };
}

export type Film = Awaited<ReturnType<typeof startFilm>>;
export const FILM_SCALE = SCALE;
