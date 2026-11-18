const baseUrl = process.env.BASE_URL ?? 'http://127.0.0.1:3000/api/v1/health/live';
const durationMs = positiveInteger('DURATION_SECONDS', 10) * 1000;
const virtualUsers = positiveInteger('VIRTUAL_USERS', 50);
const p95LimitMs = positiveInteger('P95_LIMIT_MS', 400);
const max5xxRate = Number.parseFloat(process.env.MAX_5XX_RATE ?? '0.01');

if (!Number.isFinite(max5xxRate) || max5xxRate < 0 || max5xxRate >= 1) throw new Error('MAX_5XX_RATE must be a number in [0, 1)');

const samples = [];
let serverErrors = 0;
let networkErrors = 0;
const deadline = Date.now() + durationMs;

async function worker() {
  while (Date.now() < deadline) {
    const startedAt = performance.now();
    try {
      const response = await fetch(baseUrl, { signal: AbortSignal.timeout(5_000) });
      await response.arrayBuffer();
      samples.push(performance.now() - startedAt);
      if (response.status >= 500) serverErrors += 1;
    } catch {
      networkErrors += 1;
    }
  }
}

await Promise.all(Array.from({ length: virtualUsers }, () => worker()));

if (samples.length === 0) throw new Error('Performance smoke produced no HTTP samples');
samples.sort((left, right) => left - right);
const p95 = samples[Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)] ?? 0;
const totalRequests = samples.length + networkErrors;
const serverErrorRate = serverErrors / totalRequests;
const summary = { baseUrl, durationSeconds: durationMs / 1000, virtualUsers, requests: totalRequests, networkErrors, serverErrors, serverErrorRate, p95Ms: Number(p95.toFixed(2)), p95LimitMs, max5xxRate };
console.log(JSON.stringify(summary));

if (networkErrors > 0) throw new Error(`Performance smoke had ${networkErrors} network errors`);
if (serverErrorRate >= max5xxRate) throw new Error(`5xx rate ${serverErrorRate} reached the limit ${max5xxRate}`);
if (p95 > p95LimitMs) throw new Error(`p95 ${p95.toFixed(2)}ms exceeded the limit ${p95LimitMs}ms`);

function positiveInteger(name, fallback) {
  const value = Number.parseInt(process.env[name] ?? String(fallback), 10);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}
