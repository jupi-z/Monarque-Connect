import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parse } from 'yaml';

const root = new URL('../', import.meta.url);
const sourceRoot = new URL('../src/', import.meta.url);
const openApiPath = new URL('../openapi/openapi.yaml', import.meta.url);
const manifestPath = new URL('../Docs/164_C2_ACCESS_POLICY_MANIFEST.json', import.meta.url);
const write = process.argv.includes('--write');
const routeDecorators = new Map([
  ['Get', 'get'], ['Post', 'post'], ['Put', 'put'], ['Patch', 'patch'],
  ['Delete', 'delete'], ['Head', 'head'], ['Options', 'options'],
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

function decoratorArguments(decorator) {
  return ts.isCallExpression(decorator.expression)
    ? decorator.expression.arguments.map((argument) => argument.getText().replaceAll('\r\n', '\n'))
    : [];
}

function firstStringArgument(decorator) {
  if (!ts.isCallExpression(decorator.expression)) return '';
  const argument = decorator.expression.arguments[0];
  if (!argument) return '';
  if (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) return argument.text;
  throw new Error(`Expected a literal route in ${decorator.getText()}`);
}

function normalizedPath(value) {
  const trimmed = value.replace(/^\/+|\/+$/g, '');
  const pathValue = trimmed ? `/${trimmed}` : '/';
  const normalized = pathValue.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  if (normalized.includes('*') || normalized.includes(':')) throw new Error(`Unsupported route pattern: ${value}`);
  return normalized;
}

function joinPaths(controllerPath, methodPath) {
  const pieces = [controllerPath, methodPath].filter(Boolean).map((piece) => piece.replace(/^\/+|\/+$/g, ''));
  return normalizedPath(pieces.join('/'));
}

async function filesUnder(directory, predicate) {
  const entries = (await fs.readdir(directory, { withFileTypes: true }))
    .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(entryPath, predicate));
    else if (entry.isFile() && predicate(entryPath)) files.push(entryPath);
  }
  return files;
}

function accessSurface(method, route) {
  if (route.startsWith('/auth/')) return 'AUTHENTICATION_PROTOCOL';
  if (route.startsWith('/health/')) return 'HEALTH_PROBE';
  if (route.startsWith('/public/')) return 'PUBLIC_PRODUCT_API';
  if (route.startsWith('/platform/')) return 'PLATFORM_CONTROL_PLANE';
  if (route === '/billing/catalog') return 'PUBLIC_BILLING_CATALOG';
  if (route.startsWith('/billing/providers/')) return 'PROVIDER_WEBHOOK';
  if (route.startsWith('/catalog/')) return 'AUTHENTICATED_REFERENCE_DATA';
  if (route.startsWith('/invitations/')) return 'TOKEN_CAPABILITY';
  if (route.startsWith('/network/organizations')) return 'PUBLIC_NETWORK';
  if (route === '/organizations') return 'ORGANIZATION_ENTRY';
  if (route.startsWith('/organizations/')) return 'TENANT_API';
  return 'AUTHENTICATED_OR_UNCLASSIFIED';
}

const expectedRoutesWithoutLocalAuthGuard = new Set([
  'POST /auth/register',
  'POST /auth/login',
  'POST /auth/refresh',
  'GET /health/live',
  'GET /health/ready',
  'GET /billing/catalog',
  'POST /billing/providers/{provider}/webhook',
  'GET /network/organizations',
  'GET /network/organizations/{organizationId}',
  'GET /network/organizations/{organizationId}/trust',
  'GET /public/v1/products/{productCode}/organizations/{organizationId}/establishments/{establishmentId}/catalog/offers',
  'GET /public/v1/products/{productCode}/organizations/{organizationId}/establishments/{establishmentId}/catalog/offers/{offerId}',
]);

