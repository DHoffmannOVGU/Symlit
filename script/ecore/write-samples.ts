/*
 * Writes Ecore and XMI exports for checking them with Eclipse EMF
 * (script/ecore/check.sh): the export test fixture, and every project
 * template that has a metamodel. Usage: tsx script/ecore/write-samples.ts <dir>
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { metamodelToEcore, modelToXmi, type EcoreSourceProject } from "../../shared/ecore-export";
import { baseMetamodel, metamodel, model } from "../../shared/ecore-export.fixture";

const out = process.argv[2];
if (!out) throw new Error("Usage: tsx script/ecore/write-samples.ts <output dir>");
mkdirSync(out, { recursive: true });

writeFileSync(path.join(out, "fixture.ecore"), metamodelToEcore(metamodel, [baseMetamodel]));
writeFileSync(path.join(out, "fixture.xmi"), modelToXmi(model, [metamodel, baseMetamodel]));

const templates = path.resolve(import.meta.dirname, "../../server/templates");
for (const file of readdirSync(templates, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json"))) {
  const bundle = JSON.parse(readFileSync(path.join(templates, file), "utf8"));
  const main: EcoreSourceProject = { project: bundle.project, views: bundle.views ?? [] };
  const referenced: EcoreSourceProject[] = (bundle.referencedMetamodels ?? []).map((entry: EcoreSourceProject) => ({
    project: entry.project,
    views: entry.views ?? [],
  }));
  const name = file.replace(/\.json$/, "").replace(/[\\/]/g, "-");
  if (main.project.projectType === "metamodel") {
    writeFileSync(path.join(out, `${name}.ecore`), metamodelToEcore(main, referenced));
  } else if (referenced.length > 0) {
    const [first, ...rest] = referenced;
    writeFileSync(path.join(out, `${name}.ecore`), metamodelToEcore(first, rest));
    writeFileSync(path.join(out, `${name}.xmi`), modelToXmi(main, referenced));
  }
}
console.log(`Wrote the samples to ${out}`);
