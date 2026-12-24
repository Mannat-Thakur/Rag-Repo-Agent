import fs from 'fs/promises';

const TARGET_CHUNK_CHARS = 700; // ~150-200 tokens, the sweet spot for retrieval precision
const MIN_CHUNK_CHARS = 200;    // don't cut at a blank line if it would leave a tiny chunk
const OVERLAP_CHARS = 80;       // trailing lines repeated at the start of the next chunk

// Split text into lines, remembering each line's real line number.
// A single line longer than the target (minified code, data) is cut into
// pieces that all point back to the same line number.
function toLines(text) {
  const out = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (raw.length <= TARGET_CHUNK_CHARS) {
      out.push({ text: raw, line: i + 1 });
      return;
    }
    for (let p = 0; p < raw.length; p += TARGET_CHUNK_CHARS) {
      out.push({ text: raw.slice(p, p + TARGET_CHUNK_CHARS), line: i + 1 });
    }
  });
  return out;
}

const isBlank = (l) => l.text.trim() === '';

function chunkLines(lines) {
  const chunks = [];
  let start = 0;

  while (start < lines.length) {
    // 1) grow the chunk line by line until the size target
    let end = start;
    let size = 0;
    let breakAt = -1; // last blank line seen: a natural place to cut
    let sizeAtBreak = 0;
    while (end < lines.length && size + lines[end].text.length + 1 <= TARGET_CHUNK_CHARS) {
      if (isBlank(lines[end])) {
        breakAt = end;
        sizeAtBreak = size;
      }
      size += lines[end].text.length + 1;
      end++;
    }
    if (end === start) end = start + 1; // a line exactly at the limit still forms a chunk

    // 2) unless the file ended, prefer cutting at a blank line
    //    (a paragraph or function boundary)
    const reachedEnd = end >= lines.length;
    if (!reachedEnd && breakAt > start && sizeAtBreak >= MIN_CHUNK_CHARS) end = breakAt;

    // 3) emit the chunk, trimming blank lines at its edges
    let from = start;
    let to = end;
    while (from < to && isBlank(lines[from])) from++;
    while (to > from && isBlank(lines[to - 1])) to--;
    if (to > from) {
      chunks.push({
        content: lines.slice(from, to).map((l) => l.text).join('\n'),
        startLine: lines[from].line,
        endLine: lines[to - 1].line,
      });
    }
    if (reachedEnd) break;

    // 4) the next chunk starts a few lines back (overlap) but always moves forward
    let next = end;
    let overlap = 0;
    while (next > start + 1 && overlap + lines[next - 1].text.length + 1 <= OVERLAP_CHARS) {
      next--;
      overlap += lines[next].text.length + 1;
    }
    start = Math.max(next, start + 1);
  }
  return chunks;
}

// Read a file and return its chunks with citation metadata attached.
export async function chunkFile(fileEntry) {
  const text = await fs.readFile(fileEntry.fullPath, 'utf-8');
  return chunkLines(toLines(text)).map((chunk, index) => ({
    content: chunk.content,
    metadata: {
      relativePath: fileEntry.relativePath,
      chunkIndex: index,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
    },
  }));
}