// Manually reviewed route-level rationale for handlers where this static scan
// does not find a direct policy helper. This is evidence metadata, not a grant.
const reviewedPolicyBases = new Map([
  ['GET /auth/me', 'AUTHENTICATED_PROFILE: AuthGuard binds the request to the current user; response is that user only.'],
  ['GET /billing/catalog', 'PUBLIC_SAAS_CATALOG: public plan metadata only; no tenant billing records or module rights.'],
  ['GET /catalog/currencies', 'AUTHENTICATED_REFERENCE_DATA: shared currency reference data; no tenant-owned records.'],
  ['GET /catalog/measure-units', 'AUTHENTICATED_REFERENCE_DATA: shared unit reference data; no tenant-owned records.'],
  ['GET /health/live', 'PUBLIC_LIVENESS: minimal process liveness signal; no tenant or business data.'],
  ['GET /health/ready', 'PUBLIC_READINESS: minimal dependency readiness signal; no tenant or business data.'],
  ['GET /network/organizations', 'PUBLIC_OPT_IN_DISCOVERY: active organizations with explicitly public network profiles only.'],
  ['GET /network/organizations/{organizationId}', 'PUBLIC_OPT_IN_PROFILE: target must have an active organization and explicitly public profile; public serializer only.'],
  ['GET /network/organizations/{organizationId}/trust', 'PUBLIC_OPT_IN_TRUST: only trust evidence explicitly published for an active public organization.'],
  ['GET /organizations', 'CURRENT_USER_MEMBERSHIPS: query filters organizations through an active membership for the authenticated principal.'],
  ['GET /public/v1/products/{productCode}/organizations/{organizationId}/establishments/{establishmentId}/catalog/offers', 'PUBLIC_PUBLISHED_CATALOG: server query scopes organization, product, establishment, publication and active/current catalogue records.'],
  ['GET /public/v1/products/{productCode}/organizations/{organizationId}/establishments/{establishmentId}/catalog/offers/{offerId}', 'PUBLIC_PUBLISHED_CATALOG: server query scopes organization, product, establishment, publication and active/current offer.'],
  ['POST /auth/login', 'PUBLIC_AUTHENTICATION_PROTOCOL: credential verification is the route purpose; no pre-existing session required.'],
  ['POST /auth/logout', 'AUTHENTICATED_SESSION_ACTION: AuthGuard and current principal bind session revocation to the caller.'],
  ['POST /auth/password/change', 'AUTHENTICATED_CREDENTIAL_ACTION: AuthGuard and current principal bind the credential change to the caller.'],
  ['POST /auth/refresh', 'REFRESH_TOKEN_PROTOCOL: refresh token is the narrowly scoped credential; session/token validation is required.'],
  ['POST /auth/register', 'PUBLIC_ACCOUNT_CREATION: creates an account only; grants no organization membership or business permission.'],
  ['POST /billing/providers/{provider}/webhook', 'TEST_WEBHOOK_ONLY: service rejects non-TEST providers and non-test runtime; no live PSP settlement.'],
  ['POST /invitations/{token}/accept', 'AUTHENTICATED_INVITATION_CAPABILITY: authenticated user, hashed unexpired pending token and normalized-email match are required; no email-only linking.'],
  ['POST /organizations', 'AUTHENTICATED_TENANT_CREATION: caller becomes owner of the newly created organization; request cannot nominate another owner.'],
]);

function authorizationCalls(reference) {
  const calls = new Set();
  const accepted = /(?:requireModule(?:ForProduct|InTransaction|ForProductInTransaction)?|requireMembership(?:InTransaction)?|assertPermission|assertEstablishment(?:InTransaction)?|assertPlatformAdmin|authorize(?:[A-Z][A-Za-z0-9]*)?)/;
  const visited = new Set();
  const visitMethod = (methodReference) => {
    if (visited.has(methodReference)) return;
    visited.add(methodReference);
    const calledMethodName = methodReference.slice(methodReference.lastIndexOf('.') + 1);
    if (accepted.test(calledMethodName)) calls.add(`${methodReference}: policy entrypoint ${calledMethodName}`);
    const node = serviceMethods.get(methodReference);
    if (!node?.body) return;
    const [className] = methodReference.split('.');
    const visit = (current) => {
      if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
        const expression = current.expression;
        if (accepted.test(expression.name.text)) calls.add(`${methodReference}: ${current.getText().replaceAll('\r\n', '\n')}`);
        const receiver = expression.expression;
        if (receiver.kind === ts.SyntaxKind.ThisKeyword) {
          const internalReference = `${className}.${expression.name.text}`;
          if (serviceMethods.has(internalReference)) visitMethod(internalReference);
        } else if (ts.isPropertyAccessExpression(receiver) && receiver.expression.kind === ts.SyntaxKind.ThisKeyword) {
          const dependencyType = serviceDependencies.get(className)?.get(receiver.name.text);
          const dependencyReference = dependencyType ? `${dependencyType}.${expression.name.text}` : undefined;
          if (dependencyReference && serviceMethods.has(dependencyReference)) visitMethod(dependencyReference);
        }
      }
      ts.forEachChild(current, visit);
    };
    visit(node.body);
  };
  visitMethod(reference);
  return [...calls].sort();
}

