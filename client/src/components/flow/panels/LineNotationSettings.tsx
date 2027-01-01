import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { kindNotation, lineEnds, lineStyles, type LineEnd, type LineNotation, type LineStyle } from "@shared/line-notation";
import { isTypeLevelRelationType } from "@shared/metamodel-setup";
import { LineEndShape } from "../edges/LineEndShape";
import { DEFAULT_EDGE_STROKE_COLOR, getLineStyle } from "../utils/edge-utils";
import { Choice, SettingRow } from "./node-attribute/NodeStyleTab";

const lineLabels: Record<LineStyle, string> = { solid: "Solid", dashed: "Dashed", dotted: "Dotted" };
const endLabels: Record<LineEnd, string> = {
  none: "Nothing",
  arrow: "Open arrow",
  "arrow-filled": "Filled arrow",
  triangle: "Hollow triangle",
  diamond: "Hollow diamond",
  "diamond-filled": "Filled diamond",
  circle: "Hollow circle",
  "circle-filled": "Filled circle",
  slash: "Slash",
};

/** A short line with its ends, as the canvas draws them. */
function LineSample({ source = "none", target = "none", line = "solid", color = "currentColor", width = 2, length }: Partial<LineNotation> & { color?: string; width?: number; length: number }) {
  const scale = Math.min(width, 4);
  return (
    <svg width={length} height={24} viewBox={`0 0 ${length} 24`} aria-hidden="true">
      <line x1={2} y1={12} x2={length - 2} y2={12} stroke={color} strokeWidth={scale} strokeDasharray={getLineStyle(line)} />
      <g transform={`translate(2 12) rotate(180) scale(${scale * 0.75})`}>
        <LineEndShape end={source} paint={color} surface="hsl(var(--background))" />
      </g>
      <g transform={`translate(${length - 2} 12) scale(${scale * 0.75})`}>
        <LineEndShape end={target} paint={color} surface="hsl(var(--background))" />
      </g>
    </svg>
  );
}

/** How a metamodel's relationship is drawn, in the metamodel and in every model: its line, its ends and whether models name it. */
export function LineNotationSettings({
  edgeType,
  notation,
  color = DEFAULT_EDGE_STROKE_COLOR,
  width,
  onChange,
}: {
  edgeType: string;
  notation: LineNotation | undefined;
  color?: string;
  width: number;
  onChange: (notation: LineNotation) => void;
}) {
  const shown = { ...kindNotation(edgeType), ...notation };
  const change = (patch: LineNotation) => onChange({ ...notation, ...patch });
  return (
    <div className="space-y-4" data-testid="line-notation">
      <div className="flex justify-center rounded-lg border border-dashed bg-background p-4" data-testid="line-preview">
        <LineSample {...shown} color={color} width={width} length={220} />
      </div>
      <SettingRow label="Line">
        <Choice
          value={shown.line}
          options={lineStyles}
          label={(option) => lineLabels[option]}
          render={(option) => <LineSample line={option} length={36} />}
          onChange={(line) => change({ line })}
          testId="choice-line-style"
        />
      </SettingRow>
      {(["source", "target"] as const).map((end) => (
        <SettingRow key={end} label={end === "source" ? "Source end" : "Target end"}>
          <Choice
            value={shown[end]}
            options={lineEnds}
            label={(option) => endLabels[option]}
            render={(option) => <LineSample {...{ [end]: option }} length={36} />}
            onChange={(option) => change({ [end]: option })}
            testId={`choice-line-${end}`}
          />
        </SettingRow>
      ))}
      {!isTypeLevelRelationType(edgeType) && (
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor="line-name">Name on the lines of models</Label>
            <p className="text-xs text-muted-foreground">
              {shown.hideName ? "Models show it when a line is pointed at or selected." : "Turn off where the line alone says what it is."}
            </p>
          </div>
          <Switch id="line-name" checked={!shown.hideName} onCheckedChange={(checked) => change({ hideName: !checked })} data-testid="switch-line-name" />
        </div>
      )}
    </div>
  );
}
