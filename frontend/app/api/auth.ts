/**
 * Mock authentication API.
 *
 * Temporary stand-in for the real backend: credentials are compared as plain
 * text and no security is implied. Replace `login` with a real request when
 * the auth service is available; keep the same return/error contract.
 */

const MOCK_CREDENTIALS = {
  login: "admin@mail.com",
  password: "123456",
} as const;

const MOCK_LATENCY_MS = 700;
const SESSION_STORAGE_KEY = "finorbis-auth-session";

export type AuthErrorCode = "invalid_credentials" | "network";

export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode) {
    super(code);
    this.name = "AuthError";
    this.code = code;
  }
}

export interface LoginRequest {
  login: string;
  password: string;
}

export interface AuthSession {
  token: string;
  user: {
    login: string;
    name: string;
    accountReference: string;
  };
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function login({ login, password }: LoginRequest): Promise<AuthSession> {
  await delay(MOCK_LATENCY_MS);

  if (
    login.trim().toLowerCase() !== MOCK_CREDENTIALS.login ||
    password !== MOCK_CREDENTIALS.password
  ) {
    throw new AuthError("invalid_credentials");
  }

  const session: AuthSession = {
    token: "mock-token",
    user: {
      login: MOCK_CREDENTIALS.login,
      name: "Admin",
      accountReference: "Account FB-000000",
    },
  };

  window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  return session;
}

export function logout() {
  window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
}

export function getSession(): AuthSession | null {
  const rawSession = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (!rawSession) return null;

  try {
    return JSON.parse(rawSession) as AuthSession;
  } catch {
    return null;
  }
}
