import { Box } from "lucide-react";
import { symbolIdOf } from "@shared/symbols";
import { useAllIcons } from "@/lib/all-icons";
import { getBundledIcon } from "@/lib/node-icons";
import { cn } from "@/lib/utils";
import { symbolClassName, useProjectSymbols } from "./ProjectSymbols";

/**
 * An element's icon, whatever its `icon` names: one of the project's symbols
 * (`custom:<id>`), a bundled icon, or any other Lucide icon, which is fetched
 * on first use. Unknown names and deleted symbols show the box.
 */
export function ElementIcon({
  name,
  className,
  style,
}: {
  name: string | null | undefined;
  className?: string;
  style?: React.CSSProperties;
}) {
  const symbols = useProjectSymbols();
  const symbolId = symbolIdOf(name);
  const bundled = symbolId ? undefined : getBundledIcon(name);
  const allIcons = useAllIcons(Boolean(name) && !symbolId && !bundled);

  if (symbolId) {
    const symbol = symbols.find(symbolId);
    if (symbol) {
      return (
        <span
          role="img"
          aria-label={symbol.name}
          data-symbol={symbol.id}
          className={cn("inline-block shrink-0", symbolClassName(symbol.id), className)}
          style={style}
        />
      );
    }
    return <Box className={className} style={style} />;
  }
  if (bundled || !name) {
    const Icon = bundled ?? Box;
    return <Icon className={className} style={style} />;
  }
  // Keeps the icon's place while the icon set is on its way.
  if (!allIcons) return <span className={cn("inline-block shrink-0", className)} style={style} />;
  const Icon = allIcons.get(name) ?? Box;
  return <Icon className={className} style={style} />;
}
