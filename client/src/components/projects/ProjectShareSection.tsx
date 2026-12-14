import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { apiRequest } from "@/lib/queryClient";
import { getAppConfig } from "@/lib/app-config";
import { api, buildUrl } from "@shared/routes";
import type { Project } from "@shared/schema";

const linkOf = (token: string) => `${window.location.origin}/s/${token}`;

/**
 * Public share link of a project (hosted edition). Anyone with the link sees
 * the project and can copy it into their own workspace; nothing can be
 * changed through it.
 */
export function ProjectShareSection({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(project.shareToken ?? null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (getAppConfig().edition !== "hosted") return null;

  const toggle = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const path = buildUrl(api.shares.enable.path, { id: project.id });
      if (on) {
        const response = await apiRequest("PUT", path);
        setToken(((await response.json()) as { shareToken: string }).shareToken);
      } else {
        await apiRequest("DELETE", path);
        setToken(null);
      }
      await queryClient.invalidateQueries({ queryKey: [api.projects.list.path] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The link could not be changed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-border/70 p-3" data-testid="section-project-share">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="switch-project-share" className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-muted-foreground" />
          Public link
        </Label>
        <Switch
          id="switch-project-share"
          checked={token !== null}
          disabled={busy}
          onCheckedChange={(on) => void toggle(on)}
          data-testid="switch-project-share"
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {token
          ? "Anyone with this link can look at the project and copy it into their own workspace. They cannot change yours. Turn it off to end the link."
          : "Off: only you can see this project."}
      </p>
      {token ? (
        <div className="flex gap-2">
          <Input readOnly value={linkOf(token)} onFocus={(event) => event.target.select()} data-testid="input-share-link" />
          <Button
            type="button"
            variant="outline"
            size="icon"
            title="Copy link"
            aria-label="Copy link"
            onClick={() => {
              void navigator.clipboard?.writeText(linkOf(token)).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
