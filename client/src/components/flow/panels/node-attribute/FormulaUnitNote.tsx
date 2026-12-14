/** The unit a formula works out, when the attribute has none of its own, and units that do not fit (#56). */
export function FormulaUnitNote({
  state,
  unit,
  index,
}: {
  state?: { calculatedUnit?: string; unitProblems?: string[] };
  unit: string;
  index: number;
}) {
  const calculated = !unit.trim() && state?.calculatedUnit ? state.calculatedUnit : "";
  if (!calculated && !state?.unitProblems?.length) return null;
  return (
    <div className="space-y-1 text-[11px]">
      {calculated ? (
        <p className="text-muted-foreground" data-testid={`formula-calculated-unit-${index}`}>
          The formula gives {calculated}. Set it as the unit to show it with the value.
        </p>
      ) : null}
      {state?.unitProblems?.map((problem) => (
        <p key={problem} className="text-amber-700" data-testid={`formula-unit-warning-${index}`}>
          Units may be off: {problem}.
        </p>
      ))}
    </div>
  );
}
