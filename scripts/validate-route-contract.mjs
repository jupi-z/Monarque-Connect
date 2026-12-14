import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parse } from 'yaml';

const sourceRoot = new URL('../src/', import.meta.url);
const openApiPath = new URL('../openapi/openapi.yaml', import.meta.url);
const httpMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const routeDecorators = new Map([
  ['Get', 'get'],
  ['Post', 'post'],
  ['Put', 'put'],
  ['Patch', 'patch'],
  ['Delete', 'delete'],
  ['Head', 'head'],
  ['Options', 'options'],
]);

function decoratorsOf(node) {
  return ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : [];
}

function decoratorName(decorator) {
  const expression = decorator.expression;
  const target = ts.isCallExpression(expression) ? expression.expression : expression;
  if (ts.isIdentifier(target)) return target.text;
  if (ts.isPropertyAccessExpression(target)) return target.name.text;
  return undefined;
}

function stringArgument(decorator) {
  if (!ts.isCallExpression(decorator.expression)) return '';
  const argument = decorator.expression.arguments[0];
  if (!argument) return '';
  if (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) return argument.text;
  throw new Error(`Route decorator arguments must be string literals: ${decorator.getText()}`);
}

function normalizePath(value) {
  const trimmed = value.replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '/';
  const normalized = trimmed.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  if (normalized.includes('*') || normalized.includes(':')) throw new Error(`Unsupported dynamic route pattern: ${value}`);
  return `/${normalized}`;
}

function joinPaths(controllerPath, methodPath) {
  const pieces = [controllerPath, methodPath].filter(Boolean).map((piece) => piece.replace(/^\/+|\/+$/g, ''));
  return normalizePath(pieces.join('/'));
}

async function filesUnder(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(entryPath));
    else if (entry.isFile() && entry.name.endsWith('.controller.ts')) files.push(entryPath);
  }
  return files;
}

function extractRoutes(sourcePath, source) {
  const file = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const routes = new Set();
  for (const statement of file.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    const controllerDecorator = decoratorsOf(statement).find((decorator) => decoratorName(decorator) === 'Controller');
    if (!controllerDecorator) continue;
    const controllerPath = stringArgument(controllerDecorator);
    for (const member of statement.members) {
      if (!ts.isMethodDeclaration(member)) continue;
      for (const decorator of decoratorsOf(member)) {
        const name = decoratorName(decorator);
        if (name === 'All') throw new Error(`${sourcePath}: @All routes need an explicit OpenAPI method mapping`);
        const method = routeDecorators.get(name);
        if (!method) continue;
        routes.add(`${method} ${joinPaths(controllerPath, stringArgument(decorator))}`);
      }
    }
  }
  return routes;
}

const spec = parse(await fs.readFile(openApiPath, 'utf8'));
if (!spec?.paths || typeof spec.paths !== 'object') throw new Error('OpenAPI paths are missing');

const runtimeRoutes = new Set();
for (const file of await filesUnder(fileURLToPath(sourceRoot))) {
  const source = await fs.readFile(file, 'utf8');
  for (const route of extractRoutes(file, source)) {
    if (runtimeRoutes.has(route)) throw new Error(`Duplicate NestJS route discovered: ${route}`);
    runtimeRoutes.add(route);
  }
}

const documentedRoutes = new Set();
const contractOnlyRoutes = new Set();
for (const [rawPath, pathItem] of Object.entries(spec.paths)) {
  const normalizedPath = normalizePath(rawPath);
  for (const [method, operation] of Object.entries(pathItem ?? {})) {
    if (!httpMethods.has(method) || !operation || typeof operation !== 'object') continue;
    const route = `${method} ${normalizedPath}`;
    if (documentedRoutes.has(route)) throw new Error(`Duplicate OpenAPI operation: ${route}`);
    documentedRoutes.add(route);
    if (!runtimeRoutes.has(route)) {
      if (operation['x-runtime-status'] !== 'not-implemented') {
        contractOnlyRoutes.add(route);
      }
    } else if (operation['x-runtime-status'] && operation['x-runtime-status'] !== 'implemented') {
      throw new Error(`${route} is implemented but has incompatible x-runtime-status: ${operation['x-runtime-status']}`);
    }
  }
}

const runtimeOnlyRoutes = [...runtimeRoutes].filter((route) => !documentedRoutes.has(route)).sort();
if (contractOnlyRoutes.size || runtimeOnlyRoutes.length) {
  const lines = [
    ...[...contractOnlyRoutes].sort().map((route) => `OpenAPI operation has no runtime route and lacks x-runtime-status: not-implemented: ${route}`),
    ...runtimeOnlyRoutes.map((route) => `Runtime route is missing from OpenAPI: ${route}`),
  ];
  throw new Error(lines.join('\n'));
}

console.log(`Route contract aligned: ${runtimeRoutes.size} runtime routes; ${documentedRoutes.size} documented operations; ${Object.keys(spec.paths).length} paths.`);
console.log('Contract-only operations are explicitly marked x-runtime-status: not-implemented.');
