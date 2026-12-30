/**
 * Reading official documents as text: comparison that ignores typography, whole sentences, and tables.
 * Everything here is pure. Document text is data and is never evaluated.
 */

const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", dollar: "$", percnt: "%", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };

const codePoint = (n: number): string => (Number.isInteger(n) && n >= 0x20 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : " ");

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => codePoint(Number(decimal)))
    .replace(/&([a-z]+\d*);/gi, (_, name: string) => {
      const key = name.toLowerCase();
      return Object.hasOwn(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key]! : " ";
    });
}

function stripComments(html: string): string {
  let out = "";
  let pos = 0;
  for (;;) {
    const start = html.indexOf("<!--", pos);
    if (start < 0) return out + html.slice(pos);
    const end = html.indexOf("-->", start + 4);
    if (end < 0) return out + html.slice(pos);
    out += `${html.slice(pos, start)} `;
    pos = end + 3;
  }
}

export function stripTags(html: string, tags: readonly string[], replacement = " "): string {
  let current = html;
  for (const tag of tags) {
    const openRe = new RegExp(`<${tag}\\b`, "gi");
    const closeRe = new RegExp(`</${tag}\\s*>`, "gi");
    let out = "";
    let pos = 0;
    for (;;) {
      openRe.lastIndex = pos;
      const open = openRe.exec(current);
      if (!open) {
        current = out + current.slice(pos);
        break;
      }
      closeRe.lastIndex = open.index + open[0].length;
      const close = closeRe.exec(current);
      if (!close) {
        current = out + current.slice(pos);
        break;
      }
      out += current.slice(pos, open.index) + replacement;
      pos = close.index + close[0].length;
    }
  }
  return current;
}

const withoutCode = (html: string): string => stripTags(stripComments(html), ["script", "style", "svg"]);

/**
 * Reduces a page to its words and figures, so tags, quote styles, dashes and spacing cannot hide a match.
 * Entities are decoded twice because some agencies escape theirs twice.
 */
export function comparableText(html: string): string {
  const text = stripTags(html, ["script", "style", "svg"]).replace(/<[^>]+>/g, " ");
  return (decodeEntities(decodeEntities(text)).toLowerCase().match(/[a-z0-9$%]+(?:[.,][0-9]+)*/g) ?? []).join(" ");
}

/** Whole words only, so 5.51 is not found inside 15.51. */
export function containsPassage(documentText: string, quote: string): boolean {
  const passage = comparableText(quote);
  return passage !== "" && ` ${documentText} `.includes(` ${passage} `);
}

const BLOCK_END = /<\/(?:p|div|li|td|th|tr|h[1-6]|table|ul|ol|section|article|caption|pre|header|footer|nav|aside|blockquote)\s*>|<br\s*\/?>/gi;

/**
 * The text of a document, one block to a line. Offsets into this string locate a passage, so any change here
 * changes what a stored offset means.
 */
export function bodyText(html: string): string {
  return decodeEntities(withoutCode(html).replace(/\r/g, "").replace(/\n[ \t]*\n|_{5,}/g, "</p>").replace(/\s+/g, " ").replace(BLOCK_END, "\n").replace(/<[^>]+>/g, ""))
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n[ \n]*/g, "\n")
    .trim();
}

export interface TextSpan {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const ABBREVIATION = /\b(?:U\.S|Pub|L|Treas|Reg|No|Dr|Mr|Ms|Mrs|St|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|[A-Z])$/;

/** The sentences of a line, with their places in it. */
function sentenceSpans(line: string, offset: number): readonly TextSpan[] {
  const spans: TextSpan[] = [];
  let start = 0;
  const push = (end: number): void => {
    const raw = line.slice(start, end);
    const text = raw.trim();
    if (text !== "") spans.push({ text, start: offset + start + raw.indexOf(text), end: offset + start + raw.indexOf(text) + text.length });
    start = end;
  };
  for (const m of line.matchAll(/[.?!]["”)]?\s+(?!Eastern\b|\(?E[DS]?T\b)(?=[A-Z0-9$“"(])/g)) {
    // The full stop in "U.S. Treasury", "Pub. L. 119-21" or "Treas. Reg." ends no sentence.
    if (ABBREVIATION.test(line.slice(start, m.index))) continue;
    push(m.index + m[0].length);
  }
  push(line.length);
  return spans;
}

/** Whole sentences of a document's body: they start with a capital or figure, end with a stop, or with the semicolon of a list, and are not just a few words long. */
export function wholeSentences(text: string): readonly TextSpan[] {
  const out: TextSpan[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    out.push(...sentenceSpans(line, offset).filter((s) => isWholeSentence(s.text)));
    offset += line.length + 1;
  }
  return out;
}

export const isWholeSentence = (text: string): boolean => /^["“(]?[A-Z0-9$]/.test(text) && /[.?!;]["”)]?$/.test(text) && text.split(/\s+/).length >= 5;

export interface Table {
  readonly caption: string;
  /** Each row's cells, headers included, as plain text. */
  readonly rows: readonly (readonly string[])[];
}

const cellText = (html: string): string => decodeEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

export function tablesOf(html: string): readonly Table[] {
  return [...withoutCode(html).matchAll(/<table\b[\s\S]*?<\/table>/gi)].map(([table]) => ({
    caption: cellText(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i.exec(table)?.[1] ?? ""),
    rows: [...table.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].map(([row]) => [...row.matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => cellText(m[2]!))),
  }));
}
