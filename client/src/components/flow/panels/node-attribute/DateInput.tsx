import { useRef, type ComponentProps } from "react";
import { dateInputType } from "@shared/attribute-values";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * A date attribute's value: a date field that also shows a time of day the
 * stored value has. While it is being edited the field keeps its kind: a
 * date and time half cleared reads as empty, and would turn into a plain date.
 */
export function DateInput({ value, onBlur, onFocus, className, ...props }: Omit<ComponentProps<typeof Input>, "type"> & { value: string }) {
  const editedAs = useRef<ReturnType<typeof dateInputType> | null>(null);
  const type = value === "" && editedAs.current ? editedAs.current : dateInputType(value);
  return (
    <Input
      {...props}
      type={type}
      value={value}
      onFocus={(event) => {
        editedAs.current = type;
        onFocus?.(event);
      }}
      onBlur={(event) => {
        editedAs.current = null;
        onBlur?.(event);
      }}
      className={cn(className, type !== "date" && "w-auto min-w-[200px]")}
    />
  );
}
