/** What saving or restoring a metamodel changed in the models made from it, in a sentence each; empty when nothing did. */
export function modelChangeNotes({ relabeled = 0, followedTypeChanges = 0 }: { relabeled?: number; followedTypeChanges?: number }): string {
  return [
    relabeled > 0
      ? `${relabeled === 1 ? "1 relationship in models now carries" : `${relabeled} relationships in models now carry`} the new name.`
      : "",
    followedTypeChanges > 0
      ? `${followedTypeChanges === 1 ? "1 element in models now follows" : `${followedTypeChanges} elements in models now follow`} what changed in the type.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}
