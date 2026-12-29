import { CALENDAR, dateText, type Axis, type Run, type ShownAttribute } from "@shared/line-up";

export const count = (many: number, one: string, more = `${one}s`) => `${many.toLocaleString("en-US")} ${many === 1 ? one : more}`;

export const axisLabel = (axis: Axis) => (axis.id === CALENDAR ? "calendar: every date" : axis.unit ? `${axis.name} (${axis.unit})` : axis.name);

export const valueText = (value: string, unit: string) => {
  if (value === "") return "empty";
  const number = Number(value);
  const text = Number.isFinite(number) && Math.abs(number) >= 1000 ? Number(number.toPrecision(7)).toLocaleString("en-US") : value;
  return unit ? `${text} ${unit}` : text;
};

export const pointText = (at: number, date: boolean, unit: string) => (date ? dateText(at) : valueText(String(Number(at.toPrecision(4))), unit));

/** What a relationship does along an axis: "leads to something later, 9 of 10 times". */
export function runText(run: Run, date: boolean): string {
  const [up, down] = date ? ["later", "earlier"] : ["higher", "lower"];
  const moving = run.up + run.down;
  const same = run.level > 0 ? `, ${run.level} to the same` : "";
  if (run.usual === "level") return `always stays at the same ${date ? "date" : "value"}`;
  if (run.usual === null && run.up === 0) return `leads to something ${down}, ${run.down} of ${run.down} times${same}`;
  if (run.usual === null && run.down === 0) return `leads to something ${up}, ${run.up} of ${run.up} times${same}`;
  if (run.usual === null) return `${run.up} to something ${up}, ${run.down} to something ${down}${same}`;
  const [way, times] = run.usual === "up" ? [up, run.up] : [down, run.down];
  return times === moving ? `always leads to something ${way}${run.level > 0 ? " or to the same" : ""}` : `leads to something ${way}, ${times} of ${moving} times${same}`;
}

export const reasonText = (attribute: ShownAttribute) => `${attribute.name}: ${valueText(attribute.value, attribute.unit)}`;
