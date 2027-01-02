import { writeLibraryFile } from "./common";
import { faultTreeFile } from "./fault-tree";
import { hazardAnalysisFile } from "./hazard-analysis";
import { pprFile } from "./ppr";
import { processFmeaFile } from "./process-fmea";
import { requirementsFile } from "./requirements";

/*
 * Writes the metamodel library, server/templates/library/*.json. Run it after
 * changing a library metamodel, and raise its version:
 *
 *   npx tsx script/library/build.ts
 */

writeLibraryFile("ppr", pprFile());
writeLibraryFile("requirements", requirementsFile());
writeLibraryFile("process-fmea", processFmeaFile());
writeLibraryFile("fault-tree", faultTreeFile());
writeLibraryFile("hazard-analysis", hazardAnalysisFile());
