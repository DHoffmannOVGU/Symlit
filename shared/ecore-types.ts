/*
 * What is kept of an Ecore file that another tool wrote, so that a model
 * exported again is still an instance of that tool's metamodel (#655): the
 * package's namespace (`ecore` in shared/metamodel-setup.ts), and here the data
 * type of its numbers and which of the two features every Symlit element has
 * (name, description) a class has.
 */

/** Ecore's data types for numbers and yes/no beside those Symlit writes, by the Java class behind them. */
const DATA_TYPES: Record<string, { java: string; kind: "number" | "boolean"; whole?: true }> = {
  EInt: { java: "int", kind: "number", whole: true },
  EIntegerObject: { java: "java.lang.Integer", kind: "number", whole: true },
  ELong: { java: "long", kind: "number", whole: true },
  ELongObject: { java: "java.lang.Long", kind: "number", whole: true },
  EShort: { java: "short", kind: "number", whole: true },
  EShortObject: { java: "java.lang.Short", kind: "number", whole: true },
  EByte: { java: "byte", kind: "number", whole: true },
  EByteObject: { java: "java.lang.Byte", kind: "number", whole: true },
  EBigInteger: { java: "java.math.BigInteger", kind: "number", whole: true },
  EFloat: { java: "float", kind: "number" },
  EFloatObject: { java: "java.lang.Float", kind: "number" },
  EDoubleObject: { java: "java.lang.Double", kind: "number" },
  EBigDecimal: { java: "java.math.BigDecimal", kind: "number" },
  EBooleanObject: { java: "java.lang.Boolean", kind: "boolean" },
};

/** The data type to keep with an attribute of this kind, from its Ecore name or Java class; undefined for the one Symlit writes anyway. */
export function keptDataType(dataType: string, kind: unknown): string | undefined {
  const name = Object.hasOwn(DATA_TYPES, dataType) ? dataType : Object.keys(DATA_TYPES).find((key) => DATA_TYPES[key].java === dataType);
  return name && DATA_TYPES[name].kind === kind ? name : undefined;
}

export const isWholeNumberType = (name: string | undefined) => name !== undefined && Object.hasOwn(DATA_TYPES, name) && DATA_TYPES[name].whole === true;

/** The namespaces that Symlit gives a metamodel by its name. */
export const SYMLIT_NAMESPACE = "urn:symlit:metamodel:";

/** A name that Ecore, Java and Symlit's own references into the file take as it is. */
export const isPlainName = (name: string) => /^[A-Za-z_]\w*$/.test(name);

/** Prefixes that mean something else in the files. */
export const isFreePrefix = (prefix: string) => /^[A-Za-z_][\w.-]*$/.test(prefix) && !/^(xml|xmi$|xsi$|ecore$)/i.test(prefix);

/** `data.ecore` of a type read from another tool's file: which of name and description its class has. */
export function ownFeaturesOf(data: Record<string, unknown>): string[] | undefined {
  const { ecore } = data;
  const features = typeof ecore === "object" && ecore !== null ? (ecore as { features?: unknown }).features : undefined;
  return Array.isArray(features) ? features.filter((feature): feature is string => typeof feature === "string") : undefined;
}
