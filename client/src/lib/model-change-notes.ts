/** What saving or restoring a metamodel changed in the models made from it, in a sentence each; empty when nothing did. */
export function modelChangeNotes({ relabeled = 0, followedTypeChanges = 0 }: { relabeled?: number; followedTypeChanges?: number }): string {
  return [
    relabeled > 0
      ? `${relabeled === 1 ? "1 relationship in models now carries" : `${relabeled} relationships in models now carry`} the new name.`
      : "",
    followedTypeChanges > 0
      ? `${followedTypeChanges === 1 ? "1 element in models now calculates" : `${followedTypeChanges} elements in models now calculate`} with the type's new formula or unit.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}
