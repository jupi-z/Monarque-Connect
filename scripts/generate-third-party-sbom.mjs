import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const lockText = readFileSync(path.join(root, 'package-lock.json'), 'utf8').replace(/\r\n/g, '\n');
const lock = JSON.parse(lockText);
const npmExec = process.env.npm_execpath;
const command = npmExec ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
const args = npmExec
  ? [npmExec, 'sbom', '--package-lock-only', '--sbom-format', 'cyclonedx', '--sbom-type', 'application']
  : ['sbom', '--package-lock-only', '--sbom-format', 'cyclonedx', '--sbom-type', 'application'];
const output = execFileSync(command, args, {
  cwd: root,
  encoding: 'utf8',
  shell: !npmExec && process.platform === 'win32',
  windowsHide: true,
});
const bom = JSON.parse(output.replace(/^\uFEFF/, ''));

if (bom.bomFormat !== 'CycloneDX' || bom.specVersion !== '1.5' || !bom.metadata?.component) {
  throw new Error('npm returned an unsupported or incomplete CycloneDX document');
}

const rootComponent = bom.metadata.component;
rootComponent.name = pkg.name;
rootComponent.version = pkg.version;
rootComponent['bom-ref'] = `${pkg.name}@${pkg.version}`;
rootComponent.purl = `pkg:npm/${pkg.name}@${pkg.version}`;
rootComponent.licenses = [{ license: { name: 'UNLICENSED' } }];
bom.metadata.properties ??= [];
bom.metadata.properties = bom.metadata.properties.filter(
  (property) => property.name !== 'monarque:source:package-lock-sha256',
);
bom.metadata.properties.push({
  name: 'monarque:source:package-lock-sha256',
  value: createHash('sha256').update(lockText, 'utf8').digest('hex'),
});

// npm's package-lock SBOM reader omits the deprecated `licenses` array used
// by these exact releases. Preserve the package publisher's MIT declaration.
const legacyLicenseSources = new Map([
  ['busboy@1.6.0', 'https://registry.npmjs.org/busboy'],
  ['streamsearch@1.1.0', 'https://registry.npmjs.org/streamsearch'],
  ['seq-queue@0.0.5', 'https://registry.npmjs.org/seq-queue/-/seq-queue-0.0.5.tgz'],
]);
for (const component of bom.components ?? []) {
  const key = `${component.name}@${component.version}`;
  const source = legacyLicenseSources.get(key);
  if (!source) continue;
  component.licenses = [{ license: { id: 'MIT' } }];
  component.properties ??= [];
  component.properties.push({ name: 'monarque:license-evidence', value: source });
  if (key === 'seq-queue@0.0.5') {
    const locked = lock.packages?.['node_modules/seq-queue'];
    if (!locked?.integrity || locked.integrity !== 'sha512-hr3Wtp/GZIc/6DAGPDcV4/9WoZhjrkXsi5B/07QgX8tsdc6ilr7BFM6PM6rbdAX1kFSDYeZGLipIZZKyQP0O5Q==') {
      throw new Error('seq-queue@0.0.5 lock integrity differs from the reviewed npm archive');
    }
    component.hashes = [{ alg: 'SHA-512', content: Buffer.from(locked.integrity.slice('sha512-'.length), 'base64').toString('hex') }];
    component.properties.push({ name: 'monarque:license-evidence:archive-integrity', value: locked.integrity });
  }
}

const fontPath = 'src/documents/fonts/NotoSans-Variable.ttf';
const fontBytes = readFileSync(path.join(root, fontPath));
bom.components ??= [];
bom.components.push({
  'bom-ref': `file:${fontPath}`,
  type: 'file',
  name: 'NotoSans-Variable.ttf',
  hashes: [{ alg: 'SHA-256', content: createHash('sha256').update(fontBytes).digest('hex') }],
  licenses: [{ license: { id: 'OFL-1.1' } }],
  externalReferences: [{ type: 'vcs', url: 'https://github.com/notofonts/latin-greek-cyrillic' }],
  properties: [
    { name: 'monarque:source:path', value: fontPath },
    { name: 'monarque:license-file', value: 'src/documents/fonts/OFL.txt' },
  ],
});
bom.components.sort((left, right) => `${left.name}@${left.version ?? ''}`.localeCompare(`${right.name}@${right.version ?? ''}`));

writeFileSync(
  path.join(root, 'sbom/npm-dependencies.cdx.json'),
  `${JSON.stringify(bom, null, 2)}\n`,
  'utf8',
);
console.log(`Wrote CycloneDX ${bom.specVersion} SBOM with ${bom.components.length} npm and file components.`);
