import type { APIRequestContext } from "@playwright/test";

const attribute = (key: string, name: string, value = "") => ({ id: `${name}-${key}`, name, type: "number", unit: "", value });

/**
 * A model of a water supply and its metamodel: a Source feeds a Works, a Works
 * feeds a Zone. `lines`: the relationships drawn already, as [from, to, name].
 */
export async function createWaterSupply(request: APIRequestContext, lines: Array<[string, string, string]> = []) {
  const key = Math.random().toString(36).slice(2, 8);
  const node = (id: string, type: string, x: number, data: Record<string, unknown>) => ({ id: `${id}-${key}`, type, position: { x, y: 0 }, data });
  const element = (label: string, type: string, x: number, attributes: object[] = []) =>
    node(label, "part", x, { label, type, typeId: `mm:2:${type}-${key}`, attributes });
  const feeds = (from: string, to: string) => ({
    id: `${from}-${to}-${key}`,
    source: `${from}-${key}`,
    target: `${to}-${key}`,
    edgeType: "association",
    data: { edgeType: "association", label: "feeds", attributes: [attribute(key, "length")] },
  });
  const response = await request.post("/api/projects/import", {
    data: {
      export: { version: 1 },
      project: { id: 1, name: `Water ${key}`, projectType: "instance", referencedMetamodels: [2] },
      views: [
        {
          id: 11,
          name: "Main",
          nodes: [
            element("Well", "Source", 0, [attribute(key, "nitrate", "61")]),
            element("Plant", "Works", 420),
            element("Town", "Zone", 840),
          ],
          edges: lines.map(([source, target, label], index) => ({
            id: `line-${index}-${key}`,
            source: `${source}-${key}`,
            target: `${target}-${key}`,
            edgeType: "association",
            data: { edgeType: "association", label },
          })),
        },
      ],
      referencedMetamodels: [
        {
          project: { id: 2, name: `Water types ${key}`, projectType: "metamodel" },
          views: [
            {
              id: 21,
              name: "Types",
              nodes: [
                node("Source", "partdef", 0, { label: "Source", attributes: [attribute(key, "nitrate")] }),
                node("Works", "partdef", 420, { label: "Works", attributes: [] }),
                node("Zone", "partdef", 840, { label: "Zone", attributes: [] }),
              ],
              edges: [feeds("Source", "Works"), feeds("Works", "Zone")],
            },
          ],
        },
      ],
    },
  });
  if (!response.ok()) throw new Error(await response.text());
  const { project } = await response.json();
  const firstView = async (projectId: number) => (await (await request.get(`/api/projects/${projectId}/views`)).json())[0].id as number;
  const metamodelId = project.referencedMetamodels[0] as number;
  return {
    name: project.name as string,
    projectId: project.id as number,
    url: `/project/${project.id}/view/${await firstView(project.id)}`,
    metamodelUrl: `/project/${metamodelId}/view/${await firstView(metamodelId)}`,
    /** The messages of Validate over the saved model. */
    issues: async () => {
      const answer = await request.post(`/api/projects/${project.id}/validate`);
      return ((await answer.json()).issues as Array<{ message: string }>).map((issue) => issue.message);
    },
  };
}
