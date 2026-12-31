// Apply a change to the text of an answer, but not to `code` or ``` blocks, because
// there [1, 7] can be a real array.
function outsideCode(answer: string, change: (text: string) => string): string {
  return answer
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/) // odd positions are code
    .map((text, i) => (i % 2 === 1 ? text : change(text)))
    .join('');
}

const CITATION = /\[\s*\d+(?:\s*[,;]\s*\d+)*\s*\]/g; // [1] or [1, 7]

// The frontend links [n], so every number needs its own brackets. The prompt asks
// for that, but models do not always comply: turn "[1, 7]" and "[1], [7]" into "[1][7]".
export function normalizeCitations(answer: string): string {
  return outsideCode(answer, (text) =>
    text
      .replace(CITATION, (group) => (group.match(/\d+/g) ?? []).map((n) => `[${n}]`).join(''))
      .replace(/(\[\d+\])\s*,\s*(?=\[\d+\])/g, '$1'),
  );
}

// Remove citations completely. Numbers restart with every answer, so an old [3]
// would point to the wrong source in a new one.
export function removeCitations(answer: string): string {
  return outsideCode(answer, (text) => text.replace(new RegExp(`[ \\t]*${CITATION.source}`, 'g'), ''));
}
