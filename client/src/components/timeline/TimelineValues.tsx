import { useMemo, useState } from "react";
import { TableProperties, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDiagramModel } from "@/components/flow/state/DiagramModelProvider";
import { cellOf, valueColumns, type EarlierElement } from "./timeline-values";

/**
 * An element as it was at a point of the timeline, to read (#200): its
 * description and every value, calculated ones as they were then. Nothing
 * here can be changed.
 */
export function TimelineElementDetails({
  element,
  onClose,
  note = "As it was at this point. Go back to now to change it.",
}: {
  element: EarlierElement;
  onClose: () => void;
  note?: string;
}) {
  return (
    <aside
      className="absolute bottom-3 right-3 top-14 z-20 flex w-80 max-w-[90%] flex-col overflow-hidden rounded-lg border bg-card shadow-xl"
      aria-label={`${element.name || "Element"} as it was`}
      data-testid="timeline-element-details"
    >
      <div className="flex items-start gap-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold" data-testid="timeline-element-name">
            {element.name || "Unnamed element"}
          </div>
          {element.type && <div className="text-xs text-muted-foreground">{element.type}</div>}
        </div>
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClose} aria-label="Close" data-testid="button-timeline-element-close">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
        {element.description && <p className="whitespace-pre-wrap text-muted-foreground">{element.description}</p>}
        {element.values.length === 0 ? (
          <p className="text-muted-foreground">No attributes.</p>
        ) : (
          <dl className="space-y-2">
            {element.values.map((value) => (
              <div key={value.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2" data-testid="timeline-element-value">
                <dt className="truncate text-muted-foreground" title={value.name}>
                  {value.name}
                  {value.calculated && <span className="ml-1 text-[10px] uppercase tracking-wide text-violet-700">calc</span>}
                </dt>
                <dd className="break-words font-medium">
                  {value.value === "" ? <span className="font-normal text-muted-foreground">not set</span> : value.value}
                  {value.value !== "" && value.unit && <span className="ml-1 font-normal text-muted-foreground">{value.unit}</span>}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">{note}</p>
    </aside>
  );
}

/** Every element of the earlier diagram with its values, one column per attribute, to read (#200). */
export function TimelineValuesTable({
  elements,
  onOpen,
  onClose,
}: {
  elements: EarlierElement[];
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const typeHeading = useDiagramModel().projectType === "metamodel" ? "Kind" : "Type";
  const [filter, setFilter] = useState("");
  const columns = useMemo(() => valueColumns(elements), [elements]);
  const shown = useMemo(() => {
    const key = filter.trim().toLowerCase();
    if (!key) return elements;
    return elements.filter((element) => `${element.name} ${element.type}`.toLowerCase().includes(key));
  }, [elements, filter]);
  return (
    <div className="absolute inset-0 top-12 z-20 flex flex-col bg-card" data-testid="timeline-values-table">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <TableProperties className="h-4 w-4 text-muted-foreground" />
        <span className="text-sm font-medium">Values as they were</span>
        <Input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={`Filter by name or ${typeHeading.toLowerCase()}`}
          className="ml-auto h-8 w-56"
          aria-label="Filter elements"
        />
        <Button variant="outline" size="sm" onClick={onClose} data-testid="button-timeline-table-close">
          Back to the diagram
        </Button>
      </div>
      <div className="flex-1 overflow-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>{typeHeading}</TableHead>
              {columns.map((column) => (
                <TableHead key={column}>{column}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((element) => (
              <TableRow key={element.id} className="cursor-pointer" onClick={() => onOpen(element.id)} data-testid="timeline-values-row">
                <TableCell className="font-medium">{element.name || "Unnamed element"}</TableCell>
                <TableCell className="text-muted-foreground">{element.type}</TableCell>
                {columns.map((column) => (
                  <TableCell key={column}>{cellOf(element, column)}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {shown.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">No elements.</p>}
      </div>
    </div>
  );
}
