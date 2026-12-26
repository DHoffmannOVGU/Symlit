import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/routes";
import { apiCall } from "@/lib/api-client";
import type { InsertProject } from "@shared/schema";

export function useProjects(userId: number | undefined) {
  return useQuery({
    queryKey: [api.projects.list.path, userId],
    queryFn: async () => {
      if (!userId) return [];
      return apiCall(api.projects.list);
    },
    enabled: !!userId,
  });
}

export function useProject(id: number) {
  return useQuery({
    queryKey: [api.projects.get.path, id],
    queryFn: async () =>
      apiCall(api.projects.get, { params: { id }, allowNotFound: true }),
    enabled: !!id,
  });
}

/** The project templates offered when creating a project (without "Blank project"). */
export function useProjectTemplates() {
  return useQuery({
    queryKey: [api.projectTemplates.list.path],
    queryFn: async () => apiCall(api.projectTemplates.list),
    staleTime: Infinity,
  });
}

/** The metamodel library: verified metamodels every user can copy. */
export function useMetamodelLibrary(enabled = true) {
  return useQuery({
    queryKey: [api.metamodelLibrary.list.path],
    queryFn: async () => apiCall(api.metamodelLibrary.list),
    staleTime: Infinity,
    enabled,
  });
}

/** Imports a project file (a JSON export): the project and the metamodels it brings. */
export function useImportProject() {
  const queryClient = useQueryClient();
  return useMutation({
    /** `useOwnMetamodels`: use the workspace's metamodels that are the file's, instead of adding copies (#58). */
    mutationFn: async ({ file, useOwnMetamodels }: { file: unknown; useOwnMetamodels?: boolean }) =>
      apiCall(api.projects.import, { body: file, ...(useOwnMetamodels ? { query: { useOwnMetamodels: "true" } } : {}) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [api.projects.list.path] });
    },
  });
}

/** Imports an Ecore model (metamodels) and/or a model as XMI. */
export function useImportEcore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: { ecore?: string; xmi?: string; name?: string }) => apiCall(api.projects.importEcore, { body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [api.projects.list.path] });
    },
  });
}

export function useUpdateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...data
    }: { id: number } & Partial<InsertProject> & {
        referencedMetamodels?: number[];
      }) =>
      apiCall(api.projects.update, { params: { id }, body: data }),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: [api.projects.list.path] });
      queryClient.invalidateQueries({
        // The metamodels of linked projects change together.
        queryKey: variables.referencedMetamodels ? [api.projects.get.path] : [api.projects.get.path, variables.id],
      });
    },
  });
}

/** Moves diagrams of a model into a new linked project, or into one that is linked already. */
export function useMoveDiagrams() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: { id: number; viewIds: number[]; name?: string; toProjectId?: number }) =>
      apiCall(api.projects.moveDiagrams, { params: { id }, body }),
    onSuccess: () => {
      // Not awaited: whoever has a moved diagram open follows it to its new project first.
      for (const path of [
        api.projects.list.path,
        api.projects.get.path,
        api.projects.graph.path,
        api.projects.sheets.path,
        api.projects.balancesPreview.path,
        api.views.list.path,
        api.views.get.path,
        api.flow.get.path,
        api.patterns.list.path,
        api.timeline.get.path,
        api.nodes.get.path,
      ]) {
        void queryClient.invalidateQueries({ queryKey: [path] });
      }
    },
  });
}

export function useDeleteProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, userId }: { id: number; userId: number }) => {
      await apiCall(api.projects.delete, { params: { id } });
      return { userId };
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: [api.projects.list.path, variables.userId],
      });
      // Elements that linked projects show have moved there.
      queryClient.invalidateQueries({ queryKey: [api.flow.get.path] });
      queryClient.invalidateQueries({ queryKey: [api.projects.graph.path] });
    },
  });
}
