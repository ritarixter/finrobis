import { enforceLimit } from '../http/limits.js';
import { randomBytes } from 'node:crypto';
import { BadRequestException, Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { APP_CONFIG } from '../config.js';
import type { AppConfig } from '../config.js';
import { POSTGRES_POOL, REDIS_CLIENT } from '../infrastructure.js';
import { readTotp, totpKeyId } from '../key-management/totp.js';
import { digestToken, hashPassword, sealTotp, verifyPassword, verifyTotp } from './crypto.js';

export type Audience = 'customer' | 'staff';

export interface Session {
  userId: string;
  audience: Audience;
  expiresAt: Date;
}

interface Credentials {
  userId: string;
  version: string;
  passwordHash: string;
  totpSecret: string;
  totpKeyId: string | null;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(POSTGRES_POOL) private readonly postgres: Pool,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get key(): Buffer {
    if (!this.config.authTotpKey) throw new ServiceUnavailableException('Authentication is unavailable');
    return this.config.authTotpKey;
  }

  async setCredentials(
    userId: string,
    audience: Audience,
    password: string,
    totpSecret: string,
    contactVerification?: { emailAt: Date; phoneAt: Date },
  ): Promise<boolean> {
    if (password.length < 12 || !password.trim() || Buffer.byteLength(password) > 256 ||
        !/^[A-Z2-7]{32,64}$/.test(totpSecret) ||
        (audience === 'customer' && !contactVerification)) {
      throw new BadRequestException('Valid password, TOTP secret and applicable contact verification are required');
    }

    const encryptedSecret = sealTotp(totpSecret, this.key, `${audience}:${userId.toLowerCase()}`);
    const passwordHash = await hashPassword(password);
    const result = await this.postgres.query(
      `WITH changed AS (
          INSERT INTO auth.credentials
            (user_id, audience, bound_email, password_hash, totp_secret, email_verified_at, phone_verified_at, totp_key_id)
          SELECT id, $2, email, $3, $4, $5, $6, $7 FROM client_identity.users WHERE id = $1
          ON CONFLICT (user_id, audience) DO UPDATE SET
            bound_email = EXCLUDED.bound_email, password_hash = EXCLUDED.password_hash,
            totp_secret = EXCLUDED.totp_secret, totp_key_id = EXCLUDED.totp_key_id, email_verified_at = EXCLUDED.email_verified_at,
            phone_verified_at = EXCLUDED.phone_verified_at, disabled_at = NULL, version = gen_random_uuid()
          RETURNING user_id, audience
       )
       INSERT INTO auth.security_events (user_id, audience, event)
       SELECT user_id, audience, 'credentials_set' FROM changed`,
      [userId, audience, passwordHash, encryptedSecret, contactVerification?.emailAt, contactVerification?.phoneAt, totpKeyId(this.key)],
    );
    return result.rowCount === 1;
  }

  async login(
    audience: Audience, email: string, password: string, otp: string, ip: string, requestId?: string,
  ): Promise<Session & { token: string }> {
    const key = this.key;
    await this.limit(`ip:${digestToken(ip)}`, 50);

    const { rows: [credentials] } = await this.postgres.query<Credentials>(
      `SELECT c.user_id AS "userId", c.version, c.password_hash AS "passwordHash", c.totp_secret AS "totpSecret", c.totp_key_id AS "totpKeyId"
       FROM client_identity.users AS u
       JOIN auth.credentials AS c ON c.user_id = u.id AND c.bound_email = u.email
       WHERE u.email = lower($1) AND c.audience = $2 AND c.disabled_at IS NULL`,
      [email, audience],
    );

    await this.limit(`account:${audience}:${credentials?.userId ?? digestToken(email.toLowerCase())}`, 8);
    const validPassword = await verifyPassword(password, credentials?.passwordHash);
    if (credentials && validPassword) {
      const secret = readTotp(credentials.totpSecret, `${audience}:${credentials.userId}`,
        credentials.totpKeyId,[key,...this.config.previousTotpKeys]);
      const step = verifyTotp(secret, otp);
      if (step !== null) {
        const token = randomBytes(32).toString('base64url');
        const { rows: [session] } = await this.postgres.query<Session>(
          `WITH consumed AS (
             UPDATE auth.credentials SET last_totp_step = $4
             WHERE user_id = $1 AND audience = $2 AND version = $3 AND disabled_at IS NULL
               AND (last_totp_step IS NULL OR last_totp_step < $4)
             RETURNING user_id, audience, version
           ), issued AS (
             INSERT INTO auth.sessions (token_hash, user_id, audience, credential_version, expires_at)
             SELECT $5, user_id, audience, version, statement_timestamp() + interval '8 hours' FROM consumed
             RETURNING id, user_id, audience, expires_at
           ), recorded AS (
             INSERT INTO auth.security_events (user_id, audience, event, request_id, session_id)
             SELECT user_id, audience, 'login_succeeded', $6, id FROM issued
           )
           SELECT user_id AS "userId", audience, expires_at AS "expiresAt" FROM issued`,
          [credentials.userId, audience, credentials.version, step, digestToken(token), requestId],
        );
        if (session) return { ...session, token };
      }
    }

    await this.postgres.query(
      "INSERT INTO auth.security_events (user_id, audience, event, request_id) VALUES ($1, $2, 'login_failed', $3)",
      [credentials?.userId, audience, requestId],
    );
    throw new UnauthorizedException('Invalid credentials');
  }

  private limit(scope: string, maximum: number) {
    return enforceLimit(this.redis, 'auth:login:' + scope, maximum, 300);
  }

  limitSession(session: Session, category: 'read' | 'write' | 'privileged') {
    const key = ['api', category, session.audience, session.userId].join(':');
    return enforceLimit(this.redis, key, this.config.apiLimits[category], 60);
  }

  async authenticate(token: string, audience: Audience): Promise<Session> {
    const { rows: [session] } = await this.postgres.query<Session>(
      `UPDATE auth.sessions AS s SET last_seen_at = GREATEST(s.last_seen_at, statement_timestamp())
       FROM auth.credentials AS c
       WHERE s.token_hash = $1 AND s.audience = $2 AND s.revoked_at IS NULL
         AND s.expires_at > statement_timestamp()
         AND s.last_seen_at > statement_timestamp() - interval '15 minutes'
         AND c.user_id = s.user_id AND c.audience = s.audience
         AND c.version = s.credential_version AND c.disabled_at IS NULL
       RETURNING s.user_id AS "userId", s.audience, s.expires_at AS "expiresAt"`,
      [digestToken(token), audience],
    );
    if (!session) throw new UnauthorizedException('Invalid session');
    return session;
  }

  async logout(token: string, audience: Audience, requestId?: string): Promise<void> {
    await this.postgres.query(
      `WITH revoked AS (
         UPDATE auth.sessions SET revoked_at = statement_timestamp()
         WHERE token_hash = $1 AND audience = $2 AND revoked_at IS NULL
         RETURNING id, user_id, audience
       )
       INSERT INTO auth.security_events (user_id, audience, event, request_id, session_id)
       SELECT user_id, audience, 'logout', $3, id FROM revoked`,
      [digestToken(token), audience, requestId],
    );
  }

  async disableCredentials(userId: string, audience: Audience): Promise<void> {
    await this.postgres.query(
      `WITH disabled AS (
         UPDATE auth.credentials SET disabled_at = statement_timestamp(), version = gen_random_uuid()
         WHERE user_id = $1 AND audience = $2 AND disabled_at IS NULL
         RETURNING user_id, audience
       )
       INSERT INTO auth.security_events (user_id, audience, event)
       SELECT user_id, audience, 'credentials_disabled' FROM disabled`,
      [userId, audience],
    );
  }
}
