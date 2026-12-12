import { useState } from "react";
import { ArrowRight, Plus, Search, Settings2, Sparkles } from "lucide-react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PATTERN_NAME_PLACEHOLDER } from "@shared/routes";

export interface SidebarPattern {
  id: number;
  name: string;
  description?: string | null;
  /** The referenced metamodel the pattern comes from; unset for the project's own. */
  from?: string;
  /** The names of its elements. */
  elementLabels?: string[];
  /** Whether inserting asks for the name that fills `{name}`. */
  asksForName?: boolean;
}

export interface SidebarPatternPaletteProps {
  projectId: number;
  currentViewId?: number;
  /** Whether the open diagram can take patterns (a diagram of a model, not a pattern or a metamodel). */
  canInsert: boolean;
  /** Shown when patterns cannot be inserted here. */
  insertHint?: string;
  patterns: SidebarPattern[];
  isLoading: boolean;
  isError: boolean;
  onInsertPattern: (patternId: number, viewId: number, name?: string) => void;
  onConfigurePattern: (pattern: SidebarPattern) => void;
  /** Creates an empty pattern to draw; unset where the project cannot have its own. */
  onCreatePattern?: (pattern: { name: string; description?: string }) => Promise<void>;
  onNavigate: (event: React.MouseEvent, href: string) => void;
}

/** A search box appears once the list is longer than this. */
const SEARCH_FROM = 6;

const matches = (pattern: SidebarPattern, query: string) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [pattern.name, pattern.description ?? "", pattern.from ?? "", ...(pattern.elementLabels ?? [])].some(
    (text) => text.toLowerCase().includes(q),
  );
};

const summary = (pattern: SidebarPattern) => {
  const labels = pattern.elementLabels ?? [];
  const lines = [pattern.from ? `${pattern.name} (from ${pattern.from})` : pattern.name];
  if (pattern.description?.trim()) lines.push(pattern.description.trim());
  lines.push(
    labels.length === 0
      ? "No elements yet"
      : `${labels.length} element${labels.length === 1 ? "" : "s"}: ${labels.join(", ")}`,
  );
  return lines.join("\n");
};

