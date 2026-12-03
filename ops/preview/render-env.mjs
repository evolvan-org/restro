// Renders ops/preview/generated.env for one PR preview. That single file feeds
// both `docker compose --env-file` (interpolation in docker-compose.prod.yml) and
// the api container's env_file (docker-compose.preview.yml), so every setting
// reaches the api the same way.
//
// Precedence, lowest to highest:
//   1. generated per-run values (random secrets, the tunnel URL)
//   2. ops/preview/preview.env (committed, non-secret)
//   3. GitHub `preview` environment secrets:
//        PREVIEW_API_<NAME>  -> <NAME>  (api)
//        PREVIEW_WEB_<NAME>  -> <NAME>  (web build arg, NEXT_PUBLIC_* only)
//   4. label profiles (PROFILES below), applied for each `preview:*` label
//
// Inputs (environment variables, set by .github/workflows/preview.yml):
//   PREVIEW_PUBLIC_URL     https://<random>.trycloudflare.com (no trailing slash)
//   PREVIEW_LABELS         comma-separated PR labels
//   PREVIEW_SECRETS_JSON   toJSON(secrets) from the `preview` environment
//
// Values are never printed; only key names are logged.

import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, 'generated.env');
const NAME = /^[A-Z][A-Z0-9_]*$/;

// Secrets a preview cannot start without. Mirrors the required keys in
// apps/api/src/config/env.validation.ts so a missing one fails here, with its name.
const REQUIRED = [
  'PUSHER_APP_ID',
  'PUSHER_KEY',
  'PUSHER_SECRET',
  'PUSHER_CLUSTER',
  'EMAIL_PROVIDER_API_KEY',
  'EMAIL_TEMPLATE_VERIFY_EMAIL_ID',
  'EMAIL_TEMPLATE_RESET_PASSWORD_ID',
  'EMAIL_TEMPLATE_STAFF_INVITE_ID',
];

// Label profiles. A value is either a literal or { secret: '<secret name>' }.
// Profiles beat everything else, so a label always decides the provider.
const PROFILES = {
  'preview:ai': {
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: { secret: 'PREVIEW_AI_GEMINI_API_KEY' },
  },
};

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function parseEnvFile(path) {
  const entries = new Map();
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) throw new Error(`${path}: malformed line "${line.split('=')[0]}"`);
    entries.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return entries;
}

function checkValue(name, value) {
  // Compose interpolates `$` in --env-file, and env_file cannot carry newlines.
  if (/[\n\r$]/.test(value)) {
    throw new Error(`${name} contains a newline or "$"; not supported in a preview secret`);
  }
  return value;
}

const publicUrl = required('PREVIEW_PUBLIC_URL').replace(/\/+$/, '');
const labels = (process.env.PREVIEW_LABELS ?? '')
  .split(',')
  .map((label) => label.trim())
  .filter(Boolean);
const secrets = JSON.parse(process.env.PREVIEW_SECRETS_JSON || '{}');

const env = new Map();

// 1. Generated per run. Fresh random secrets every run: data never outlives a run.
env.set('POSTGRES_PASSWORD', randomBytes(24).toString('hex'));
env.set('JWT_SECRET', randomBytes(32).toString('hex'));
env.set('RATE_LIMIT_HASH_SECRET', randomBytes(32).toString('hex'));
env.set('APP_PUBLIC_URL', publicUrl);
env.set('WEB_ORIGIN', publicUrl);
env.set('NEXT_PUBLIC_API_URL', `${publicUrl}/api`);

// 2. Committed non-secret settings.
for (const [key, value] of parseEnvFile(join(here, 'preview.env'))) env.set(key, value);

// 3. Secrets, by prefix.
for (const [secretName, value] of Object.entries(secrets)) {
  const match = /^PREVIEW_(API|WEB)_(.+)$/.exec(secretName);
  if (!match) continue;
  const [, target, name] = match;
  if (!NAME.test(name)) throw new Error(`${secretName}: "${name}" is not a valid variable name`);
  if (target === 'WEB' && !name.startsWith('NEXT_PUBLIC_')) {
    // Web-only secrets would leak into the api container through env_file.
    throw new Error(`${secretName}: web preview values must be NEXT_PUBLIC_* (public by design)`);
  }
  env.set(name, checkValue(secretName, value));
}

// 4. Label profiles.
for (const label of labels) {
  const profile = PROFILES[label];
  if (!profile) continue;
  for (const [key, value] of Object.entries(profile)) {
    if (typeof value === 'string') {
      env.set(key, value);
      continue;
    }
    if (!(value.secret in secrets)) {
      throw new Error(`Label "${label}" needs the secret ${value.secret}, which is not set`);
    }
    env.set(key, checkValue(value.secret, secrets[value.secret]));
  }
}

const missing = REQUIRED.filter((name) => !env.get(name));
if (missing.length > 0) {
  throw new Error(`Missing preview secrets (add PREVIEW_API_<NAME>): ${missing.join(', ')}`);
}

const body = [...env].map(([key, value]) => `${key}=${value}`).join('\n') + '\n';
writeFileSync(OUT, body, { mode: 0o600 });
console.log(
  `Wrote ${env.size} variables to ops/preview/generated.env: ${[...env.keys()].join(' ')}`,
);
