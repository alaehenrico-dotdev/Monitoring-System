import type { Request, Response } from "express";
import { z } from "zod";
import { completeMfaLogin, login } from "../services/auth.service";
import { assertAdminPassword } from "../services/adminPassword.service";
import { confirmEmail, requestEmailChange, requestResetEmail } from "../services/recoveryEmail.service";
import { changeOwnPassword, getSecurityFlags, resetPasswordWithCode, signOutEverywhere } from "../services/users.service";
import { disableMfa, enableMfa, startMfaSetup } from "../services/mfa.service";
import { listSessions, revokeSession, type SessionContext } from "../services/session.service";
import { PASSWORD_MAX } from "../utils/password";
import { HttpError } from "../utils/HttpError";

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
  // The "Remember this device" tick: a longer session (REMEMBER_DEVICE_DAYS).
  rememberDevice: z.boolean().optional(),
});

const contextOf = (req: Request): SessionContext => ({ ip: req.ip, userAgent: req.get("user-agent") });

export async function postLogin(req: Request, res: Response) {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) throw HttpError.badRequest("Invalid credentials payload", parsed.error.flatten());

  const result = await login(parsed.data.username, parsed.data.password, req.ip, parsed.data.rememberDevice === true, req.get("user-agent"));
  res.json(result);
}

/// Who is signed in, plus the two account-security flags the app needs on every
/// screen: whether a password change is still required, and whether two-step is on.
export async function getMe(req: Request, res: Response) {
  res.json({ ...req.user, ...(await getSecurityFlags(req.user!.id)) });
}

const mfaLoginSchema = z.object({ mfaToken: z.string().min(1), code: z.string().min(1).max(32) });

export async function postMfaLogin(req: Request, res: Response) {
  const parsed = mfaLoginSchema.safeParse(req.body);
  if (!parsed.success) throw HttpError.badRequest("A verification code is required");
  res.json(await completeMfaLogin(parsed.data.mfaToken, parsed.data.code, req.ip, req.get("user-agent")));
}

// The new password's own rules (length floor, weak list, username) are enforced in the
// service; here only the shape and the 72-byte ceiling.
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(1).max(PASSWORD_MAX),
  // Keeps a remembered device remembered, since the new token replaces the old one.
  rememberDevice: z.boolean().optional(),
});

export async function postChangePassword(req: Request, res: Response) {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) throw HttpError.badRequest("Current and new password are required");
  res.json(await changeOwnPassword(req.user!.id, parsed.data.currentPassword, parsed.data.newPassword, parsed.data.rememberDevice === true, contextOf(req)));
}

export async function postSignOutEverywhere(req: Request, res: Response) {
  res.json(await signOutEverywhere(req.user!.id, req.body?.rememberDevice === true, contextOf(req)));
}

/// The devices the signed-in person is signed in on, the one making this request marked `current`.
export async function getSessions(req: Request, res: Response) {
  res.json(await listSessions(req.user!.id, req.user!.sid));
}

/// Signs one of their other devices out.
export async function deleteSession(req: Request, res: Response) {
  await revokeSession(req.user!.id, String(req.params.id), req.user!.sid);
  res.json({ success: true });
}

export async function postMfaSetup(req: Request, res: Response) {
  res.json(await startMfaSetup(req.user!.id, typeof req.body?.password === "string" ? req.body.password : undefined));
}

export async function postMfaEnable(req: Request, res: Response) {
  const code = typeof req.body?.code === "string" ? req.body.code : "";
  res.json(await enableMfa(req.user!.id, code));
}

export async function postMfaDisable(req: Request, res: Response) {
  const password = typeof req.body?.password === "string" ? req.body.password : undefined;
  const code = typeof req.body?.code === "string" ? req.body.code : "";
  await disableMfa(req.user!.id, password, code);
  res.json({ success: true });
}

const forgotPasswordSchema = z.object({
  username: z.string().min(1).max(64),
  code: z.string().min(1).max(32),
  newPassword: z.string().min(1).max(PASSWORD_MAX),
});

/// Public (the person cannot sign in): username + the code an administrator issued + a new password.
export async function postForgotPasswordReset(req: Request, res: Response) {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) throw HttpError.badRequest("Username, reset code and new password are required");
  await resetPasswordWithCode(parsed.data.username.trim(), parsed.data.code, parsed.data.newPassword, req.ip);
  res.json({ success: true });
}

/// "Is this really the account holder?" without issuing a new session - used by the client's
/// desktop-mode gate on a touch device. 403 on a wrong password, 429 after repeated misses
/// (the same per-user lockout every other password re-check uses).
export async function postVerifyPassword(req: Request, res: Response) {
  await assertAdminPassword(req.user!.id, typeof req.body?.password === "string" ? req.body.password : undefined);
  res.json({ success: true });
}

/// Public, and the answer is always the same: it never says whether the account exists or has an email.
export async function postForgotPasswordRequest(req: Request, res: Response) {
  await requestResetEmail(req.body?.username, req.ip);
  res.json({ success: true, message: "If that administrator account has a verified recovery email, a code was sent to it." });
}

/// A signed-in admin sets or changes THEIR OWN recovery email (needs their password).
export async function postRecoveryEmail(req: Request, res: Response) {
  await requestEmailChange(req.user!.id, req.body?.email, typeof req.body?.password === "string" ? req.body.password : undefined);
  res.json({ success: true });
}

/// Public: the link from the confirmation mail.
export async function postVerifyEmail(req: Request, res: Response) {
  await confirmEmail(req.body?.token);
  res.json({ success: true });
}
