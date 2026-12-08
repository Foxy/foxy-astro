const INLINE = new Set(
  "a abbr b button code em i img input label select small span strong textarea time".split(
    " ",
  ),
);
const CONTROLS = new Set(["input", "select", "textarea"]);

/** Describes places where two inline elements, or an element and text, touch with no whitespace. */
export function runTogether(root: ParentNode): string[] {
  const found: string[] = [];
  const check = (parent: ParentNode) => {
    for (const el of parent.querySelectorAll("*")) {
      if (el instanceof HTMLTemplateElement) check(el.content);
      const label = (node: Element) =>
        `<${node.localName} ${node.getAttribute("data-foxy") ?? node.getAttribute("data-foxy-field") ?? node.getAttribute("data-foxy-action") ?? node.className}>`;
      const nodes = [...el.childNodes];
      nodes.forEach((node, i) => {
        const next = nodes[i + 1];
        if (!next) return;
        const isText = (n: Node) =>
          n.nodeType === 3 && /\S/.test(n.textContent ?? "");
        const space = (n: Node) =>
          n.nodeType === 3 && /^\s+$/.test(n.textContent ?? "");
        if (space(node) || space(next)) return;
        const a = node.nodeType === 1 ? (node as Element) : null;
        const b = next.nodeType === 1 ? (next as Element) : null;
        if (a && b && INLINE.has(a.localName) && INLINE.has(b.localName)) {
          // A label before its control is a pair of different kinds of thing.
          if (a.localName === "label" && CONTROLS.has(b.localName)) return;
          found.push(
            `${label(a)} then ${label(b)} in <${el.localName} ${el.className}>`,
          );
        } else if (
          a &&
          isText(next) &&
          INLINE.has(a.localName) &&
          !/^\s/.test(next.textContent!)
        ) {
          found.push(
            `${label(a)} then text in <${el.localName} ${el.className}>`,
          );
        } else if (
          b &&
          isText(node) &&
          INLINE.has(b.localName) &&
          !/\s$/.test(node.textContent!)
        ) {
          found.push(
            `text then ${label(b)} in <${el.localName} ${el.className}>`,
          );
        }
      });
    }
  };
  check(root);
  return found;
}
