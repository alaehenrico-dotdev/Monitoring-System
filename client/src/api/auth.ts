import { http } from "./http";
import type { AuthUser } from "../types";

export type LoginResponse =
  | { token: string; user: AuthUser }
  | { mfaRequired: true; mfaToken: string };

export function login(username: string, password: string, rememberDevice = false) {
  return http.post<LoginResponse>("/auth/login", { username, password, rememberDevice });
}

/// Second step of a two-step sign-in: the half-way token from `login` plus a 6-digit
/// code from the authenticator app (or a one-time recovery code).
export function loginWithCode(mfaToken: string, code: string) {
  return http.post<{ token: string; user: AuthUser }>("/auth/login/mfa", { mfaToken, code });
}

export function getMe() {
  return http.get<AuthUser>("/auth/me");
}

/// Changes the signed-in user's own password. The server signs out every other
/// session and returns a fresh token for this one.
export function changePassword(currentPassword: string, newPassword: string, rememberDevice = false) {
  return http.post<{ token: string; user: AuthUser }>("/auth/change-password", { currentPassword, newPassword, rememberDevice });
}

/// Ends the user's sessions on every device; the response is a fresh token for this one.
export function signOutEverywhere(rememberDevice = false) {
  return http.post<{ token: string; user: AuthUser }>("/auth/sign-out-everywhere", { rememberDevice });
}

export type DeviceSession = {
  id: string;
  device: string;
  ip: string | null;
  remembered: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
};

/// Every device currently signed in to this account.
export function getSessions() {
  return http.get<DeviceSession[]>("/auth/sessions");
}

/// Signs one other device out (the server refuses the current one).
export function revokeSession(id: string) {
  return http.delete<{ success: true }>("/auth/sessions/" + encodeURIComponent(id));
}

export function startMfaSetup(password: string) {
  return http.post<{ secret: string; otpauthUrl: string }>("/auth/mfa/setup", { password });
}

export function enableMfa(code: string) {
  return http.post<{ recoveryCodes: string[] }>("/auth/mfa/enable", { code });
}

export function disableMfa(password: string, code: string) {
  return http.post<{ success: true }>("/auth/mfa/disable", { password, code });
}

/// Forgot password (signed out): the one-time code an administrator issued, plus a new password.
export function resetPasswordWithCode(username: string, code: string, newPassword: string) {
  return http.post<{ success: true }>("/auth/forgot-password/reset", { username, code, newPassword });
}

/// Re-checks the signed-in user's password (403 if wrong) without changing the session.
export function verifyPassword(password: string) {
  return http.post<{ success: true }>("/auth/verify-password", { password });
}

/// Forgot password, admins only: emails a one-time code to the account's verified recovery email.
/// The answer is always the same - it never says whether the account exists or has an email.
export function requestResetEmail(username: string) {
  return http.post<{ success: true; message: string }>("/auth/forgot-password/request", { username });
}

/// A signed-in admin sets or changes their own recovery email. A confirmation link goes to the new address.
export function setRecoveryEmail(email: string, password: string) {
  return http.post<{ success: true }>("/auth/recovery-email", { email, password });
}

/// The link from the confirmation email (no sign-in needed: the mailbox is the proof).
export function verifyRecoveryEmail(token: string) {
  return http.post<{ success: true }>("/auth/email/verify", { token });
}
