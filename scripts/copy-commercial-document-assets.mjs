import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, 'src', 'documents', 'fonts');
const destination = join(root, 'dist', 'src', 'documents', 'fonts');
await mkdir(destination, { recursive: true });
for (const name of ['NotoSans-Variable.ttf', 'OFL.txt']) {
  await copyFile(join(source, name), join(destination, name));
}
