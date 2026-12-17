import fs from 'node:fs';
import path from 'node:path';

// The documents uploaded in AI Terminal → Project knowledge (the team's templates live there).
const REPO_ROOT = path.resolve(__dirname, '..');
export const AI_DIR = process.env.AI_TERMINAL_DATA_DIR ? path.resolve(process.env.AI_TERMINAL_DATA_DIR) : path.join(REPO_ROOT, 'data', 'ai-terminal');
const INDEX = path.join(AI_DIR, 'context', 'index.json');

export interface KnowledgeFile { name: string; uploadedAt: string; file: string; missing: boolean }

/** The newest uploaded .xlsx whose name matches, or null. missing = listed but its file is gone. */
export function newestKnowledgeXlsx(name: RegExp): KnowledgeFile | null {
  let docs: Record<string, any>[] = [];
  try { docs = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch { /* no project knowledge yet */ }
  const t = docs.filter((d) => d.ext === 'xlsx' && name.test(String(d.name))).sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)))[0];
  if (!t) return null;
  const file = path.resolve(REPO_ROOT, t.file);
  return { name: t.name, uploadedAt: t.uploadedAt, file, missing: !fs.existsSync(file) };
}
