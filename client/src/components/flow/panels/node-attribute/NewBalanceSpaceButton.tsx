import { NO_BALANCE_SPACE } from "@shared/related-formula";
import { Button } from "@/components/ui/button";

/** The next step for a Stock that has no value because its element is in no balance space (#552). */
export function NewBalanceSpaceButton({ pending, onClick }: { pending: string | undefined; onClick?: () => void }) {
  if (!onClick || !pending?.endsWith(NO_BALANCE_SPACE)) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="mt-1 h-7 text-xs"
      title="Applies and saves this element, and opens a new balance space with it inside, over a time span"
      onClick={onClick}
      data-testid="button-new-balance-space"
    >
      Follow it over time…
    </Button>
  );
}
