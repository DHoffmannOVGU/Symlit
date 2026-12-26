import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { formatTimeAgo } from "@/lib/dates";
import { Box, Copy, Eye, Layers, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getAppConfig } from "@/lib/app-config";
import { noteCopyAsked, takeCopyAsked } from "@/lib/share-copy";
import { setShareViewToken } from "@/lib/share-view";
import { api, buildUrl, sharedProjectSummarySchema } from "@shared/routes";
import type { ProjectType } from "@shared/schema";

// The diagram renderers load only when a diagram is opened.
const SharedDiagramView = lazy(() =>
  import("@/components/shares/SharedDiagramView").then((module) => ({ default: module.SharedDiagramView })),
);

const COPY_PARAM = "copy";

/**
 * What a public share link shows: the project's name, description and
 * diagrams, and a button that copies it into the visitor's own workspace
 * (made on the way, for a browser that has none yet).
 */
export default function SharedProject() {
  const { token = "" } = useParams<{ token: string }>();
  const [, setLocation] = useLocation();
  const [copyState, setCopyState] = useState<"idle" | "copying" | "failed">("idle");
  const [copyError, setCopyError] = useState<string | null>(null);
  const autoCopied = useRef(false);
  const appConfig = getAppConfig();
  const [openViewId, setOpenViewId] = useState<number | null>(null);

  // Reads of the diagram renderers carry the link while this page is open.
  useEffect(() => {
    setShareViewToken(token);
    return () => setShareViewToken(null);
  }, [token]);

  const live = useQuery({
    queryKey: [api.shares.project.path, token],
    retry: false,
    queryFn: async () => {
      const response = await fetch(buildUrl(api.shares.project.path, { token }), { credentials: "include" });
      if (!response.ok) return null;
      return api.shares.project.responses[200].parse(await response.json());
    },
  });

  const summary = useQuery({
    queryKey: [api.shares.get.path, token],
    retry: false,
    queryFn: async () => {
      const response = await fetch(buildUrl(api.shares.get.path, { token }), { credentials: "include" });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`The shared project could not be loaded (${response.status}).`);
      return sharedProjectSummarySchema.parse(await response.json());
    },
  });

  const openCopy = async () => {
    setCopyState("copying");
    setCopyError(null);
    try {
      const me = await fetch(api.auth.me.path, { credentials: "include" });
      if (me.status === 401) {
        // No workspace (or not signed in) yet: get one, then come back and copy.
        const body = (await me.json().catch(() => null)) as { signInUrl?: string } | null;
        if (body?.signInUrl) {
          noteCopyAsked(token);
          const back = `/s/${token}?${COPY_PARAM}=1`;
          window.location.assign(`${body.signInUrl}?then=${encodeURIComponent(back)}`);
          return;
        }
      }
      if (!me.ok) throw new Error("Your workspace could not be reached.");
      const file = await fetch(buildUrl(api.shares.file.path, { token }), { credentials: "include" });
      if (!file.ok) throw new Error("This link is not shared (anymore).");
      const imported = await fetch(api.projects.import.path, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: await file.text(),
      });
      const result = (await imported.json().catch(() => null)) as
        | { project?: { id: number }; firstViewId?: number | null; message?: string }
        | null;
      if (!imported.ok || !result?.project) throw new Error(result?.message ?? "The copy could not be made.");
      setLocation(
        result.firstViewId ? `/project/${result.project.id}/view/${result.firstViewId}` : `/project/${result.project.id}`,
      );
    } catch (error) {
      setCopyState("failed");
      setCopyError(error instanceof Error ? error.message : String(error));
    }
  };

  // Back from making a workspace: copy right away, if the button was pressed here.
  useEffect(() => {
    if (autoCopied.current || !summary.data) return;
    if (new URLSearchParams(window.location.search).get(COPY_PARAM) === "1") {
      autoCopied.current = true;
      window.history.replaceState(null, "", `/s/${token}`);
      if (takeCopyAsked(token)) void openCopy();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary.data, token]);

  const project = summary.data;
  const openView = summary.data?.diagrams.find((diagram) => diagram.id === openViewId);
  return (
    <div className="min-h-screen bg-slate-50 p-4 dark:bg-slate-950 sm:p-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Link2 className="h-4 w-4" />
          Shared with Symlit
        </div>
        {summary.isLoading ? (
          <p className="text-sm text-muted-foreground" role="status">
            Loading…
          </p>
        ) : !project ? (
          <Card>
            <CardHeader>
              <CardTitle>This link is not shared (anymore)</CardTitle>
              <CardDescription>
                {summary.error instanceof Error
                  ? summary.error.message
                  : "Its owner has turned the link off, or it was never shared. Ask them for a new one."}
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <Card data-testid="card-shared-project">
            <CardHeader>
              <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground">
                {project.projectType === "metamodel" ? <Layers className="h-4 w-4" /> : <Box className="h-4 w-4" />}
                {project.projectType === "metamodel" ? "Metamodel" : "Model"}
                {project.updatedAt ? (
                  <span className="normal-case tracking-normal">
                    · changed {formatTimeAgo(project.updatedAt)}
                  </span>
                ) : null}
              </div>
              <CardTitle className="text-2xl" data-testid="text-shared-project-name">
                {project.name}
              </CardTitle>
              {project.description ? <CardDescription>{project.description}</CardDescription> : null}
            </CardHeader>
            <CardContent className="space-y-5">
              {project.metamodels.length > 0 ? (
                <p className="text-sm">
                  <span className="text-muted-foreground">Builds on: </span>
                  {project.metamodels.join(", ")}
                </p>
              ) : null}
              <div>
                <h2 className="mb-2 text-sm font-semibold">Diagrams</h2>
                {project.diagrams.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No diagrams yet.</p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {project.diagrams.map((diagram, index) => {
                      const view = live.data ? diagram : undefined;
                      return (
                        <li key={`${diagram.name}-${index}`}>
                          <button
                            type="button"
                            className={`flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted/60 disabled:cursor-default disabled:hover:bg-transparent ${
                              view && view.id === openViewId ? "bg-primary/5 font-medium" : ""
                            }`}
                            disabled={!view}
                            onClick={() => view && setOpenViewId(view.id === openViewId ? null : view.id)}
                            data-testid={`button-shared-diagram-${index}`}
                          >
                            <span className="flex items-center gap-2">
                              {view ? <Eye className="h-4 w-4 text-muted-foreground" /> : null}
                              {diagram.name}
                            </span>
                            <span className="text-muted-foreground">
                              {diagram.elements} elements · {diagram.relationships} relationships
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              <div className="space-y-2">
                <Button
                  onClick={() => void openCopy()}
                  disabled={copyState === "copying"}
                  data-testid="button-open-shared-copy"
                >
                  <Copy className="mr-2 h-4 w-4" />
                  {copyState === "copying" ? "Copying…" : "Open a copy"}
                </Button>
                <p className="text-xs text-muted-foreground">
                  The copy goes into your own workspace{project.metamodels.length > 0 ? ", with its metamodels" : ""}.
                  You can change it freely; the original stays as it is.
                </p>
                {copyError ? <p className="text-sm text-destructive">{copyError}</p> : null}
              </div>
            </CardContent>
          </Card>
        )}
        {project && live.data && openView ? (
          <div className="h-[70vh] overflow-hidden rounded-xl border bg-white shadow-sm" data-testid="panel-shared-diagram">
            <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading…</p>}>
              <SharedDiagramView
                key={openView.id}
                token={token}
                projectId={live.data.projectId}
                projectType={live.data.projectType as ProjectType}
                viewId={openView.id}
                viewName={openView.name}
                referencedMetamodels={live.data.referencedMetamodels}
              />
            </Suspense>
          </div>
        ) : null}
        <footer className="text-xs text-muted-foreground">
          Symlit {appConfig.version} · AGPL-3.0
          {appConfig.sourceUrl ? (
            <>
              {" · "}
              <a href={appConfig.sourceUrl} target="_blank" rel="noreferrer" className="hover:underline">
                Source code
              </a>
            </>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
