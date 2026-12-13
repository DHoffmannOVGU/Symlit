import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatFlowTime } from "../utils/flow-schedule";

export interface CanvasFlowStatusCardProps {
  completed: boolean;
  startLabel?: string;
  endLabel?: string;
  currentTick: number;
  maxTick: number | null;
  /** The moment shown, in the unit of the behaviours' durations. */
  currentTime?: number | null;
  /** When the end element finishes. */
  endTime?: number | null;
}

export function CanvasFlowStatusCard({
  completed,
  startLabel,
  endLabel,
  currentTick,
  maxTick,
  currentTime = null,
  endTime = null,
}: CanvasFlowStatusCardProps) {
  return (
    <div className="absolute left-4 top-4 z-20" data-testid="flow-status-card">
      <Card className="w-[260px] shadow-lg">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">
            {completed ? "Flow completed" : "Flow in progress"}
          </CardTitle>
          <CardDescription className="text-xs">
            Time is in the unit of the behaviours&apos; duration attributes; a behaviour without one takes 1.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-1 text-xs">
          <div>
            <span className="font-semibold">Start:</span>{" "}
            {startLabel || "Not set"}
          </div>
          <div>
            <span className="font-semibold">End:</span>{" "}
            {endLabel || "Not set"}
            {endTime !== null && (
              <span data-testid="flow-end-time"> (done at t = {formatFlowTime(endTime)})</span>
            )}
          </div>
          <div>
            <span className="font-semibold">Time:</span>{" "}
            <span data-testid="flow-current-time">{currentTime !== null ? formatFlowTime(currentTime) : "–"}</span>
            <span className="text-muted-foreground">
              {" "}(step {currentTick}{maxTick !== null ? ` of ${maxTick}` : ""})
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
