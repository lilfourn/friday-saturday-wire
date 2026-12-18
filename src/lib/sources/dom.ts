import { type DefaultTreeAdapterTypes, parse } from "parse5";

export type Node = DefaultTreeAdapterTypes.Node;
export type Element = DefaultTreeAdapterTypes.Element;

export function parseHtml(html: string): DefaultTreeAdapterTypes.Document {
  return parse(html);
}

export function isElement(node: Node): node is Element {
  return "tagName" in node;
}

export function attr(element: Element, name: string): string {
  return element.attrs.find((a) => a.name === name)?.value ?? "";
}

function children(node: Node): Node[] {
  if (node.nodeName === "template") return (node as DefaultTreeAdapterTypes.Template).content.childNodes;
  return "childNodes" in node ? node.childNodes : [];
}

/**
 * Depth-first walk. Returning false from `visit` skips the element's subtree.
 */
export function walk(node: Node, visit: (element: Element) => boolean | void): void {
  for (const child of children(node)) {
    if (isElement(child)) {
      if (visit(child) === false) continue;
    }
    walk(child, visit);
  }
}

export function findAll(node: Node, predicate: (element: Element) => boolean): Element[] {
  const found: Element[] = [];
  walk(node, (element) => {
    if (predicate(element)) found.push(element);
  });
  return found;
}

/** Early-exit depth-first search: stops walking as soon as a matching descendant is found. */
export function hasDescendant(node: Node, predicate: (element: Element) => boolean): boolean {
  for (const child of children(node)) {
    if (isElement(child) && predicate(child)) return true;
    if (hasDescendant(child, predicate)) return true;
  }
  return false;
}

export function textContent(node: Node): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterTypes.TextNode).value;
  return children(node)
    .map((child) => textContent(child))
    .join("");
}

/** Every JSON-LD object in the document, with @graph arrays flattened. Malformed blocks are skipped. */
export function jsonLd(document: Node): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const collect = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      out.push(record);
      if (record["@graph"]) collect(record["@graph"]);
    }
  };
  for (const script of findAll(document, (e) => e.tagName === "script" && /ld\+json/i.test(attr(e, "type")))) {
    try {
      collect(JSON.parse(textContent(script)));
    } catch {
      // Publishers ship invalid JSON-LD often enough; the other signals still apply.
    }
  }
  return out;
}

export function hasType(record: Record<string, unknown>, types: readonly string[]): boolean {
  const type = record["@type"];
  const list = Array.isArray(type) ? type : [type];
  return list.some((t) => typeof t === "string" && types.includes(t));
}

/** schema.org image: a URL string, an ImageObject, or a list of either. */
export function ldImage(value: unknown): { url: string; width?: number; height?: number } | undefined {
  if (typeof value === "string") return { url: value };
  if (Array.isArray(value)) return ldImage(value[0]);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const url = typeof record.url === "string" ? record.url : typeof record.contentUrl === "string" ? record.contentUrl : "";
    if (!url) return undefined;
    const width = Number(record.width);
    const height = Number(record.height);
    return { url, ...(width > 0 ? { width } : {}), ...(height > 0 ? { height } : {}) };
  }
  return undefined;
}

export function ldString(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return ldString(value[0]);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return ldString(record["@id"] ?? record.url ?? "");
  }
  return "";
}
