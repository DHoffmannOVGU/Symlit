import { useMemo, useRef, useState } from "react";
import { ChevronDown, Plus, Search, Trash2 } from "lucide-react";
import { symbolIconName, symbolIdOf, type ProjectSymbol } from "@shared/symbols";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { searchIconNames, useAllIcons } from "@/lib/all-icons";
import { extendedNodeIcons, quickNodeIcons } from "@/lib/node-icons";
import { symbolFromFile } from "@/lib/symbol-upload";
import { cn } from "@/lib/utils";
import { ElementIcon } from "./ElementIcon";
import { useProjectSymbols } from "./ProjectSymbols";

const presetIcons = [...quickNodeIcons, ...extendedNodeIcons].map((entry) => entry.value);
/** Search results shown at once: twelve rows. */
const SEARCH_LIMIT = 84;

function IconTile({
  icon,
  title,
  active,
  onPick,
}: {
  icon: string;
  title: string;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={cn(
        "flex h-9 w-9 items-center justify-center rounded-md border border-transparent hover:bg-muted",
        active && "border-primary bg-primary/10 text-primary",
      )}
      onClick={onPick}
      data-testid={`button-icon-${icon}`}
    >
      <ElementIcon name={icon} className="h-4 w-4" />
    </button>
  );
}

const SectionLabel = ({ children }: { children: React.ReactNode }) => (
  <div className="px-1 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{children}</div>
);

/**
 * Picks an element's icon: one of the bundled icons, any Lucide icon by
 * search, or one of the project's symbols. Symbols are uploaded, renamed and
 * deleted here too.
 */
