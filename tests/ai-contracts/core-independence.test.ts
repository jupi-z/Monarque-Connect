import { readdir, readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

async function collectTypeScriptFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return collectTypeScriptFiles(path);
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : [];
  }));
  return nested.flat();
}

describe('AI contract boundary', () => {
  it('keeps production modules independent from AI contracts and gateway ports', async () => {
    const sourceRoot = resolve(process.cwd(), 'src');
    const files = (await collectTypeScriptFiles(sourceRoot))
      .filter((file) => !file.includes(`${sep}ai-contracts${sep}`));
    const importPattern = /(?:from\s*|import\s*\(|require\s*\()\s*(['"])(.*?)\1/g;
    const violations: string[] = [];

    for (const file of files) {
      const source = await readFile(file, 'utf8');
      for (const match of source.matchAll(importPattern)) {
        if (match[2]?.includes('ai-contracts')) violations.push(`${file}: ${match[2]}`);
      }
    }

    expect(files.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });
});
