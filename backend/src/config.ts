import { keyRing } from './key-management/envelope.js';
import type { KeyRing } from './key-management/envelope.js';
import { documentPolicy } from './documents/crypto.js';
import type { DocumentPolicy } from './documents/crypto.js';
import { isIP } from 'node:net';

export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig {
  environment: 'development' | 'test' | 'production';
  host: string;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  authTotpKey?: Buffer;
  previousTotpKeys: Buffer[];
  documents?: DocumentPolicy;
  onboarding?: KeyRing;
  trustedProxyIps: string[];
  apiLimits: { ip: number; read: number; write: number; privileged: number };
}

function connectionUrl(
  env: NodeJS.ProcessEnv,
  key: string,
  allowedProtocols: readonly string[],
): string {
  const value = env[key]?.trim();
  const url = value ? URL.parse(value) : null;
  if (!url?.hostname || !allowedProtocols.includes(url.protocol)) {
    throw new Error(`${key} must have a valid host and protocol: ${allowedProtocols.join(', ')}`);
  }
  return url.href;
}

function perMinute(value: string | undefined, fallback: number) {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d{0,5}$/.test(value)) throw new Error('Request limit must be an integer between 1 and 999999');
  return Number(value);
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const environment = env.NODE_ENV ?? 'development';
  if (environment !== 'development' && environment !== 'test' && environment !== 'production') {
    throw new Error('NODE_ENV must be development, test or production');
  }

  const port = env.PORT ?? '3001';
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const trustedProxyIps = (env.TRUSTED_PROXY_IPS ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  for (const value of trustedProxyIps) {
    const [ip, prefix, extra] = value.split('/');
    const family = ip ? isIP(ip) : 0;
    if (!family || extra !== undefined || (prefix !== undefined &&
        (!/^\d+$/.test(prefix) || Number(prefix) < 1 || Number(prefix) > (family === 4 ? 32 : 128)))) {
      throw new Error('TRUSTED_PROXY_IPS must contain only explicit IP addresses or CIDRs');
    }
  }

  const rawTotpKey = env.AUTH_TOTP_KEY?.trim();
  if ((rawTotpKey && !/^[A-Za-z0-9_-]{43}$/.test(rawTotpKey)) ||
      (environment === 'production' && !rawTotpKey)) {
    throw new Error('AUTH_TOTP_KEY must be a base64url-encoded 32-byte key');
  }

  const authTotpKey = rawTotpKey ? Buffer.from(rawTotpKey, 'base64url') : undefined;
  const previous = env.AUTH_TOTP_PREVIOUS_KEYS?.trim().split(',').filter(Boolean) ?? [];
  const previousTotpKeys = previous.map(value => Buffer.from(value, 'base64url'));
  const documents = documentPolicy(env,authTotpKey);
  if (previous.length > 3 || (previous.length && !authTotpKey) ||
      new Set([rawTotpKey,...previous]).size !== previous.length + 1 ||
      previousTotpKeys.some((key,i) => key.length !== 32 || key.toString('base64url') !== previous[i] ||
        key.equals(authTotpKey!) || Array.from(documents?.keys.values() ?? []).some(k => k.equals(key)))) {
    throw new Error('Invalid previous authentication keys');
  }
  const reserved = [...previousTotpKeys,...(documents?.keys.values() ?? [])];
  if (authTotpKey) reserved.push(authTotpKey);
  const onboarding = env.ONBOARDING_KEYS?.trim() ? keyRing(env.ONBOARDING_KEYS,reserved) : undefined;
  return {
    environment,
    host: env.HOST?.trim() || '127.0.0.1',
    port: Number(port),
    databaseUrl: connectionUrl(env, 'DATABASE_URL', ['postgres:', 'postgresql:']),
    redisUrl: connectionUrl(env, 'REDIS_URL', ['redis:', 'rediss:']),
    authTotpKey, previousTotpKeys, documents, onboarding,
    trustedProxyIps,
    apiLimits: {
      ip: perMinute(env.API_IP_PER_MINUTE, 300),
      read: perMinute(env.API_READ_PER_MINUTE, 120),
      write: perMinute(env.API_WRITE_PER_MINUTE, 40),
      privileged: perMinute(env.API_PRIVILEGED_PER_MINUTE, 20),
    },
  };
}
