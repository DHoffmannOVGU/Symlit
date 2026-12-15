/*
 * The 3D view's renderer (three.js): turns a SpaceModel into sheets, the
 * elements standing on them and the lines between sheets, and handles the
 * camera, hovering and picking. It draws only when something changed.
 */
import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CustomBlending,
  DoubleSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MOUSE,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { elementPosition, type SpaceElement, type SpaceFloor, type SpaceLink, type SpaceModel, type SpaceSheet } from "./space-model";
import { SHEET_CORNER, type SheetPictures, type SpacePalette } from "./sheet-painter";

export interface SpaceSceneEvents {
  /** The element under the pointer changed; `at` is the pointer in the host's coordinates. */
  onHover: (key: string | null, at: { x: number; y: number } | null) => void;
  onSelect: (key: string | null) => void;
  /** An element was double-clicked. */
  onOpenElement: (key: string) => void;
  /** A diagram's name, written on its sheet, was double-clicked. */
  onOpenSheet: (viewId: number) => void;
}

export interface SpaceSceneOptions {
  /** Lines from elements to their types. */
  typeLinks: boolean;
  /** Lines between the diagrams an element is shown in. */
  sameLinks: boolean;
  autoRotate: boolean;
}

/** Points per rounded corner of an element's outline. */
const CORNER_STEPS = 4;
const RIM_POINTS = 4 * (CORNER_STEPS + 1);
const LINK_STEPS = 22;
/** A diagram's name on its sheet is shown once it is at least this tall on screen (pixels); below that it is a blur. */
const READABLE_TITLE = 13;
/** How long a click on a diagram's name waits for a second click (milliseconds). */
const DOUBLE_CLICK_WAIT = 260;
/** Room between a floor's sheets and the edge of its plate. A floor with one sheet has no plate: the sheet is the floor. */
export const floorMargin = (model: SpaceModel, floor: SpaceFloor) => (model.arrangement === "layers" && floor.sheets.length > 1 ? 120 : 0);


const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** The outline of a rounded rectangle lying flat (x, z pairs), anticlockwise seen from above. */
function roundedOutline(left: number, back: number, width: number, depth: number, cornerRadius: number, steps: number): Float32Array {
  const points = new Float32Array(4 * (steps + 1) * 2);
  const radius = Math.max(0.5, Math.min(cornerRadius, width / 2, depth / 2));
  // Corner centres, starting at the right front and going anticlockwise (towards the back first).
  const corners = [
    [left + width - radius, back + depth - radius, -Math.PI / 2],
    [left + width - radius, back + radius, 0],
    [left + radius, back + radius, Math.PI / 2],
    [left + radius, back + depth - radius, Math.PI],
  ];
  let index = 0;
  for (const [cx, cz, start] of corners) {
    for (let step = 0; step <= steps; step += 1) {
      const angle = start + (step / steps) * (Math.PI / 2);
      points[index] = cx + Math.cos(angle) * radius;
      points[index + 1] = cz - Math.sin(angle) * radius;
      index += 2;
    }
  }
  return points;
}

/** The outline of an element's card in space. */
const rim = (sheet: SpaceSheet, element: SpaceElement) =>
  roundedOutline(sheet.x + element.x, sheet.z + element.y, element.width, element.height, element.cornerRadius, CORNER_STEPS);

/** Adds a closed outline at a height to a list of line segments. */
function pushOutline(outline: Float32Array, y: number, segments: number[]) {
  const count = outline.length / 2;
  for (let point = 0; point < count; point += 1) {
    const next = (point + 1) % count;
    segments.push(outline[point * 2], y, outline[point * 2 + 1], outline[next * 2], y, outline[next * 2 + 1]);
  }
}

/** A line between two points that leaves and arrives upright: an S between floors, an arch on one floor. */
function curve(from: Vector3, to: Vector3, out: number[]) {
  const drop = from.y - to.y;
  let c1: Vector3;
  let c2: Vector3;
  if (Math.abs(drop) > 1) {
    const pull = Math.max(90, Math.abs(drop) * 0.55) * Math.sign(drop);
    c1 = new Vector3(from.x, from.y - pull, from.z);
    c2 = new Vector3(to.x, to.y + pull, to.z);
  } else {
    // Low over the sheets: these lines say "the same element", they should not hide what stands below them.
    const lift = Math.min(230, Math.max(70, Math.hypot(to.x - from.x, to.z - from.z) * 0.1)) * 1.33;
    c1 = new Vector3(from.x, from.y + lift, from.z);
    c2 = new Vector3(to.x, to.y + lift, to.z);
  }
  let previous = from;
  for (let step = 1; step <= LINK_STEPS; step += 1) {
    const t = step / LINK_STEPS;
    const u = 1 - t;
    const point = new Vector3()
      .addScaledVector(from, u * u * u)
      .addScaledVector(c1, 3 * u * u * t)
      .addScaledVector(c2, 3 * u * t * t)
      .addScaledVector(to, t * t * t);
    out.push(previous.x, previous.y, previous.z, point.x, point.y, point.z);
    previous = point;
  }
}

