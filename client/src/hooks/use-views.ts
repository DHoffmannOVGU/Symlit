import { useQueries, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/routes";
import { apiCall } from "@/lib/api-client";
import type { InsertView, ModelRule } from "@shared/schema";
import { modelRulesOf } from "@shared/model-rules";

export function useViews(projectId: number) {
  return useQuery({
    queryKey: [api.views.list.path, projectId],
    queryFn: async () =>
      apiCall(api.views.list, { params: { projectId } }),
    enabled: !!projectId,
  });
}

type RuleDiagram = Parameters<typeof modelRulesOf>[0][number];

/** The rules of a model once the diagrams of all its projects are read, in the order the diagrams were made. */
const rulesOfProjects = (results: Array<{ data?: RuleDiagram[] }>) =>
  results.every((result) => result.data) ? modelRulesOf(results.flatMap((result) => result.data!).sort((a, b) => a.id - b.id)) : undefined;

/**
 * The rules written in a model, of all its diagrams (#530), those of linked
 * projects included. The list keeps its identity while the rules stay the
 * same, whatever else changes in a diagram.
 */
export function useModelRules(projectIds: number[], enabled: boolean) {
  return useQueries({
    queries: projectIds.map((projectId) => ({
      queryKey: [api.views.list.path, projectId],
      queryFn: async () => apiCall(api.views.list, { params: { projectId } }),
      enabled: enabled && !!projectId,
    })),
    combine: rulesOfProjects,
  });
}

/** After a change to rules: the diagrams they are stored with, which can be a linked project's, are read again. */
function refreshRules(queryClient: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [api.views.list.path] }),
    queryClient.invalidateQueries({ queryKey: [api.views.get.path] }),
  ]);
}

/** Adds, changes and takes out rules of a model; the others stay as they are stored. */
export function useUpdateModelRules() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ projectId, ...body }: { projectId: number; viewId: number; rules: ModelRule[]; removed: string[] }) =>
      apiCall(api.projects.updateModelRules, { params: { id: projectId }, body }),
    onSuccess: () => refreshRules(queryClient),
  });
}

/** The metamodels a model's rule can be moved to, read when asked for. */
export function useModelRuleDestinations(projectId: number, ruleId: string | null) {
  return useQuery({
    queryKey: [api.projects.modelRuleDestinations.path, projectId, ruleId],
    queryFn: async () =>
      apiCall(api.projects.modelRuleDestinations, { params: { id: projectId, ruleId: encodeURIComponent(ruleId!) } }),
    enabled: ruleId !== null,
    gcTime: 0,
    staleTime: 0,
  });
}

export function useMoveModelRule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ projectId, ruleId, metamodelId }: { projectId: number; ruleId: string; metamodelId: number }) =>
      apiCall(api.projects.moveModelRule, { params: { id: projectId, ruleId: encodeURIComponent(ruleId) }, body: { metamodelId } }),
    onSuccess: () => refreshRules(queryClient),
  });
}

export function useView(id: number) {
  return useQuery({
    queryKey: [api.views.get.path, id],
    queryFn: async () =>
      apiCall(api.views.get, { params: { id }, allowNotFound: true }),
    enabled: !!id,
  });
}

export function useCreateView() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ projectId, ...data }: InsertView) =>
      apiCall(api.views.create, { params: { projectId }, body: data }),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: [api.views.list.path, variables.projectId],
      });
      // A new diagram is a step of the modeling timeline.
      queryClient.invalidateQueries({ queryKey: [api.timeline.get.path] });
    },
  });
}

export function useUpdateView() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      projectId: _projectId,
      ...data
    }: { id: number; projectId: number } & Partial<InsertView>) =>
      apiCall(api.views.update, { params: { id }, body: data }),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: [api.views.list.path, variables.projectId],
      });
      queryClient.invalidateQueries({
        queryKey: [api.views.get.path, variables.id],
      });
      // A pattern is a diagram too: the sidebar's pattern list shows its name.
      queryClient.invalidateQueries({
        queryKey: [api.patterns.list.path, variables.projectId],
      });
      // The timeline names each step's diagram.
      queryClient.invalidateQueries({ queryKey: [api.timeline.get.path] });
    },
  });
}

export function useDeleteView() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id }: { id: number; projectId: number }) => {
      await apiCall(api.views.delete, { params: { id } });
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: [api.views.list.path, variables.projectId],
      });
      queryClient.invalidateQueries({
        queryKey: [api.patterns.list.path, variables.projectId],
      });
      // Deleting a diagram is a step of the modeling timeline (which also names diagrams).
      queryClient.invalidateQueries({ queryKey: [api.timeline.get.path] });
    },
  });
}
