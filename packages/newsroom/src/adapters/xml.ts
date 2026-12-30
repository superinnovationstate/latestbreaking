/**
 * A small strict XML reader for agency feeds. It refuses DOCTYPE and ENTITY outright, so no entity can expand or
 * reach a file or an address (XXE, billion laughs), and it bounds size, depth and node count. It is not a general
 * XML parser: a document it does not understand is an error, never a guess.
 */
export interface XmlNode {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly (XmlNode | string)[];
}

const LIMITS = { characters: 5_000_000, depth: 24, nodes: 60_000, attributes: 40 } as const;
const NAME = "[A-Za-z_][A-Za-z0-9_.:-]*";
const TOKEN_RE = new RegExp(`<!--[\\s\\S]*?-->|<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|<\\?[\\s\\S]*?\\?>|<(/?)(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>|([^<]+)`, "y");
const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const isXmlChar = (code: number): boolean => code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);

function decode(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([A-Za-z]+));|&/gi, (_, hex?: string, decimal?: string, name?: string) => {
    const code = hex !== undefined ? parseInt(hex, 16) : decimal !== undefined ? Number(decimal) : null;
    if (code !== null) {
      if (!isXmlChar(code)) throw new Error("XML: invalid character reference");
      return String.fromCodePoint(code);
    }
    const known = name !== undefined && Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : undefined;
    if (known === undefined) throw new Error(`XML: unknown entity '${name ?? "&"}'`);
    return known;
  });
}

export function parseXml(bytes: Uint8Array): XmlNode {
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trimStart();
  if (source.length > LIMITS.characters) throw new Error("XML: the document is too large");
  // Checked on the whole text first, so no trick of nesting can hide one from the tokenizer.
  if (/<!\s*(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)/i.test(source)) throw new Error("XML: DOCTYPE and ENTITY declarations are refused");

  interface Open {
    readonly name: string;
    readonly attributes: Readonly<Record<string, string>>;
    readonly children: (XmlNode | string)[];
  }
  const root: Open = { name: "", attributes: {}, children: [] };
  const stack: Open[] = [root];
  let nodes = 0;
  TOKEN_RE.lastIndex = 0;
  while (TOKEN_RE.lastIndex < source.length) {
    const at = TOKEN_RE.lastIndex;
    const m = TOKEN_RE.exec(source);
    if (!m) throw new Error(`XML: not well formed at character ${at}`);
    const [, cdata, closing, name, attributeText, selfClosing, text] = m;
    const current = stack.at(-1)!;
    if (cdata !== undefined) {
      if (stack.length === 1) throw new Error("XML: CDATA outside the root element");
      current.children.push(cdata);
    } else if (text !== undefined) {
      if (stack.length > 1) current.children.push(decode(text));
      else if (text.trim() !== "") throw new Error("XML: text outside the root element");
    } else if (name !== undefined) {
      if (closing) {
        if (stack.length === 1 || current.name !== name || (attributeText ?? "") !== "" || selfClosing) throw new Error(`XML: </${name}> closes nothing`);
        stack.pop();
        continue;
      }
      nodes++;
      const pairs = [...(attributeText ?? "").matchAll(new RegExp(`(${NAME})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "g"))].map((a) => [a[1]!, decode(a[2] ?? a[3] ?? "")] as const);
      if (nodes > LIMITS.nodes || stack.length > LIMITS.depth || pairs.length > LIMITS.attributes) throw new Error("XML: the document is nested too deeply or has too many parts");
      const seenAttrs = new Set<string>();
      for (const [attr] of pairs) {
        if (seenAttrs.has(attr)) throw new Error(`XML: duplicate attribute '${attr}'`);
        seenAttrs.add(attr);
      }
      const node: Open = { name, attributes: Object.fromEntries(pairs), children: [] };
      current.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  if (stack.length > 1) throw new Error(`XML: <${stack.at(-1)!.name}> is never closed`);
  const [only, ...others] = root.children.filter((c) => typeof c !== "string");
  if (only === undefined || others.length > 0) throw new Error("XML: there must be one root element");
  return only;
}

export const childrenNamed = (node: XmlNode, name: string): readonly XmlNode[] => node.children.filter((c): c is XmlNode => typeof c !== "string" && c.name === name);
/** All text under a node, tags dropped. */
export const textOfNode = (node: XmlNode | undefined): string => (node === undefined ? "" : node.children.map((c) => (typeof c === "string" ? c : textOfNode(c))).join("")).replace(/\s+/g, " ").trim();
export const childText = (node: XmlNode, name: string): string => textOfNode(childrenNamed(node, name)[0]);
