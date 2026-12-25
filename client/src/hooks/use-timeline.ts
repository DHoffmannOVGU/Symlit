import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@shared/routes";
import type { TimelineMarker } from "@shared/timeline";
import { apiCall } from "@/lib/api-client";

/** The modeling timeline of a project: its steps and their session and domain groups. */
export function useTimeline(projectId: number) {
  return useQuery({
    queryKey: [api.timeline.get.path, projectId],
    queryFn: async () => apiCall(api.timeline.get, { params: { projectId } }),
    enabled: !!projectId,
  });
}

/**
 * A diagram as it was after the step the marker stands at. `latestStepId`
 * is part of the key: what "after step 7" looks like does not change, but a
 * restore can bring a deleted element of another project's metamodel back
 * into view, and the check is cheap.
 */
export function useTimelineFlow(projectId: number, viewId: number | undefined, marker: TimelineMarker, latestStepId: number) {
  return useQuery({
    ...timelineFlowQuery(projectId, viewId, marker, latestStepId),
    enabled: !!projectId && !!viewId && marker !== null,
    // While the next step loads, the step before stays on screen: the canvas
    // is not taken down and built again, only what changed appears or goes.
    // Not across diagrams: another diagram's earlier state would be wrong.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === projectId && previousQuery?.queryKey[2] === viewId ? previous : undefined,
  });
}

function timelineFlowQuery(projectId: number, viewId: number | undefined, marker: TimelineMarker, latestStepId: number) {
  return {
    queryKey: [api.timeline.flow.path, projectId, viewId, marker, latestStepId] as const,
    queryFn: async () => apiCall(api.timeline.flow, { params: { projectId, viewId: viewId!, step: marker! } }),
  };
}

/** Loads a step ahead of time, so that stepping onto it shows it at once. */
export function prefetchTimelineFlow(queryClient: QueryClient, projectId: number, viewId: number, marker: number, latestStepId: number) {
  return queryClient.prefetchQuery(timelineFlowQuery(projectId, viewId, marker, latestStepId));
}

/** The steps changed (a save, a new or deleted diagram, a placed element). */
export function invalidateTimeline(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: [api.timeline.get.path] });
}

/**
 * Restores the project to the state after a step (0: before the first).
 * Every diagram may have changed, also which diagrams exist.
 */
export function useRestoreTimeline(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (step: number) => apiCall(api.timeline.restore, { params: { projectId, step } }),
    onSuccess: async () => {
      await Promise.all(
        [
          api.timeline.get.path,
          api.views.list.path,
          api.views.get.path,
          api.flow.get.path,
          api.projects.graph.path,
          api.projects.balancesPreview.path,
          api.projects.list.path,
          api.patterns.list.path,
        ].map((path) => queryClient.invalidateQueries({ queryKey: [path] })),
      );
    },
  });
}

export function useStartTimelineSession(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name?: string) => apiCall(api.timeline.startSession, { params: { projectId }, body: name ? { name } : {} }),
    onSuccess: () => invalidateTimeline(queryClient),
  });
}

export function useStartTimelineDomain(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; color?: string; fromStepId?: number }) =>
      apiCall(api.timeline.startDomain, { params: { projectId }, body: input }),
    onSuccess: () => invalidateTimeline(queryClient),
  });
}

export function useUpdateTimelineGroup(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ groupId, ...input }: { groupId: number; name?: string; color?: string | null; sessionGroupId?: number | null }) =>
      apiCall(api.timeline.updateGroup, { params: { projectId, groupId }, body: input }),
    onSuccess: () => invalidateTimeline(queryClient),
  });
}

export function useEndTimelineGroup(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: number) => apiCall(api.timeline.endGroup, { params: { projectId, groupId } }),
    onSuccess: () => invalidateTimeline(queryClient),
  });
}

export function useDeleteTimelineGroup(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: number) => {
      await apiCall(api.timeline.deleteGroup, { params: { projectId, groupId } });
    },
    onSuccess: () => invalidateTimeline(queryClient),
  });
}

/** Groups sessions under a name. */
export function useCreateTimelineSessionGroup(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; sessionIds: number[] }) =>
      apiCall(api.timeline.createSessionGroup, { params: { projectId }, body: input }),
    onSuccess: () => invalidateTimeline(queryClient),
  });
}

/** Moves steps into another session, or into a new one made for them. */
export function useMoveTimelineSteps(projectId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { stepIds: number[]; sessionId?: number; newSessionName?: string }) =>
      apiCall(api.timeline.moveSteps, { params: { projectId }, body: input }),
    onSuccess: () => invalidateTimeline(queryClient),
  });
}
