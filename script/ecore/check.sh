#!/usr/bin/env bash
# Checks the Ecore/XMI export with Eclipse EMF itself: every sample metamodel
# must pass EMF's Diagnostician (the Ecore constraints), and every sample
# model must load as instances of it and pass validation (bounds, types).
# Then EMF saves them again, and Symlit must read EMF's files back to the
# same export (a round trip through EMF).
# Needs Java 11+ and network access to Maven Central for the EMF jars.
set -euo pipefail
cd "$(dirname "$0")/../.."
work="${1:-$(mktemp -d)}"
jars="$work/jars"
mkdir -p "$jars"
for artifact in \
  org.eclipse.emf.common/2.30.0/org.eclipse.emf.common-2.30.0.jar \
  org.eclipse.emf.ecore/2.36.0/org.eclipse.emf.ecore-2.36.0.jar \
  org.eclipse.emf.ecore.xmi/2.37.0/org.eclipse.emf.ecore.xmi-2.37.0.jar; do
  [ -f "$jars/$(basename "$artifact")" ] || curl -sSfL -o "$jars/$(basename "$artifact")" "https://repo1.maven.org/maven2/org/eclipse/emf/$artifact"
done
classpath="$(ls "$jars"/*.jar | tr '\n' ':')"
javac -d "$work" -cp "$classpath" script/ecore/EmfCheck.java
npx tsx script/ecore/write-samples.ts "$work/samples"
failed=0
for ecore in "$work"/samples/*.ecore; do
  xmi="${ecore%.ecore}.xmi"
  if [ -f "$xmi" ]; then set -- "$ecore" "$xmi"; else set -- "$ecore"; fi
  java -DsaveTo="$work/samples" -cp "$classpath:$work" EmfCheck "$@" || failed=1
done
npx tsx script/ecore/reimport-emf.ts "$work/samples" || failed=1
exit $failed
