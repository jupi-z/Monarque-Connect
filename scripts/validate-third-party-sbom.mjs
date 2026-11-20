import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const lockText = readFileSync(path.join(root, 'package-lock.json'), 'utf8').replace(/\r\n/g, '\n');
const lock = JSON.parse(lockText);
const bom = JSON.parse(readFileSync(path.join(root, 'sbom/npm-dependencies.cdx.json'), 'utf8').replace(/^\uFEFF/, ''));
const expectedLockHash = createHash('sha256').update(lockText, 'utf8').digest('hex');
const recordedLockHash = bom.metadata?.properties?.find(
  (property) => property.name === 'monarque:source:package-lock-sha256',
)?.value;

if (bom.bomFormat !== 'CycloneDX' || bom.specVersion !== '1.5') {
  throw new Error('SBOM must use CycloneDX 1.5');
}
if (bom.metadata?.component?.name !== pkg.name || bom.metadata?.component?.version !== pkg.version) {
  throw new Error('SBOM root component does not match package.json');
}
if (recordedLockHash !== expectedLockHash) {
  throw new Error('SBOM was generated from a different package-lock.json');
}

const expectedPackages = new Set();
for (const [location, entry] of Object.entries(lock.packages ?? {})) {
  if (!location.startsWith('node_modules/') || entry.link || !entry.version) continue;
  const packageName = location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length);
  expectedPackages.add(`${packageName}@${entry.version}`);
}
const actualPackages = new Set((bom.components ?? [])
  .filter((component) => component.type !== 'file')
  .map((component) => `${component.name}@${component.version}`));
const missing = [...expectedPackages].filter((component) => !actualPackages.has(component));
const extra = [...actualPackages].filter((component) => !expectedPackages.has(component));
if (missing.length || extra.length) {
  throw new Error(`SBOM package set differs from lockfile; missing=${missing.length}, extra=${extra.length}`);
}

const font = bom.components.find((component) => component['bom-ref'] === 'file:src/documents/fonts/NotoSans-Variable.ttf');
if (!font || font.licenses?.[0]?.license?.id !== 'OFL-1.1') {
  throw new Error('SBOM does not contain the bundled Noto Sans font and its OFL-1.1 license');
}
const seqQueue = bom.components.find((component) => component.name === 'seq-queue' && component.version === '0.0.5');
const seqQueueLock = lock.packages?.['node_modules/seq-queue'];
const seqQueueLicenseSource = seqQueue?.properties?.find((property) => property.name === 'monarque:license-evidence')?.value;
const seqQueueIntegrity = seqQueue?.properties?.find((property) => property.name === 'monarque:license-evidence:archive-integrity')?.value;
if (seqQueueLock && (
  seqQueue?.licenses?.[0]?.license?.id !== 'MIT' ||
  seqQueueLicenseSource !== 'https://registry.npmjs.org/seq-queue/-/seq-queue-0.0.5.tgz' ||
  !seqQueueLock.integrity ||
  seqQueueIntegrity !== seqQueueLock.integrity
)) {
  throw new Error('SBOM does not record the reviewed seq-queue@0.0.5 archive/license evidence');
}
if (!seqQueueLock && seqQueue) throw new Error('SBOM contains seq-queue@0.0.5 although it is absent from the package lock');
console.log(`SBOM is current: ${expectedPackages.size} unique locked npm components and the bundled font.`);
