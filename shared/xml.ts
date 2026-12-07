/*
 * A small XML reader for the files Symlit imports (Ecore and XMI): elements,
 * attributes, text, comments, CDATA and the predefined and numeric entities.
 * No DTDs or external entities: those are refused, so a file cannot make the
 * reader fetch or expand anything. Browser-safe.
 */

export interface XmlElement {
  /** The qualified name as written, e.g. `ecore:EPackage` or `eClassifiers`. */
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  text: string;
}

export class XmlError extends Error {}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x")) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    if (entity in ENTITIES) return ENTITIES[entity];
    throw new XmlError(`Unknown entity ${match}`);
  });
}

const NAME = /[A-Za-z_][\w.:-]*/y;

/** Parses a document and returns its root element. */
export function parseXml(source: string): XmlElement {
  const text = source.replace(/^\uFEFF/, "");
  let index = 0;
  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;

  const fail = (message: string): never => {
    const line = text.slice(0, index).split("\n").length;
    throw new XmlError(`${message} (line ${line})`);
  };

  const readName = () => {
    NAME.lastIndex = index;
    const match = NAME.exec(text);
    if (!match) fail("Expected a name");
    index = NAME.lastIndex;
    return match![0];
  };
  const skipSpace = () => {
    while (index < text.length && /\s/.test(text[index])) index++;
  };

  while (index < text.length) {
    const next = text.indexOf("<", index);
    const chunk = text.slice(index, next === -1 ? text.length : next);
    if (stack.length > 0) stack[stack.length - 1].text += decodeEntities(chunk);
    else if (chunk.trim()) fail("Text outside the root element");
    if (next === -1) break;
    index = next;

    if (text.startsWith("<?", index)) {
      const end = text.indexOf("?>", index);
      if (end === -1) fail("Unclosed processing instruction");
      index = end + 2;
    } else if (text.startsWith("<!--", index)) {
      const end = text.indexOf("-->", index);
      if (end === -1) fail("Unclosed comment");
      index = end + 3;
    } else if (text.startsWith("<![CDATA[", index)) {
      const end = text.indexOf("]]>", index);
      if (end === -1) fail("Unclosed CDATA section");
      if (stack.length === 0) fail("CDATA outside the root element");
      stack[stack.length - 1].text += text.slice(index + 9, end);
      index = end + 3;
    } else if (text.startsWith("<!", index)) {
      fail("Document type declarations are not supported");
    } else if (text.startsWith("</", index)) {
      index += 2;
      const name = readName();
      skipSpace();
      if (text[index] !== ">") fail(`Expected > after </${name}`);
      index++;
      const open = stack.pop();
      if (!open || open.name !== name) fail(`Unexpected </${name}>`);
    } else {
      index++;
      const element: XmlElement = { name: readName(), attributes: {}, children: [], text: "" };
      const parent = stack.length > 0 ? stack[stack.length - 1] : null;
      if (parent) parent.children.push(element);
      else if (root) fail("A second root element");
      else root = element;
      for (;;) {
        skipSpace();
        if (text.startsWith("/>", index)) {
          index += 2;
          break;
        }
        if (text[index] === ">") {
          index++;
          stack.push(element);
          break;
        }
        const attribute = readName();
        skipSpace();
        if (text[index] !== "=") fail(`Expected = after ${attribute}`);
        index++;
        skipSpace();
        const quote = text[index];
        if (quote !== '"' && quote !== "'") fail(`Expected a quoted value for ${attribute}`);
        const end = text.indexOf(quote, index + 1);
        if (end === -1) fail(`Unclosed value of ${attribute}`);
        const raw = text.slice(index + 1, end);
        if (raw.includes("<")) fail(`< in the value of ${attribute}`);
        // Line breaks and tabs in a value are spaces unless written as references.
        element.attributes[attribute] = decodeEntities(raw.replace(/[\t\n\r]/g, " "));
        index = end + 1;
      }
    }
  }
  if (stack.length > 0) fail(`<${stack[stack.length - 1].name}> is not closed`);
  if (!root) throw new XmlError("The file holds no XML element");
  return root;
}

/** The part of a qualified name after its prefix. */
export const localName = (name: string) => name.slice(name.indexOf(":") + 1);
