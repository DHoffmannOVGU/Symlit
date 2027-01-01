import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "@shared/routes";
import type { ValueList } from "@shared/value-lists";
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
        queryKey: [api.projects.get.path, variables.id],
      });
    },
  });
}

/** Keeps a project's own lists (#537). They are there when it is done, for the attribute that has values for one. */
export function useSaveValueLists(id: number) {
  const queryClient = useQueryClient();
  const { mutateAsync } = useUpdateProject();
  return useCallback(
    async (valueLists: ValueList[]) => {
      await mutateAsync({ id, valueLists });
      queryClient.setQueryData<Awaited<ReturnType<typeof apiCall<typeof api.projects.get>>>>([api.projects.get.path, id], (project) => project && { ...project, valueLists });
      await queryClient.invalidateQueries({ queryKey: [api.projects.graph.path] });
    },
    [id, mutateAsync, queryClient],
  );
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
    },
  });
}