export function SidebarPatternPalette({
  projectId,
  currentViewId,
  canInsert,
  insertHint = "Open a diagram to insert",
  patterns,
  isLoading,
  isError,
  onInsertPattern,
  onConfigurePattern,
  onCreatePattern,
  onNavigate,
}: SidebarPatternPaletteProps) {
  const [query, setQuery] = useState("");
  const [naming, setNaming] = useState<SidebarPattern | null>(null);
  const [copyName, setCopyName] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const visible = patterns.filter((pattern) => matches(pattern, query));

  const insert = (pattern: SidebarPattern) => {
    if (!canInsert || !currentViewId) return;
    if (pattern.asksForName) {
      setCopyName("");
      setNaming(pattern);
      return;
    }
    onInsertPattern(pattern.id, currentViewId);
  };

  const create = async () => {
    if (!onCreatePattern || !newName.trim()) return;
    setIsSaving(true);
    setCreateError(null);
    try {
      await onCreatePattern({ name: newName.trim(), description: newDescription.trim() || undefined });
      setCreating(false);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "The pattern could not be created.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SidebarGroup>
      <div className="mt-2 flex items-center justify-between border-t border-white/10 px-2 py-2">
        <SidebarGroupLabel className="flex h-auto items-center gap-2 p-0 text-xs font-bold uppercase tracking-wider text-white/60">
          <Sparkles className="h-3 w-3" />
          Patterns
        </SidebarGroupLabel>
        {onCreatePattern && (
          <button
            type="button"
            onClick={() => {
              setNewName("");
              setNewDescription("");
              setCreateError(null);
              setCreating(true);
            }}
            className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-white"
            title="New pattern"
            aria-label="New pattern"
            data-testid="button-new-pattern"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {patterns.length >= SEARCH_FROM && (
        <div className="relative mb-2 px-2">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-3 w-3 -translate-y-1/2 text-white/40" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a pattern"
            aria-label="Find a pattern"
            className="h-7 w-full rounded-md border border-white/10 bg-white/5 pl-7 pr-2 text-xs text-white placeholder:text-white/40 focus:outline-none focus:ring-1 focus:ring-white/30"
            data-testid="input-find-pattern"
          />
        </div>
      )}
      <SidebarGroupContent>
        <SidebarMenu>
          {isLoading && (
            <SidebarMenuItem>
              <SidebarMenuButton asChild className="text-white/60">
                <span>Loading patterns...</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {isError && (
            <SidebarMenuItem>
              <SidebarMenuButton asChild className="text-red-300">
                <span>Failed to load patterns</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {!isLoading && !isError && patterns.length === 0 && (
            <SidebarMenuItem>
              <SidebarMenuButton asChild className="text-white/60">
                <span>No patterns yet</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {patterns.length > 0 && visible.length === 0 && (
            <SidebarMenuItem>
              <SidebarMenuButton asChild className="text-white/60">
                <span>No pattern matches</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          {visible.map((pattern) => {
            const isActive = pattern.id === currentViewId;
            const count = pattern.elementLabels?.length;
            return (
              <SidebarMenuItem key={pattern.id} className="group/item">
                <SidebarMenuButton
                  asChild
                  isActive={isActive}
                  tooltip={summary(pattern)}
                  className={cn(
                    "pr-14 transition-all duration-200",
                    isActive
                      ? "bg-primary text-white hover:bg-primary/90"
                      : "text-white/70 hover:bg-white/5 hover:pl-3 hover:text-white",
                  )}
                >
                  {pattern.from ? (
                    <span
                      className="flex min-w-0 items-center gap-2"
                      data-testid={`library-pattern-${pattern.id}`}
                    >
                      <span className="truncate font-medium">
                        {pattern.name}
                      </span>
                      <span className="truncate text-[10px] text-white/60">
                        {pattern.from}
                      </span>
                    </span>
                  ) : (
                    <Link
                      href={`/project/${projectId}/view/${pattern.id}`}
                      onClick={(event) =>
                        onNavigate(
                          event,
                          `/project/${projectId}/view/${pattern.id}`,
                        )
                      }
                      className="flex min-w-0 items-center gap-2"
                      data-testid={`own-pattern-${pattern.id}`}
                    >
                      <span className="truncate font-medium">
                        {pattern.name}
                      </span>
                      {count !== undefined && (
                        <span className="shrink-0 text-[10px] text-white/50">{count}</span>
                      )}
                    </Link>
                  )}
                </SidebarMenuButton>
                <SidebarMenuAction
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    insert(pattern);
                  }}
                  disabled={!canInsert}
                  showOnHover
                  data-testid={`button-insert-pattern-${pattern.id}`}
                  className={cn(
                    pattern.from ? "right-1" : "right-7",
                    canInsert
                      ? "text-white/60 hover:bg-white/10 hover:text-white"
                      : "cursor-not-allowed text-white/20 hover:bg-transparent",
                  )}
                  title={canInsert ? "Insert pattern into this diagram" : insertHint}
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </SidebarMenuAction>
                {!pattern.from && (
                  <SidebarMenuAction
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onConfigurePattern(pattern);
                    }}
                    className="text-white/60 opacity-0 transition-opacity hover:bg-white/10 hover:text-white group-hover/item:opacity-100"
                    title="Configure pattern"
                    data-testid={`button-configure-pattern-${pattern.id}`}
                  >
                    <Settings2 className="h-4 w-4" />
                  </SidebarMenuAction>
                )}
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>

      <Dialog open={!!naming} onOpenChange={(open) => !open && setNaming(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!naming || !currentViewId) return;
              onInsertPattern(naming.id, currentViewId, copyName.trim() || undefined);
              setNaming(null);
            }}
          >
            <DialogHeader>
              <DialogTitle>Insert "{naming?.name}"</DialogTitle>
              <DialogDescription>
                The name fills {PATTERN_NAME_PLACEHOLDER} in the names of the inserted elements.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-4">
              <Label htmlFor="pattern-copy-name">Name</Label>
              <Input
                id="pattern-copy-name"
                autoFocus
                value={copyName}
                onChange={(event) => setCopyName(event.target.value)}
                placeholder="e.g. Housing"
                data-testid="input-pattern-copy-name"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNaming(null)}>
                Cancel
              </Button>
              <Button type="submit" data-testid="button-insert-named-pattern">
                Insert
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-[480px]">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <DialogHeader>
              <DialogTitle>New pattern</DialogTitle>
              <DialogDescription>
                A pattern opens as its own diagram. Draw the elements it should insert; write{" "}
                {PATTERN_NAME_PLACEHOLDER} in a name to have it filled in on insert.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="new-pattern-name">Name</Label>
                <Input
                  id="new-pattern-name"
                  autoFocus
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  placeholder="e.g. Screw joint"
                  data-testid="input-new-pattern-name"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-pattern-description">Description (optional)</Label>
                <Textarea
                  id="new-pattern-description"
                  value={newDescription}
                  onChange={(event) => setNewDescription(event.target.value)}
                  placeholder="When should this pattern be used?"
                  rows={2}
                />
              </div>
              {createError && <p className="text-sm text-destructive">{createError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!newName.trim() || isSaving} data-testid="button-create-pattern">
                Create pattern
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </SidebarGroup>
  );
}
