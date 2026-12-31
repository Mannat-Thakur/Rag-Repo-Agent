import { simpleGit } from "simple-git";
import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import type { Dirent } from "fs";
import { config } from "../config/env.ts";
import type { RepoFile } from "../types.ts";

// Git must fail instead of asking for a password when a repo is missing or
// private. Nobody can answer the question, and it would block every later job.
process.env.GIT_TERMINAL_PROMPT = "0";
process.env.GCM_INTERACTIVE = "never";
const CLONE_SILENCE_LIMIT_MS = 5 * 60 * 1000; // stop a clone that shows no activity

// Clone folders are named "<process id>-<uuid>", so we can tell who is using them.
// Older versions used only the uuid.
const CLONE_DIR_PATTERN = /^(?:(\d+)-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const OLD_CLONE_MS = 24 * 60 * 60 * 1000;

// Extensions we consider meaningful for a code/docs RAG system.
// Images, binaries, fonts etc. would waste embedding calls for zero retrieval value.
const ALLOWED_EXTENSIONS = new Set([
  ".md",
  ".mdx",
  ".txt",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".py",
  ".java",
  ".go",
  ".rb",
  ".rs",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".json",
  ".yml",
  ".yaml",
]);

// Conventional files with no extension that are still meaningful.
// path.extname('README') returns '', so these are matched by exact name.
const ALLOWED_EXTENSIONLESS_NAMES = new Set([
  "README",
  "LICENSE",
  "CONTRIBUTING",
  "CHANGELOG",
  "Dockerfile",
  "Makefile",
]);

// Folders that are never useful to ingest.
const IGNORED_DIR_NAMES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "vendor",
  "__pycache__",
  ".venv",
  "coverage",
]);

// Lockfiles are allowed by extension (.json/.yaml) but are pure noise.
const IGNORED_FILE_NAMES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
]);

// Anything larger is likely generated or data, not hand-written source.
const MAX_FILE_SIZE_BYTES = 200 * 1024;

/**
 * Shallow-clones a public GitHub repo into a unique temp directory.
 * Returns the local path where it was cloned.
 */
export async function cloneRepo(repoUrl: string): Promise<string> {
  const cloneId = `${process.pid}-${randomUUID()}`;
  const targetDir = path.resolve(config.tmpCloneDir, cloneId);

  await fs.mkdir(targetDir, { recursive: true });

  try {
    const git = simpleGit({ timeout: { block: CLONE_SILENCE_LIMIT_MS } });
    await git.clone(repoUrl, targetDir, ["--depth", "1"]);
  } catch (err) {
    await cleanupClone(targetDir);
    throw err;
  }

  return targetDir;
}

/**
 * Walks a cloned repo and returns the files worth ingesting,
 * filtered by extension, ignored folders, ignored filenames and size.
 * relativePath is kept for citations later.
 */
export async function listRelevantFiles(rootDir: string): Promise<RepoFile[]> {
  const results: RepoFile[] = [];

  async function walk(currentDir: string): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIR_NAMES.has(entry.name)) continue;
        await walk(path.join(currentDir, entry.name));
        continue;
      }

      // Skip symlinks: a malicious repo could point one at our .env.
      if (!entry.isFile()) continue;

      if (IGNORED_FILE_NAMES.has(entry.name)) continue;

      const ext = path.extname(entry.name).toLowerCase();
      const isAllowedExt = ALLOWED_EXTENSIONS.has(ext);
      const isAllowedExtensionless =
        ext === "" && ALLOWED_EXTENSIONLESS_NAMES.has(entry.name);
      if (!isAllowedExt && !isAllowedExtensionless) continue;

      const fullPath = path.join(currentDir, entry.name);
      const stat = await fs.stat(fullPath);
      if (stat.size > MAX_FILE_SIZE_BYTES) continue;

      results.push({
        relativePath: path
          .relative(rootDir, fullPath)
          .split(path.sep)
          .join("/"),
        fullPath,
        sizeBytes: stat.size,
      });
    }
  }

  await walk(rootDir);
  return results;
}

/**
 * Deletes the temp clone once ingestion is done.
 */
export async function cleanupClone(localPath: string): Promise<void> {
  await fs.rm(localPath, { recursive: true, force: true });
}

// Node's file and process errors carry a code such as "ENOENT".
function hasErrorCode(err: unknown, code: string): boolean {
  return err instanceof Error && "code" in err && err.code === code;
}

function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0); // signal 0 only checks, it does not stop anything
    return true;
  } catch (err) {
    return !hasErrorCode(err, "ESRCH"); // no such process; any other error means it exists
  }
}

/**
 * Deletes clones left behind by a worker that was killed. A clone is only
 * deleted if it is over 24 hours old and the process that made it is gone.
 * Call this at startup, before this process makes any clones of its own.
 */
export async function deleteOldClones(): Promise<number> {
  const rootDir = path.resolve(config.tmpCloneDir);
  let entries: Dirent[];
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch (err) {
    if (hasErrorCode(err, "ENOENT")) return 0; // nothing has been cloned yet
    throw err;
  }

  let deleted = 0;
  for (const entry of entries) {
    // leave anything we did not create alone
    const match = CLONE_DIR_PATTERN.exec(entry.name);
    if (!match || !entry.isDirectory()) continue;

    // Our own id can only belong to an earlier process that had the same number.
    const pid = Number(match[1]);
    if (pid && pid !== process.pid && isProcessRunning(pid)) continue;

    const fullPath = path.join(rootDir, entry.name);
    const { mtimeMs } = await fs.stat(fullPath);
    if (Date.now() - mtimeMs < OLD_CLONE_MS) continue;

    await cleanupClone(fullPath);
    deleted += 1;
  }
  return deleted;
}

/**
 * Returns the commit SHA a clone points at, so citations can link to the
 * exact version of the code that was indexed.
 */
export async function getHeadSha(localPath: string): Promise<string> {
  return (await simpleGit(localPath).revparse(['HEAD'])).trim();
}