export class SpaceScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(36, 1, 5, 200000);
  private readonly controls: OrbitControls;
  private readonly raycaster = new Raycaster();
  private readonly resizeObserver: ResizeObserver;
  private readonly textures = new Map<HTMLCanvasElement, CanvasTexture>();

  private content = new Group();
  private highlight = new Group();
  private pickables: Object3D[] = [];
  private sheetMeshes: Mesh[] = [];
  /** The names written on the sheets, by diagram id, with what it takes to tell how large each shows. */
  private titles = new Map<number, { mesh: Mesh; x: number; y: number; z: number; size: number }>();
  private typeLines: LineSegments2 | null = null;
  private sameLines: LineSegments2 | null = null;

  private model: SpaceModel | null = null;
  private palette: SpacePalette | null = null;
  private options: SpaceSceneOptions = { typeLinks: true, sameLinks: true, autoRotate: false };
  private hovered: string | null = null;
  private selected: string | null = null;

  private animation = 0;
  private needsRender = true;
  private disposed = false;
  private tween: { fromPosition: Vector3; toPosition: Vector3; fromTarget: Vector3; toTarget: Vector3; start: number; duration: number } | null = null;
  private pointerDown: { x: number; y: number } | null = null;
  private pendingFocus = 0;
  private pendingHover: { x: number; y: number } | null = null;
  /** The camera is where "show everything" put it: it follows when the window changes size. */
  private showingEverything = false;

  /** Called after every drawn frame: labels that follow the picture are placed here. */
  onFrame: (() => void) | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly events: SpaceSceneEvents,
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    const canvas = this.renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.outline = "none";
    canvas.style.touchAction = "none";
    canvas.setAttribute("data-testid", "space-canvas");
    host.appendChild(canvas);

    this.scene.add(this.content);
    this.scene.add(this.highlight);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.14;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = true;
    this.controls.rotateSpeed = 0.7;
    this.controls.autoRotateSpeed = 0.7;
    this.controls.minPolarAngle = 0.02;
    this.controls.maxPolarAngle = Math.PI * 0.97;
    this.controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    // Dragging the picture by hand ends a camera move that is under way.
    this.controls.addEventListener("start", () => {
      this.tween = null;
      this.showingEverything = false;
    });

    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerup", this.handlePointerUp);
    canvas.addEventListener("pointerleave", this.handlePointerLeave);
    canvas.addEventListener("dblclick", this.handleDoubleClick);
    canvas.addEventListener("contextmenu", this.preventDefault);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.animation = requestAnimationFrame(this.loop);
  }

  /** The largest picture side the graphics card takes. */
  get maxTextureSize(): number {
    return this.renderer.capabilities.maxTextureSize;
  }

  /**
   * Shows a model. `pictures` holds each sheet's picture by diagram id.
   * `keepCamera` leaves the camera where it is (the same model, laid out
   * differently); otherwise the camera moves to show everything.
   */
  setModel(model: SpaceModel, pictures: Map<number, SheetPictures>, palette: SpacePalette, keepCamera: boolean) {
    const first = this.model === null;
    this.model = model;
    this.palette = palette;
    this.clearContent();

    const used = new Set<HTMLCanvasElement>();
    const anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const textureOf = (picture: HTMLCanvasElement) => {
      used.add(picture);
      let texture = this.textures.get(picture);
      if (!texture) {
        texture = new CanvasTexture(picture);
        texture.colorSpace = SRGBColorSpace;
        // Premultiplied, so the glass keeps its colour where it thins out to nothing at the rounded corners.
        texture.premultiplyAlpha = true;
        texture.anisotropy = anisotropy;
        texture.generateMipmaps = true;
        texture.minFilter = LinearMipmapLinearFilter;
        texture.magFilter = LinearFilter;
        this.textures.set(picture, texture);
      }
      return texture;
    };
    for (const sheet of model.sheets) {
      const picture = pictures.get(sheet.viewId);
      if (!picture) continue;
      this.addSheet(sheet, textureOf(picture.sheet));
      this.addTitle(sheet, picture.title, textureOf(picture.title.canvas));
    }
    for (const [picture, texture] of this.textures) {
      if (used.has(picture)) continue;
      texture.dispose();
      this.textures.delete(picture);
    }

    this.addSheetOutlines(model);
    if (model.arrangement === "layers") this.addFloors(model);
    this.addLinks(model);
    this.applyOptions();
    this.rebuildHighlight();

    if (first || !keepCamera) this.fit(!first);
    this.invalidate();
  }

  setOptions(options: SpaceSceneOptions) {
    this.options = options;
    this.applyOptions();
    this.invalidate();
  }

  /** The element whose connections are emphasised; hovering does the same without selecting. */
  setSelected(key: string | null) {
    if (this.selected === key) return;
    this.selected = key;
    this.rebuildHighlight();
    this.invalidate();
  }

  /** Whether a diagram's name shows on its sheet: only where it is large enough to read. A label can stand in otherwise. */
  isTitleShown(viewId: number): boolean {
    return this.titles.get(viewId)?.mesh.visible ?? false;
  }

  /** Where a point in space is on the host element, and whether it is in front of the camera. */
  toScreen(x: number, y: number, z: number): { x: number; y: number; visible: boolean } {
    const point = new Vector3(x, y, z).project(this.camera);
    return {
      x: ((point.x + 1) / 2) * this.host.clientWidth,
      y: ((1 - point.y) / 2) * this.host.clientHeight,
      visible: point.z > -1 && point.z < 1,
    };
  }

  /** Where the top of an element is on the host element: for tests and scripted tours. */
  elementOnScreen(key: string): { x: number; y: number; visible: boolean } | null {
    const element = this.model?.elements.get(key);
    if (!this.model || !element) return null;
    const at = elementPosition(this.model, element);
    return this.toScreen(at.x, at.top, at.z);
  }

  /** Where the middle of a diagram's written name is on the host element, or null while it is not written out: for tests and scripted tours. */
  titleOnScreen(viewId: number): { x: number; y: number } | null {
    const title = this.titles.get(viewId);
    if (!title || !title.mesh.visible) return null;
    const at = this.toScreen(title.mesh.position.x, title.y, title.z);
    return at.visible ? { x: at.x, y: at.y } : null;
  }

  /** Moves the camera to show the whole stack, from the front and a little from the left. */
  fit(animate = true) {
    if (this.model?.arrangement === "tower") this.frame(-30, 65, 1, animate);
    else this.frame(-26, 61, 1, animate);
    this.showingEverything = true;
  }

  /** The corners of everything shown: what the camera has to keep in the picture. */
  private framePoints(): Vector3[] {
    const model = this.model;
    if (!model) return [];
    const points: Vector3[] = [];
    for (const floor of model.floors) {
      if (floor.sheets.length === 0) continue;
      const margin = floorMargin(model, floor) + 20;
      let tallest = 0;
      for (const index of floor.sheets) for (const element of model.sheets[index].elements) tallest = Math.max(tallest, element.rise);
      for (const y of [floor.y - 10, floor.y + tallest]) {
        for (const x of [floor.minX - margin, floor.maxX + margin]) {
          for (const z of [floor.minZ - margin, floor.maxZ + margin]) points.push(new Vector3(x, y, z));
        }
      }
    }
    return points;
  }

  /**
   * Looks at the stack from a direction (degrees: around it, and down from
   * straight above), as close as shows all of it; `zoom` 2 is twice as close.
   */
  private frame(azimuthDegrees: number, polarDegrees: number, zoom: number, animate: boolean) {
    const points = this.framePoints();
    if (points.length === 0) return;
    const polar = (Math.min(178, Math.max(2, polarDegrees)) * Math.PI) / 180;
    const azimuth = (azimuthDegrees * Math.PI) / 180;
    // From what is looked at towards the camera, and the picture's right and up.
    const back = new Vector3(Math.sin(polar) * Math.sin(azimuth), Math.cos(polar), Math.sin(polar) * Math.cos(azimuth));
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), back).normalize();
    const up = new Vector3().crossVectors(back, right);
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * this.camera.aspect;
    // Not edge to edge: the toolbar is above, and the summary and the lowest layer's name are below.
    const height = Math.max(1, this.host.clientHeight);
    const above = Math.min(70, height * 0.12);
    const below = Math.min(130, height * 0.2);
    const fillX = 0.9;
    // How far up and down from the middle of the picture things may reach (1 is its edge), and where
    // the middle of what is shown belongs.
    const roomAbove = 1 - (2 * above) / height;
    const roomBelow = 1 - (2 * below) / height;
    const middleY = (below - above) / height;

    const target = new Vector3();
    for (const point of points) target.add(point);
    target.divideScalar(points.length);
    const offset = new Vector3();
    let distance = 0;
    for (let pass = 0; pass < 4; pass += 1) {
      distance = 0;
      for (const point of points) {
        offset.subVectors(point, target);
        const depth = offset.dot(back);
        const y = offset.dot(up);
        distance = Math.max(distance, depth + Math.abs(offset.dot(right)) / (tanH * fillX), depth + Math.abs(y) / (tanV * (y >= 0 ? roomAbove : roomBelow)));
      }
      if (pass === 3) break;
      // Move sideways and up or down until what is shown sits where it belongs: in the middle from left
      // to right, and between the room kept free above and below.
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const point of points) {
        offset.subVectors(point, target);
        const ahead = Math.max(1, distance - offset.dot(back));
        const x = offset.dot(right) / (ahead * tanH);
        const y = offset.dot(up) / (ahead * tanV);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      target.addScaledVector(right, ((minX + maxX) / 2) * distance * tanH).addScaledVector(up, ((minY + maxY) / 2 - middleY) * distance * tanV);
    }
    this.controls.minDistance = 90;
    this.controls.maxDistance = Math.max(2000, distance * 8);
    this.moveCamera(target.clone().addScaledVector(back, distance / Math.max(0.05, zoom)), target, animate);
  }

  /**
   * A click on a diagram's name: shows the diagram, but only once a second
   * click can no longer follow. A double-click opens the diagram, and the
   * picture must not move away under the pointer between its two clicks.
   */
  focusSheetSoon(viewId: number) {
    this.cancelFocusSoon();
    this.pendingFocus = window.setTimeout(() => {
      if (!this.disposed) this.focusSheet(viewId);
    }, DOUBLE_CLICK_WAIT);
  }

  cancelFocusSoon() {
    window.clearTimeout(this.pendingFocus);
  }

  /** Moves the camera above a sheet, close enough to read it. */
  focusSheet(viewId: number) {
    const sheet = this.model?.sheets.find((candidate) => candidate.viewId === viewId);
    if (!sheet) return;
    const target = new Vector3(sheet.x + sheet.width / 2, sheet.y, sheet.z + sheet.height / 2);
    const vertical = (this.camera.fov * Math.PI) / 360;
    const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
    const distance = Math.max(sheet.height / 2 / Math.tan(vertical), sheet.width / 2 / Math.tan(horizontal)) * 1.3;
    const tilt = (24 * Math.PI) / 180;
    this.moveCamera(new Vector3(target.x, target.y + distance * Math.cos(tilt), target.z + distance * Math.sin(tilt)), target, true);
  }

  /** Moves the camera to an element, keeping the direction it looks from. */
  focusElement(key: string) {
    const element = this.model?.elements.get(key);
    if (!this.model || !element) return;
    const at = elementPosition(this.model, element);
    const target = new Vector3(at.x, at.top, at.z);
    const direction = this.camera.position.clone().sub(this.controls.target);
    // From far below or level with the sheet, the card could not be read: come down from above instead.
    if (direction.y < direction.length() * 0.35) direction.set(0, 0.82, 0.57).multiplyScalar(direction.length());
    direction.setLength(Math.max(560, element.rise * 2.4 + 420));
    this.moveCamera(target.clone().add(direction), target, true);
  }

  /** Looks at the stack from a given direction (degrees) and distance (1 shows everything): for scripted tours. */
  setOrbit(azimuthDegrees: number, polarDegrees: number, zoom = 1) {
    this.frame(azimuthDegrees, polarDegrees, zoom, false);
  }

  /** Draws a frame now (for scripted tours and pictures); otherwise frames are drawn as needed. */
  renderNow() {
    this.controls.update();
    this.draw();
  }

  /**
   * The picture as it is now, on a canvas of its own. `paintBackground` draws
   * what lies behind it first (the scene itself is see-through where nothing is).
   */
  snapshot(paintBackground: (context: CanvasRenderingContext2D, width: number, height: number) => void): HTMLCanvasElement {
    this.draw();
    const source = this.renderer.domElement;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    const context = copy.getContext("2d");
    if (!context) return copy;
    paintBackground(context, copy.width, copy.height);
    context.drawImage(source, 0, 0);
    return copy;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.animation);
    this.cancelFocusSoon();
    this.resizeObserver.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointerdown", this.handlePointerDown);
    canvas.removeEventListener("pointermove", this.handlePointerMove);
    canvas.removeEventListener("pointerup", this.handlePointerUp);
    canvas.removeEventListener("pointerleave", this.handlePointerLeave);
    canvas.removeEventListener("dblclick", this.handleDoubleClick);
    canvas.removeEventListener("contextmenu", this.preventDefault);
    this.controls.dispose();
    this.clearContent();
    this.textures.forEach((texture) => texture.dispose());
    this.textures.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    canvas.remove();
  }

  // --- building ---

  private clearContent() {
    for (const group of [this.content, this.highlight]) {
      group.traverse((object) => {
        const mesh = object as Partial<Mesh>;
        mesh.geometry?.dispose();
        const material = mesh.material as Material | Material[] | undefined;
        if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
        else material?.dispose();
      });
      group.clear();
    }
    this.pickables = [];
    this.sheetMeshes = [];
    this.titles.clear();
    this.typeLines = null;
    this.sameLines = null;
  }

  private addSheet(sheet: SpaceSheet, texture: CanvasTexture) {
    // The sheet itself: the diagram's picture lying flat, its top edge at the back.
    const glass = this.flatPicture(texture, sheet.width, sheet.height);
    glass.position.set(sheet.x + sheet.width / 2, sheet.y, sheet.z + sheet.height / 2);
    glass.userData = { pick: "sheet", sheet: sheet.index };
    glass.renderOrder = 1;
    this.content.add(glass);
    this.sheetMeshes.push(glass);
    if (sheet.elements.length === 0) return;

    // The elements: each a low block (or a tall one, when heights show a number) whose top is its card.
    const count = sheet.elements.length;
    const topPositions = new Float32Array(count * RIM_POINTS * 9);
    const topUvs = new Float32Array(count * RIM_POINTS * 6);
    const sidePositions = new Float32Array(count * RIM_POINTS * 18);
    const sideColors = new Float32Array(count * RIM_POINTS * 18);
    const color = new Color();
    let top = 0;
    let uv = 0;
    let side = 0;
    sheet.elements.forEach((element) => {
      const outline = rim(sheet, element);
      const base = sheet.y + 0.6;
      const height = sheet.y + element.rise;
      const centreX = sheet.x + element.x + element.width / 2;
      const centreZ = sheet.z + element.y + element.height / 2;
      const u = (x: number) => (x - sheet.x) / sheet.width;
      const v = (z: number) => 1 - (z - sheet.z) / sheet.height;
      color.set(element.color);
      for (let point = 0; point < RIM_POINTS; point += 1) {
        const next = (point + 1) % RIM_POINTS;
        const ax = outline[point * 2];
        const az = outline[point * 2 + 1];
        const bx = outline[next * 2];
        const bz = outline[next * 2 + 1];
        topPositions.set([centreX, height, centreZ, ax, height, az, bx, height, bz], top);
        top += 9;
        topUvs.set([u(centreX), v(centreZ), u(ax), v(az), u(bx), v(bz)], uv);
        uv += 6;
        sidePositions.set([ax, height, az, ax, base, az, bx, base, bz, ax, height, az, bx, base, bz, bx, height, bz], side);
        // Lit from the front right, so a block reads as a block without any lights in the scene.
        const length = Math.hypot(bx - ax, bz - az) || 1;
        const normalX = -(bz - az) / length;
        const normalZ = (bx - ax) / length;
        const shade = 0.58 + 0.36 * Math.max(0, normalX * 0.5 + normalZ * 0.866);
        for (let vertex = 0; vertex < 6; vertex += 1) {
          // Darker towards the foot.
          const foot = vertex === 1 || vertex === 2 || vertex === 4 ? 0.82 : 1;
          sideColors.set([color.r * shade * foot, color.g * shade * foot, color.b * shade * foot], side + vertex * 3);
        }
        side += 18;
      }
    });

    const topGeometry = new BufferGeometry();
    topGeometry.setAttribute("position", new BufferAttribute(topPositions, 3));
    topGeometry.setAttribute("uv", new BufferAttribute(topUvs, 2));
    const tops = new Mesh(topGeometry, new MeshBasicMaterial({ map: texture }));
    tops.userData = { pick: "tops", sheet: sheet.index };
    const sideGeometry = new BufferGeometry();
    sideGeometry.setAttribute("position", new BufferAttribute(sidePositions, 3));
    sideGeometry.setAttribute("color", new BufferAttribute(sideColors, 3));
    const sides = new Mesh(sideGeometry, new MeshBasicMaterial({ vertexColors: true }));
    sides.userData = { pick: "sides", sheet: sheet.index };
    this.content.add(tops, sides);
    this.pickables.push(tops, sides);
  }

  /** A see-through picture lying flat: the glass of a sheet, or the name written on it. */
  private flatPicture(texture: CanvasTexture, width: number, depth: number): Mesh {
    const plane = new PlaneGeometry(width, depth);
    plane.rotateX(-Math.PI / 2);
    return new Mesh(
      plane,
      new MeshBasicMaterial({
        map: texture,
        transparent: true,
        side: DoubleSide,
        depthWrite: false,
        blending: CustomBlending,
        blendEquation: AddEquation,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
        blendSrcAlpha: OneFactor,
        blendDstAlpha: OneMinusSrcAlphaFactor,
      }),
    );
  }

  /** The diagram's name, lying on its sheet. Whether it shows is decided for every frame. */
  private addTitle(sheet: SpaceSheet, title: SheetPictures["title"], texture: CanvasTexture) {
    const mesh = this.flatPicture(texture, title.width, title.height);
    const x = sheet.x + title.x + title.width / 2;
    const z = sheet.z + title.y + title.height / 2;
    mesh.position.set(x, sheet.y + 0.5, z);
    mesh.renderOrder = 1.5;
    mesh.visible = false;
    mesh.userData.viewId = sheet.viewId;
    this.content.add(mesh);
    this.titles.set(sheet.viewId, { mesh, x: sheet.x + title.x, y: sheet.y, z, size: title.height });
  }

  /** The edge of every sheet as a line: it stays a clear line from any distance, which the picture on the sheet does not. */
  private addSheetOutlines(model: SpaceModel) {
    const palette = this.palette!;
    const segments: number[] = [];
    const colors: number[] = [];
    const color = new Color();
    for (const sheet of model.sheets) {
      const before = segments.length;
      pushOutline(roundedOutline(sheet.x + 3, sheet.z + 3, sheet.width - 6, sheet.height - 6, SHEET_CORNER, 6), sheet.y, segments);
      color.set(sheet.isMetamodel ? palette.metamodel : palette.model);
      for (let index = before; index < segments.length; index += 3) colors.push(color.r, color.g, color.b);
    }
    if (segments.length === 0) return;
    const outlines = new LineSegments2(
      new LineSegmentsGeometry().setPositions(segments).setColors(colors),
      new LineMaterial({ linewidth: 1.5, vertexColors: true, transparent: true, opacity: 0.7, depthWrite: false }),
    );
    outlines.renderOrder = 2;
    this.content.add(outlines);
  }

  /** A faint plate under each floor's sheets: what lies on one plate is one layer. */
  private addFloors(model: SpaceModel) {
    const palette = this.palette!;
    for (const floor of model.floors) {
      const margin = floorMargin(model, floor);
      if (margin === 0) continue;
      const tint = new Color(floor.projects.every((project) => project.isMetamodel) ? palette.metamodel : palette.model);
      const width = floor.maxX - floor.minX + 2 * margin;
      const depth = floor.maxZ - floor.minZ + 2 * margin;
      const radius = 70;
      const shape = new Shape();
      shape.moveTo(-width / 2 + radius, -depth / 2);
      shape.lineTo(width / 2 - radius, -depth / 2);
      shape.quadraticCurveTo(width / 2, -depth / 2, width / 2, -depth / 2 + radius);
      shape.lineTo(width / 2, depth / 2 - radius);
      shape.quadraticCurveTo(width / 2, depth / 2, width / 2 - radius, depth / 2);
      shape.lineTo(-width / 2 + radius, depth / 2);
      shape.quadraticCurveTo(-width / 2, depth / 2, -width / 2, depth / 2 - radius);
      shape.lineTo(-width / 2, -depth / 2 + radius);
      shape.quadraticCurveTo(-width / 2, -depth / 2, -width / 2 + radius, -depth / 2);
      const geometry = new ShapeGeometry(shape, 8);
      geometry.rotateX(-Math.PI / 2);
      const plate = new Mesh(
        geometry,
        new MeshBasicMaterial({ color: tint, transparent: true, opacity: palette.dark ? 0.1 : 0.055, side: DoubleSide, depthWrite: false }),
      );
      const centreX = (floor.minX + floor.maxX) / 2;
      const centreZ = (floor.minZ + floor.maxZ) / 2;
      plate.position.set(centreX, floor.y - 10, centreZ);
      plate.renderOrder = 0;
      this.content.add(plate);

      const outline = shape.getPoints(8);
      const segments: number[] = [];
      for (let index = 0; index < outline.length; index += 1) {
        const a = outline[index];
        const b = outline[(index + 1) % outline.length];
        segments.push(centreX + a.x, floor.y - 10, centreZ - a.y, centreX + b.x, floor.y - 10, centreZ - b.y);
      }
      const border = new LineSegments2(
        new LineSegmentsGeometry().setPositions(segments),
        new LineMaterial({ color: tint.getHex(), linewidth: 1.2, transparent: true, opacity: 0.45, depthWrite: false }),
      );
      this.content.add(border);
    }
  }

  private linkPoints(model: SpaceModel, link: SpaceLink): { from: Vector3; to: Vector3 } | null {
    const a = model.elements.get(link.from);
    const b = model.elements.get(link.to);
    if (!a || !b) return null;
    const pa = elementPosition(model, a);
    const pb = elementPosition(model, b);
    // Between floors the line leaves the upper sheet from below and lands on top of the lower element.
    if (pa.base > pb.base + 1) return { from: new Vector3(pa.x, pa.base - 1, pa.z), to: new Vector3(pb.x, pb.top + 1, pb.z) };
    if (pb.base > pa.base + 1) return { from: new Vector3(pb.x, pb.base - 1, pb.z), to: new Vector3(pa.x, pa.top + 1, pa.z) };
    return { from: new Vector3(pa.x, pa.top + 1, pa.z), to: new Vector3(pb.x, pb.top + 1, pb.z) };
  }

  private lines(model: SpaceModel, links: SpaceLink[], look: { width: number; opacity: number; dashed: boolean }): LineSegments2 | null {
    const positions: number[] = [];
    const colors: number[] = [];
    const color = new Color();
    for (const link of links) {
      const ends = this.linkPoints(model, link);
      if (!ends) continue;
      const before = positions.length;
      curve(ends.from, ends.to, positions);
      color.set(link.color);
      for (let index = before; index < positions.length; index += 3) colors.push(color.r, color.g, color.b);
    }
    if (positions.length === 0) return null;
    const geometry = new LineSegmentsGeometry().setPositions(positions).setColors(colors);
    const material = new LineMaterial({
      linewidth: look.width,
      vertexColors: true,
      transparent: true,
      opacity: look.opacity,
      depthWrite: false,
      dashed: look.dashed,
      dashSize: 18,
      gapSize: 14,
    });
    const object = new LineSegments2(geometry, material);
    if (look.dashed) object.computeLineDistances();
    object.renderOrder = 2;
    return object;
  }

  private addLinks(model: SpaceModel) {
    this.typeLines = this.lines(model, model.links.filter((link) => link.kind === "type"), { width: 1.3, opacity: 0.4, dashed: false });
    this.sameLines = this.lines(model, model.links.filter((link) => link.kind === "same"), { width: 1.5, opacity: 0.6, dashed: true });
    if (this.typeLines) this.content.add(this.typeLines);
    if (this.sameLines) this.content.add(this.sameLines);
  }

  private applyOptions() {
    const focused = Boolean(this.selected ?? this.hovered);
    const stats = this.model?.stats;
    if (this.typeLines) {
      this.typeLines.visible = this.options.typeLinks;
      // The more lines, the fainter each: together they stay a veil, not a wall. With an element
      // in focus its own lines are drawn again, strongly, and the rest step back.
      (this.typeLines.material as LineMaterial).opacity = focused ? 0.1 : Math.max(0.22, 0.5 - (stats?.typeLinks ?? 0) / 700);
    }
    if (this.sameLines) {
      this.sameLines.visible = this.options.sameLinks;
      (this.sameLines.material as LineMaterial).opacity = focused ? 0.16 : Math.max(0.3, 0.62 - (stats?.sameLinks ?? 0) / 400);
    }
    this.controls.autoRotate = this.options.autoRotate;
  }

  /** Rings around the element in focus, its other appearances, its type and its type's other elements, and their lines. */
  private rebuildHighlight() {
    this.highlight.traverse((object) => {
      const mesh = object as Partial<Mesh>;
      mesh.geometry?.dispose();
      (mesh.material as Material | undefined)?.dispose();
    });
    this.highlight.clear();
    const model = this.model;
    const palette = this.palette;
    const focusKey = this.selected ?? this.hovered;
    this.applyOptions();
    if (!model || !palette || !focusKey) return;
    const focus = model.elements.get(focusKey);
    if (!focus) return;

    const involved = new Set<string>(model.appearances.get(focus.nodeId) ?? [focusKey]);
    if (focus.isType) {
      for (const element of model.elements.values()) {
        if (element.typeKey && model.elements.get(element.typeKey)?.nodeId === focus.nodeId) involved.add(element.key);
      }
    } else if (focus.typeKey) {
      const type = model.elements.get(focus.typeKey);
      for (const key of model.appearances.get(type?.nodeId ?? "") ?? []) involved.add(key);
    }

    const ring: number[] = [];
    const ringColors: number[] = [];
    const strong: number[] = [];
    const color = new Color();
    for (const key of involved) {
      const element = model.elements.get(key)!;
      const sheet = model.sheets[element.sheet];
      const target = key === focusKey ? strong : ring;
      pushOutline(rim(sheet, element), sheet.y + element.rise + 1.2, target);
      color.set(element.color);
      if (target === ring) for (let point = 0; point < RIM_POINTS * 2; point += 1) ringColors.push(color.r, color.g, color.b);
    }
    if (ring.length > 0) {
      this.highlight.add(
        new LineSegments2(
          new LineSegmentsGeometry().setPositions(ring).setColors(ringColors),
          new LineMaterial({ linewidth: 2.6, vertexColors: true, transparent: true, opacity: 0.95 }),
        ),
      );
    }
    if (strong.length > 0) {
      this.highlight.add(
        new LineSegments2(
          new LineSegmentsGeometry().setPositions(strong),
          new LineMaterial({ color: new Color(palette.primary).getHex(), linewidth: 4, transparent: true, opacity: 1 }),
        ),
      );
    }

    const links = model.links.filter(
      (link) =>
        involved.has(link.from) &&
        involved.has(link.to) &&
        (link.kind === "type" ? this.options.typeLinks : this.options.sameLinks),
    );
    const hotTypes = this.lines(model, links.filter((link) => link.kind === "type"), { width: 2.4, opacity: 0.95, dashed: false });
    const hotSame = this.lines(model, links.filter((link) => link.kind === "same"), { width: 2.4, opacity: 0.95, dashed: true });
    if (hotTypes) this.highlight.add(hotTypes);
    if (hotSame) this.highlight.add(hotSame);
    this.highlight.traverse((object) => {
      object.renderOrder = 3;
    });
  }

  // --- camera and drawing ---

  private moveCamera(position: Vector3, target: Vector3, animate: boolean) {
    this.showingEverything = false;
    if (!animate) {
      this.tween = null;
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.update();
      this.invalidate();
      return;
    }
    this.tween = {
      fromPosition: this.camera.position.clone(),
      toPosition: position,
      fromTarget: this.controls.target.clone(),
      toTarget: target,
      start: performance.now(),
      duration: 750,
    };
  }

  private resize() {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.showingEverything) this.fit(false);
    this.invalidate();
  }

  private invalidate() {
    this.needsRender = true;
  }

  private draw() {
    // The nearer the camera is to what it looks at, the nearer it can see: keeps depth exact at every distance.
    const distance = this.camera.position.distanceTo(this.controls.target);
    this.camera.near = Math.min(400, Math.max(2, distance * 0.02));
    this.camera.far = distance * 6 + 60000;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    // A diagram's name shows on its sheet only where it comes out large enough to read.
    const height = this.host.clientHeight;
    const near = new Vector3();
    const far = new Vector3();
    for (const title of this.titles.values()) {
      near.set(title.x, title.y, title.z + title.size / 2).project(this.camera);
      far.set(title.x, title.y, title.z - title.size / 2).project(this.camera);
      const tall = Math.hypot(((near.x - far.x) * this.host.clientWidth) / 2, ((near.y - far.y) * height) / 2);
      title.mesh.visible = near.z < 1 && far.z < 1 && tall >= READABLE_TITLE;
    }
    this.renderer.render(this.scene, this.camera);
    this.onFrame?.();
  }

  private loop = (time: number) => {
    if (this.disposed) return;
    this.animation = requestAnimationFrame(this.loop);
    let dirty = this.needsRender;
    if (this.tween) {
      const t = Math.min(1, (time - this.tween.start) / this.tween.duration);
      const eased = easeInOut(Math.max(0, t));
      this.camera.position.lerpVectors(this.tween.fromPosition, this.tween.toPosition, eased);
      this.controls.target.lerpVectors(this.tween.fromTarget, this.tween.toTarget, eased);
      if (t >= 1) this.tween = null;
      dirty = true;
    }
    if (this.controls.update()) dirty = true;
    if (this.pendingHover) {
      const at = this.pendingHover;
      this.pendingHover = null;
      this.hover(at.x, at.y);
      dirty = dirty || this.needsRender;
    }
    if (!dirty) return;
    this.needsRender = false;
    this.draw();
  };

  // --- pointer ---

  /** What is under the pointer: an element, a diagram's written name (`title`), or only the sheet. */
  private pick(clientX: number, clientY: number): { element?: SpaceElement; sheet?: SpaceSheet; title?: boolean } {
    const model = this.model;
    if (!model) return {};
    const bounds = this.renderer.domElement.getBoundingClientRect();
    const pointer = new Vector2(((clientX - bounds.left) / bounds.width) * 2 - 1, -((clientY - bounds.top) / bounds.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickables, false)[0];
    if (hit && hit.faceIndex !== undefined && hit.faceIndex !== null) {
      const sheet = model.sheets[hit.object.userData.sheet as number];
      const perElement = hit.object.userData.pick === "tops" ? RIM_POINTS : RIM_POINTS * 2;
      const element = sheet?.elements[Math.floor(hit.faceIndex / perElement)];
      if (element) return { element, sheet };
    }
    const onSheet = this.raycaster.intersectObjects(this.sheetMeshes, false)[0];
    // A name counts only while it is written out, and only where no nearer sheet lies over it.
    const written: Mesh[] = [];
    for (const title of this.titles.values()) if (title.mesh.visible) written.push(title.mesh);
    const onTitle = this.raycaster.intersectObjects(written, false)[0];
    if (onTitle && (!onSheet || onTitle.distance <= onSheet.distance + 2)) {
      const sheet = model.sheets.find((candidate) => candidate.viewId === onTitle.object.userData.viewId);
      if (sheet) return { sheet, title: true };
    }
    if (onSheet) return { sheet: model.sheets[onSheet.object.userData.sheet as number] };
    return {};
  }

  private hover(clientX: number, clientY: number) {
    const { element, sheet, title } = this.pick(clientX, clientY);
    const key = element?.key ?? null;
    const bounds = this.host.getBoundingClientRect();
    const canvas = this.renderer.domElement;
    canvas.style.cursor = key || title ? "pointer" : "";
    // A written name acts like the name tag that stands in for it from further away.
    const hint = title && sheet ? `${sheet.name}: click to read it, double-click to open the diagram` : "";
    if (canvas.title !== hint) canvas.title = hint;
    if (key !== this.hovered) {
      this.hovered = key;
      // A selected element keeps the emphasis; hovering only names what is under the pointer.
      if (!this.selected) this.rebuildHighlight();
      this.invalidate();
    }
    this.events.onHover(key, key ? { x: clientX - bounds.left, y: clientY - bounds.top } : null);
  }

  private handlePointerDown = (event: PointerEvent) => {
    this.pointerDown = { x: event.clientX, y: event.clientY };
  };

  private handlePointerMove = (event: PointerEvent) => {
    // While the picture is dragged, nothing is hovered.
    if (event.buttons !== 0) return;
    this.pendingHover = { x: event.clientX, y: event.clientY };
  };

  private handlePointerUp = (event: PointerEvent) => {
    const down = this.pointerDown;
    this.pointerDown = null;
    if (!down || event.button !== 0 || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
    const { element, sheet, title } = this.pick(event.clientX, event.clientY);
    if (!element && title && sheet) this.focusSheetSoon(sheet.viewId);
    else this.events.onSelect(element?.key ?? null);
  };

  private handlePointerLeave = () => {
    this.pendingHover = null;
    if (this.hovered) {
      this.hovered = null;
      if (!this.selected) this.rebuildHighlight();
      this.invalidate();
    }
    this.events.onHover(null, null);
  };

  private handleDoubleClick = (event: MouseEvent) => {
    const { element, sheet, title } = this.pick(event.clientX, event.clientY);
    this.cancelFocusSoon();
    if (element) this.events.onOpenElement(element.key);
    else if (sheet && title) this.events.onOpenSheet(sheet.viewId);
    else if (sheet) this.focusSheet(sheet.viewId);
    else this.fit();
  };

  private preventDefault = (event: Event) => event.preventDefault();
}
