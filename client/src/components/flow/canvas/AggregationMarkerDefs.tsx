import { LineEndShape } from "../edges/LineEndShape";
import { LINE_END_MARKER_IDS, type DrawnLineEnd } from "../utils/edge-utils";

/** The shapes that stand at the ends of relationships, in the colour of their line. Arrow heads are React Flow's own. */
export function AggregationMarkerDefs() {
  return (
    <svg className="absolute h-0 w-0">
      <defs>
        {(Object.keys(LINE_END_MARKER_IDS) as DrawnLineEnd[]).map((end) => (
          <marker
            key={end}
            id={LINE_END_MARKER_IDS[end]}
            viewBox="-12 -8 12 16"
            markerWidth="12"
            markerHeight="16"
            markerUnits="strokeWidth"
            orient="auto-start-reverse"
            refX="0.4"
            refY="0"
          >
            <LineEndShape end={end} paint="context-stroke" surface="hsl(var(--background))" />
          </marker>
        ))}
      </defs>
    </svg>
  );
}