export function IconPicker({
  value,
  color,
  onChange,
}: {
  value: string | undefined;
  color: string;
  onChange: (icon: string) => void;
}) {
  const symbols = useProjectSymbols();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const searching = query.trim().length > 0;
  const allIcons = useAllIcons(open && searching);

  const selectedSymbolId = symbolIdOf(value);
  const selectedSymbol = selectedSymbolId ? symbols.find(selectedSymbolId) : undefined;
  const ownSelected = symbols.own.find((symbol) => symbol.id === selectedSymbolId);
  const everySymbol = useMemo(() => [...symbols.own, ...symbols.inherited], [symbols.own, symbols.inherited]);

  const wanted = query.trim().toLowerCase();
  const shownSymbols = searching ? everySymbol.filter((symbol) => symbol.name.toLowerCase().includes(wanted)) : everySymbol;
  const shownIcons = useMemo(() => {
    if (!searching) return presetIcons;
    // Until the full set has arrived, the bundled icons answer the search.
    return searchIconNames(allIcons?.names ?? presetIcons, query, SEARCH_LIMIT);
  }, [allIcons, query, searching]);

  const run = async (action: () => Promise<void>) => {
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not work.");
    }
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    void run(async () => {
      const symbol = await symbolFromFile(file);
      await symbols.save([...symbols.own, symbol]);
      onChange(symbolIconName(symbol.id));
    });
  };

  const change = (patch: Partial<ProjectSymbol>) => {
    if (!ownSelected) return;
    void run(() => symbols.save(symbols.own.map((symbol) => (symbol.id === ownSelected.id ? { ...symbol, ...patch } : symbol))));
  };

  const remove = () => {
    if (!ownSelected) return;
    setConfirmingDelete(false);
    void run(async () => {
      await symbols.save(symbols.own.filter((symbol) => symbol.id !== ownSelected.id));
      onChange("Box");
    });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setQuery("");
          setError("");
          setConfirmingDelete(false);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-9 max-w-full items-center gap-2 rounded-md border bg-background px-2.5 text-sm hover:bg-muted"
          data-testid="button-pick-icon"
        >
          <ElementIcon name={value} className="h-4 w-4" style={{ color }} />
          <span className="truncate">{selectedSymbol?.name ?? (selectedSymbolId ? "Box" : value || "Box")}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="flex max-h-[var(--radix-popover-content-available-height)] w-[296px] flex-col p-2"
        align="start"
        collisionPadding={8}
      >
        <div className="relative shrink-0">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search all icons"
            aria-label="Search all icons"
            className="h-9 pl-8"
            data-testid="input-icon-search"
          />
        </div>

        <div className="max-h-[280px] min-h-[76px] flex-1 overflow-y-auto">
          {(shownSymbols.length > 0 || (!searching && symbols.canEdit)) && (
            <>
              <SectionLabel>Your symbols</SectionLabel>
              <div className="grid grid-cols-7 gap-1" data-testid="grid-symbols">
                {shownSymbols.map((symbol) => (
                  <IconTile
                    key={symbol.id}
                    icon={symbolIconName(symbol.id)}
                    title={symbol.name}
                    active={selectedSymbolId === symbol.id}
                    onPick={() => onChange(symbolIconName(symbol.id))}
                  />
                ))}
                {!searching && symbols.canEdit && (
                  <button
                    type="button"
                    title="Upload a symbol (SVG or PNG)"
                    aria-label="Upload a symbol (SVG or PNG)"
                    className="flex h-9 w-9 items-center justify-center rounded-md border border-dashed border-muted-foreground/40 text-muted-foreground hover:border-muted-foreground/70 hover:bg-muted"
                    onClick={() => fileInput.current?.click()}
                    data-testid="button-upload-symbol"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                )}
              </div>
            </>
          )}

          <SectionLabel>Icons</SectionLabel>
          {shownIcons.length > 0 ? (
            <div className="grid grid-cols-7 gap-1" data-testid="grid-icons">
              {shownIcons.map((name) => (
                <IconTile key={name} icon={name} title={name} active={value === name} onPick={() => onChange(name)} />
              ))}
            </div>
          ) : (
            <p className="px-1 py-2 text-xs text-muted-foreground" data-testid="text-icon-search-empty">
              {searching && !allIcons ? "Loading icons…" : "No icon has that name. You can upload your own as SVG or PNG."}
            </p>
          )}
          {searching && shownIcons.length === SEARCH_LIMIT && (
            <p className="px-1 pt-2 text-xs text-muted-foreground">More icons match. Keep typing to narrow them down.</p>
          )}
        </div>

        <input
          ref={fileInput}
          type="file"
          accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(event) => {
            upload(event.target.files?.[0]);
            event.target.value = "";
          }}
          data-testid="input-upload-symbol"
        />

        {ownSelected && symbols.canEdit && (
          <div className="mt-2 shrink-0 space-y-2 border-t pt-2" data-testid="symbol-settings">
            <Input
              key={ownSelected.id}
              defaultValue={ownSelected.name}
              aria-label="Symbol name"
              className="h-8"
              maxLength={60}
              onBlur={(event) => {
                const name = event.target.value.trim();
                if (name && name !== ownSelected.name) change({ name });
                else event.target.value = ownSelected.name;
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              data-testid="input-symbol-name"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Switch
                  id="symbol-follow-colour"
                  checked={ownSelected.followColour}
                  onCheckedChange={(checked) => change({ followColour: Boolean(checked) })}
                  data-testid="switch-symbol-follow-colour"
                />
                <Label htmlFor="symbol-follow-colour" className="text-xs font-normal">
                  Use the element's colour
                </Label>
              </div>
              <button
                type="button"
                className={cn(
                  "inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-rose-600 hover:bg-rose-50",
                  confirmingDelete && "bg-rose-600 text-white hover:bg-rose-700",
                )}
                title="Delete this symbol from the project"
                onClick={() => (confirmingDelete ? remove() : setConfirmingDelete(true))}
                onBlur={() => setConfirmingDelete(false)}
                data-testid="button-delete-symbol"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {confirmingDelete ? "Delete for all elements?" : "Delete"}
              </button>
            </div>
          </div>
        )}
        {selectedSymbol && !ownSelected && (
          <p className="mt-2 border-t px-1 pt-2 text-xs text-muted-foreground">
            This symbol belongs to a metamodel and is changed there.
          </p>
        )}
        {error && (
          <p className="mt-2 px-1 text-xs text-rose-600" role="alert" data-testid="text-symbol-error">
            {error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
