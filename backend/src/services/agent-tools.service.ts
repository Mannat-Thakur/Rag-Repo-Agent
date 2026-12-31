import type { FunctionDeclaration } from '@google/genai';
import type { SearchResult } from '../types.ts';
import { embedQuery } from './embedding.service.ts';
import { getIndexedFiles, searchChunks } from './vectorstore.service.ts';

const SEARCH_LIMIT = 6;
const MAX_QUERY_CHARS = 500;
const MAX_LISTED_FILES = 200;
const MAX_READ_LINES = 200;
const MAX_READ_CHARS = 12000; // 200 very long lines could still flood the prompt
const FETCH_TIMEOUT_MS = 10000;

// Code the model may see. Lines from read_file have no score, so it is optional here.
export type Excerpt = Pick<
  SearchResult,
  'relativePath' | 'startLine' | 'endLine' | 'commitSha' | 'content'
> & { score?: number };

export type ToolResult =
  | { excerpts: Excerpt[]; totalLines?: number }
  | { files: string[]; totalMatches: number }
  | { error: string };

export type RunTool = (name: string | undefined, args: unknown) => Promise<ToolResult>;

// The model writes the arguments, so any of them can be missing or have the wrong
// type. "unknown" makes TypeScript refuse to use one until we have checked it.
type ToolArgs = Record<string, unknown>;

// Errors we raise on purpose; their messages are safe to show to the model.
class ToolError extends Error {}

// What the model is told about each tool. There is no repoId parameter:
// the model cannot choose which repository it reads.
export const toolDeclarations: FunctionDeclaration[] = [
  {
    name: 'search_code',
    description:
      'Search the repository by meaning. Returns the closest code excerpts with file paths and line numbers.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for, in plain words or code terms.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_files',
    description: `List indexed file paths in the repository, at most ${MAX_LISTED_FILES} at a time.`,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        prefix: {
          type: 'string',
          description: 'Only paths starting with this, e.g. "src/services/". Omit to list everything.',
        },
      },
    },
  },
  {
    name: 'read_file',
    description: `Read exact lines of one indexed file, at most ${MAX_READ_LINES} lines per call.`,
    parametersJsonSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Exact path as returned by list_files or search_code.' },
        start_line: { type: 'integer', description: 'First line, starting at 1. Default 1.' },
        end_line: { type: 'integer', description: 'Last line, included.' },
      },
      required: ['path'],
    },
  },
];

function parseLine(value: unknown, fallback: number, name: string): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new ToolError(`${name} must be a whole number, 1 or higher`);
  }
  return value;
}

// Download one file at the commit that was indexed, so line numbers match.
async function fetchFileLines(
  repoId: string,
  commitSha: string,
  filePath: string,
): Promise<string[]> {
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
  const url = `https://raw.githubusercontent.com/${repoId}/${commitSha}/${encodedPath}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (response.status === 404) throw new ToolError('This file is no longer available on GitHub');
  if (!response.ok) throw new Error(`GitHub returned ${response.status} for ${url}`);

  const lines = (await response.text()).split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop(); // a final newline is not an extra line
  return lines;
}

// Create the tools for one question. repoId comes from our own code and is
// fixed here; nothing in the model's arguments can change it.
export function createAgentTools(repoId: string): RunTool {
  let indexedFiles: Map<string, string | undefined> | undefined; // loaded on first use, then shared by all calls for this question
  async function loadIndexedFiles() {
    indexedFiles ??= await getIndexedFiles(repoId);
    return indexedFiles;
  }

  const tools: Record<string, (args: ToolArgs) => Promise<ToolResult>> = {
    async search_code({ query }) {
      if (typeof query !== 'string' || query.trim() === '' || query.length > MAX_QUERY_CHARS) {
        throw new ToolError(`query is required (max ${MAX_QUERY_CHARS} characters)`);
      }
      const found = await searchChunks(repoId, await embedQuery(query.trim()), SEARCH_LIMIT);
      return {
        excerpts: found.map(({ relativePath, startLine, endLine, commitSha, score, content }) => ({
          relativePath, startLine, endLine, commitSha, score, content,
        })),
      };
    },

    async list_files({ prefix }) {
      if (prefix !== undefined && prefix !== null && typeof prefix !== 'string') {
        throw new ToolError('prefix must be text');
      }
      const matches = [...(await loadIndexedFiles()).keys()]
        .filter((file) => file.startsWith(prefix ?? ''))
        .sort();
      return { files: matches.slice(0, MAX_LISTED_FILES), totalMatches: matches.length };
    },

    async read_file({ path, start_line, end_line }) {
      // The path must exactly match an indexed one. Anything else ("../.env",
      // absolute paths, unindexed files) is refused before any request is made.
      const files = await loadIndexedFiles();
      if (typeof path !== 'string' || !files.has(path)) {
        throw new ToolError('That path is not an indexed file. Use list_files to see valid paths.');
      }
      const commitSha = files.get(path);
      if (!commitSha) {
        throw new ToolError('This repository was indexed without a commit. Ingest it again.');
      }

      const start = parseLine(start_line, 1, 'start_line');
      const requestedEnd = parseLine(end_line, start + MAX_READ_LINES - 1, 'end_line');
      if (requestedEnd < start) throw new ToolError('end_line must not be before start_line');

      const lines = await fetchFileLines(repoId, commitSha, path);
      const firstLine = lines[start - 1]; // lines are counted from 1, the array from 0
      if (firstLine === undefined) throw new ToolError(`The file only has ${lines.length} lines`);
      const lastAllowed = Math.min(requestedEnd, start + MAX_READ_LINES - 1, lines.length);

      // Add whole lines until the size limit; always include at least one.
      let content = firstLine.slice(0, MAX_READ_CHARS);
      let end = start;
      for (const line of lines.slice(start, lastAllowed)) {
        if (content.length + line.length + 1 > MAX_READ_CHARS) break;
        content += `\n${line}`;
        end++;
      }

      // endLine and totalLines tell the model when there is more to read
      return {
        excerpts: [{ relativePath: path, startLine: start, endLine: end, commitSha, content }],
        totalLines: lines.length,
      };
    },
  };

  // Run one tool call. Failures come back as { error } so the model can recover.
  return async function runTool(name, args) {
    try {
      // hasOwn, so a name like "constructor" cannot reach something built into JavaScript
      const tool = name && Object.hasOwn(tools, name) ? tools[name] : undefined;
      if (!tool) throw new ToolError(`Unknown tool: ${name}`);
      return await tool(typeof args === 'object' ? { ...args } : {});
    } catch (err) {
      if (err instanceof ToolError) return { error: err.message };
      console.error(`Tool ${name} failed:`, err);
      return { error: 'The tool failed unexpectedly' };
    }
  };
}
