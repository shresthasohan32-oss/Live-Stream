import fs from 'fs';
import path from 'path';

export function resolveDataDir(): string {
  const override = (process.env.EM_DATA_DIR || '').trim();
  const dir = override ? path.resolve(override) : path.resolve(process.cwd(), 'data');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // Caller surfaces write errors during actual persistence
  }
  return dir;
}

export const DATA_DIR = resolveDataDir();