function serviceCalls(node, knownServices) {
  const calls = new Set();
  if (!node) return [];
  const visit = (current) => {
    if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
      const method = current.expression.name.text;
      const receiver = current.expression.expression;
      if (ts.isPropertyAccessExpression(receiver) && receiver.expression.kind === ts.SyntaxKind.ThisKeyword) {
        const dependency = receiver.name.text;
        const typeName = knownServices.get(dependency);
        if (typeName) calls.add(`${typeName}.${method}`);
      }
    }
    ts.forEachChild(current, visit);
  };
  if (node.body) visit(node.body);
  return [...calls].sort();
}

const openApi = parse(await fs.readFile(openApiPath, 'utf8'));
const openApiOperations = new Map();
for (const [rawPath, pathItem] of Object.entries(openApi.paths ?? {})) {
  const route = normalizedPath(rawPath);
  for (const [method, operation] of Object.entries(pathItem ?? {})) {
    if (['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method)) {
      openApiOperations.set(`${method.toUpperCase()} ${route}`, operation);
    }
  }
}

const sourceFiles = await filesUnder(fileURLToPath(sourceRoot), (file) => file.endsWith('.ts'));
const serviceMethods = new Map();
const serviceDependencies = new Map();
for (const sourcePath of sourceFiles) {
  if (sourcePath.endsWith('.controller.ts')) continue;
  const source = await fs.readFile(sourcePath, 'utf8');
  const file = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  for (const statement of file.statements) {
    if (!ts.isClassDeclaration(statement) || !statement.name) continue;
    const className = statement.name.text;
    const dependencies = new Map();
    for (const member of statement.members) {
      if (ts.isConstructorDeclaration(member)) {
        for (const parameter of member.parameters) {
          if (parameter.name && ts.isIdentifier(parameter.name) && parameter.type && ts.isTypeReferenceNode(parameter.type)) {
            dependencies.set(parameter.name.text, parameter.type.typeName.getText(file));
          }
        }
      }
      if (ts.isMethodDeclaration(member) && member.name && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) {
        serviceMethods.set(`${className}.${member.name.text}`, member);
      }
    }
    serviceDependencies.set(className, dependencies);
  }
}

const routes = [];
for (const sourcePath of sourceFiles.filter((file) => file.endsWith('.controller.ts'))) {
  const source = await fs.readFile(sourcePath, 'utf8');
  const file = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  for (const declaration of file.statements) {
    if (!ts.isClassDeclaration(declaration) || !declaration.name) continue;
    const controllerDecorator = decoratorsOf(declaration).find((decorator) => decoratorName(decorator) === 'Controller');
    if (!controllerDecorator) continue;
    const controllerPath = firstStringArgument(controllerDecorator);
    const controllerGuards = decoratorsOf(declaration)
      .filter((decorator) => decoratorName(decorator) === 'UseGuards')
      .flatMap(decoratorArguments);
    const dependencies = new Map();
    for (const member of declaration.members) {
      if (!ts.isConstructorDeclaration(member)) continue;
      for (const parameter of member.parameters) {
        if (parameter.name && ts.isIdentifier(parameter.name) && parameter.type && ts.isTypeReferenceNode(parameter.type)) {
          dependencies.set(parameter.name.text, parameter.type.typeName.getText(file));
        }
      }
    }

    for (const member of declaration.members) {
      if (!ts.isMethodDeclaration(member) || !member.name || !ts.isIdentifier(member.name)) continue;
      const handlerName = member.name.text;
      const handlerDecorators = decoratorsOf(member);
      const methodRouteDecorators = handlerDecorators.filter((decorator) => routeDecorators.has(decoratorName(decorator)));
      for (const routeDecorator of methodRouteDecorators) {
        const method = routeDecorators.get(decoratorName(routeDecorator)).toUpperCase();
        const route = joinPaths(controllerPath, firstStringArgument(routeDecorator));
        const key = `${method} ${route}`;
        const operation = openApiOperations.get(key);
        if (!operation) throw new Error(`Runtime route is missing OpenAPI operation: ${key}`);
        const methodGuards = handlerDecorators
          .filter((decorator) => decoratorName(decorator) === 'UseGuards')
          .flatMap(decoratorArguments);
        const principalBound = member.parameters.some((parameter) =>
          decoratorsOf(parameter).some((decorator) => decoratorName(decorator) === 'CurrentPrincipal'),
        );
        const delegates = serviceCalls(member, dependencies);
        const observedPolicyCalls = [...new Set(delegates.flatMap((reference) => authorizationCalls(reference)))].sort();
        const runtimeStatus = operation['x-runtime-status'] ?? 'implemented';
        const reviewedPolicyBasis = reviewedPolicyBases.get(key);
        routes.push({
          method,
          path: route,
          operationId: operation.operationId ?? null,
          runtimeStatus,
          surfaceClass: accessSurface(method, route),
          source: path.relative(fileURLToPath(root), sourcePath).replaceAll(path.sep, '/'),
          controller: declaration.name.text,
          handler: handlerName,
          localAuthGuards: [...new Set([...controllerGuards, ...methodGuards])].sort(),
          receivesCurrentPrincipal: principalBound,
          serviceDelegates: delegates,
          observedServiceAuthorizationCalls: observedPolicyCalls,
          ...(reviewedPolicyBasis ? { reviewedPolicyBasis } : {}),
          policyAuditStatus: observedPolicyCalls.length
            ? 'CALLS_OBSERVED_REQUIRES_SEMANTIC_REVIEW'
            : reviewedPolicyBasis ? 'MANUAL_BASIS_REVIEWED_NEGATIVE_TESTS_REQUIRED' : 'NO_DIRECT_CALL_FOUND_REQUIRES_TRACE',
        });
      }
    }
  }
}

routes.sort((left, right) => {
  const leftKey = `${left.method} ${left.path}`;
  const rightKey = `${right.method} ${right.path}`;
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
});
const runtimeKeys = new Set(routes.map((route) => `${route.method} ${route.path}`));
const duplicateKeys = routes.map((route) => `${route.method} ${route.path}`).filter((key, index, all) => all.indexOf(key) !== index);
if (duplicateKeys.length) throw new Error(`Duplicate runtime route(s): ${[...new Set(duplicateKeys)].join(', ')}`);
const undocumented = [...runtimeKeys].filter((key) => !openApiOperations.has(key));
if (undocumented.length) throw new Error(`Runtime route(s) absent from OpenAPI: ${undocumented.join(', ')}`);
const actualRoutesWithoutLocalAuthGuard = new Set(routes
  .filter((route) => !route.localAuthGuards.some((guard) => guard.includes('AuthGuard')))
  .map((route) => `${route.method} ${route.path}`));
const unreviewedUnguardedRoutes = [...actualRoutesWithoutLocalAuthGuard].filter((key) => !expectedRoutesWithoutLocalAuthGuard.has(key));
const staleUnguardedAllowlist = [...expectedRoutesWithoutLocalAuthGuard].filter((key) => !actualRoutesWithoutLocalAuthGuard.has(key));
const unclassifiedRoutes = routes.filter((route) => route.surfaceClass === 'AUTHENTICATED_OR_UNCLASSIFIED');
const routesWithoutDirectPolicyCall = new Set(routes
  .filter((route) => route.observedServiceAuthorizationCalls.length === 0)
  .map((route) => `${route.method} ${route.path}`));
const unreviewedNoDirectPolicyRoutes = [...routesWithoutDirectPolicyCall].filter((key) => !reviewedPolicyBases.has(key));
const stalePolicyReviews = [...reviewedPolicyBases.keys()].filter((key) => !routesWithoutDirectPolicyCall.has(key));
if (unreviewedUnguardedRoutes.length || staleUnguardedAllowlist.length) {
  throw new Error([
    ...unreviewedUnguardedRoutes.map((key) => `Route without local AuthGuard is not in the reviewed allowlist: ${key}`),
    ...staleUnguardedAllowlist.map((key) => `Reviewed no-local-guard route no longer matches source: ${key}`),
  ].join('\n'));
}
if (unreviewedNoDirectPolicyRoutes.length || stalePolicyReviews.length) {
  throw new Error([
    ...unreviewedNoDirectPolicyRoutes.map((key) => `Route without a detected policy call needs manual basis review: ${key}`),
    ...stalePolicyReviews.map((key) => `Manual policy basis is stale; route now has detected policy evidence or is absent: ${key}`),
  ].join('\n'));
}
if (unclassifiedRoutes.length) {
  throw new Error(`Route surface class must be reviewed: ${unclassifiedRoutes.map((route) => `${route.method} ${route.path}`).join(', ')}`);
}

const manifest = {
  schemaVersion: 1,
  purpose: 'Generated route-to-handler and direct authorization-call inventory; not a security certification or runtime authorization policy.',
  source: 'NestJS controller decorators and OpenAPI operation metadata',
  routeCount: routes.length,
  counts: {
    runtime: routes.filter((route) => route.runtimeStatus !== 'not-implemented').length,
    contractOnly: Object.keys(openApi.paths ?? {}).reduce((count, rawPath) => {
      const routePath = normalizedPath(rawPath);
      return count + Object.entries(openApi.paths[rawPath] ?? {}).filter(([method, operation]) =>
        ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method)
          && operation?.['x-runtime-status'] === 'not-implemented'
          && !runtimeKeys.has(`${method.toUpperCase()} ${routePath}`),
      ).length;
    }, 0),
    routesWithLocalAuthGuard: routes.filter((route) => route.localAuthGuards.some((guard) => guard.includes('AuthGuard'))).length,
    routesWithoutLocalAuthGuard: routes.filter((route) => !route.localAuthGuards.some((guard) => guard.includes('AuthGuard'))).length,
    routesWithPrincipalParameter: routes.filter((route) => route.receivesCurrentPrincipal).length,
    routesWithDetectedPolicyCalls: routes.filter((route) => route.observedServiceAuthorizationCalls.length > 0).length,
    routesWithReviewedManualPolicyBasis: routes.filter((route) => route.policyAuditStatus === 'MANUAL_BASIS_REVIEWED_NEGATIVE_TESTS_REQUIRED').length,
  },
  routes,
};

const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
if (write) {
  await fs.writeFile(manifestPath, serialized, 'utf8');
  console.log(`Wrote ${path.relative(fileURLToPath(root), fileURLToPath(manifestPath))}: ${routes.length} runtime route records.`);
} else {
  let current;
  try {
    current = await fs.readFile(manifestPath, 'utf8');
  } catch {
    throw new Error('Access policy manifest is missing; run npm run access-policy:generate.');
  }
  const normalizedCurrent = current.replaceAll('\r\n', '\n');
  if (normalizedCurrent !== serialized) {
    const currentLines = normalizedCurrent.split('\n');
    const expectedLines = serialized.split('\n');
    const firstDifference = expectedLines.findIndex((line, index) => currentLines[index] !== line);
    const lineNumber = firstDifference + 1;
    const actual = currentLines[firstDifference] ?? '<missing>';
    const expected = expectedLines[firstDifference] ?? '<missing>';
    throw new Error(`Access policy manifest is stale at line ${lineNumber}; expected ${expected.slice(0, 240)}, found ${actual.slice(0, 240)}. Run npm run access-policy:generate and review the diff.`);
  }
  console.log(`Access route manifest aligned: ${routes.length} runtime routes; ${manifest.counts.contractOnly} contract-only operations.`);
}
