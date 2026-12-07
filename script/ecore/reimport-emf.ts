/*
 * Reads the files EMF saved (script/ecore/check.sh) back into Symlit and
 * exports them again: the result must be the export EMF read. That is a
 * round trip through Eclipse EMF itself. Usage: tsx script/ecore/reimport-emf.ts <samples dir>
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { metamodelToEcore, modelToXmi, type EcoreSourceProject } from "../../shared/ecore-export";
import { ecoreToProjectFile, xmiToProjectFile } from "../../shared/ecore-import";
import { isMagicRelationType } from "../../shared/metamodel-setup";
import { projectFileSchema, type ProjectFileInput } from "../../shared/project-file";

/** Until Same as is part of Symlit (PR #36), an import leaves it out (with a note). */
const withoutSameAs = (ecore: string) =>
  isMagicRelationType("equivalence") ? ecore : ecore.replace(/\s*<eAnnotations source="urn:symlit:same-as"[\s\S]*?<\/eAnnotations>/g, "");

const dir = process.argv[2];
if (!dir) throw new Error("Usage: tsx script/ecore/reimport-emf.ts <samples dir>");

const sources = (file: ProjectFileInput) => {
  const parsed = projectFileSchema.parse(file);
  const asSource = (entry: (typeof parsed)["referencedMetamodels"] extends Array<infer E> | undefined ? E : never) =>
    ({ project: entry.project, views: entry.views }) as EcoreSourceProject;
  return { main: asSource(parsed), referenced: (parsed.referencedMetamodels ?? []).map(asSource) };
};
const read = (name: string) => readFileSync(path.join(dir, name), "utf8");

let failed = 0;
for (const name of readdirSync(dir).filter((file) => file.endsWith(".emf.ecore"))) {
  const base = name.replace(/\.emf\.ecore$/, "");
  const original = withoutSameAs(read(`${base}.ecore`));
  const back = sources(ecoreToProjectFile(read(name)).file);
  const ecoreSame = metamodelToEcore(back.main, back.referenced) === original;
  let xmiSame: boolean | null = null;
  if (existsSync(path.join(dir, `${base}.emf.xmi`))) {
    const originalXmi = read(`${base}.xmi`);
    const modelName = /the model "(.*)", an instance/.exec(originalXmi)?.[1] ?? "Imported model";
    const model = sources(xmiToProjectFile(read(`${base}.emf.xmi`), read(name), modelName).file);
    const strip = (xmi: string) => xmi.replace(/<!--.*-->\n/g, "");
    xmiSame = strip(modelToXmi(model.main, model.referenced)) === strip(originalXmi);
  }
  const ok = ecoreSame && xmiSame !== false;
  if (!ok) failed++;
  console.log(`round trip through EMF ${base}: Ecore ${ecoreSame ? "same" : "DIFFERENT"}${xmiSame === null ? "" : `, XMI ${xmiSame ? "same" : "DIFFERENT"}`}`);
}
process.exit(failed ? 1 : 0);
