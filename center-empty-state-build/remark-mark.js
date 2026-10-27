// An inert Markdown extension: only plain text nodes can become <mark> elements.
export default function remarkMark() {
  return tree => {
    const pending = [tree];
    let visited = 0, marked = 0;
    while (pending.length && visited++ < 60000 && marked < 2000) {
      const node = pending.pop();
      if (!Array.isArray(node.children) || ['code', 'inlineCode', 'html', 'link', 'linkReference'].includes(node.type)) continue;
      const children = [];
      for (const child of node.children) {
        if (marked >= 2000 || child.type !== 'text' || typeof child.value !== 'string' || !child.value.includes('==')) { children.push(child); continue; }
        const expression = /==((?:(?!==)[^\r\n])+)==/g;
        let match, offset = 0;
        while (marked < 2000 && (match = expression.exec(child.value))) {
          if (!match[1].trim()) continue;
          if (match.index > offset) children.push({ type: 'text', value: child.value.slice(offset, match.index) });
          children.push({ type: 'mark', data: { hName: 'mark' }, children: [{ type: 'text', value: match[1] }] });
          marked++;
          offset = expression.lastIndex;
        }
        if (offset < child.value.length) children.push({ type: 'text', value: child.value.slice(offset) });
      }
      node.children = children;
      for (let index = children.length - 1; index >= 0; index--) if (children[index].type !== 'mark') pending.push(children[index]);
    }
  };
}
