import type { Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../utils/HttpError";
import { parseDateOnly } from "../utils/date";
import { parseShift } from "../utils/shift";
import { addRoleEntry, getRoleEntryStatus, listMyRoleEntries } from "../services/roleEntry.service";

const createSchema = z.object({
  location: z.enum(["ONLINE", "OFFLINE"]),
  productId: z.number().int().positive(),
  quantity: z.number().finite().positive().max(99_999_999),
  date: z.string(),
  shift: z.enum(["MORNING", "NIGHT"]),
});

function me(req: Request) {
  if (!req.user) throw HttpError.unauthorized();
  return req.user;
}

export async function postRoleEntry(req: Request, res: Response) {
  const user = me(req);
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw HttpError.badRequest(parsed.error.issues[0]?.message ?? "Invalid entry", parsed.error.flatten());
  const { date, shift, ...rest } = parsed.data;
  const row = await addRoleEntry(user.role, { ...rest, entryDate: parseDateOnly(date), shift: parseShift(shift) }, user.id);
  res.status(201).json(row);
}

export async function getMyRoleEntries(req: Request, res: Response) {
  const user = me(req);
  res.json(await listMyRoleEntries(user.id, parseDateOnly(req.query.date), parseShift(req.query.shift)));
}

export async function getRoleStatus(req: Request, res: Response) {
  const user = me(req);
  res.json(await getRoleEntryStatus(user.role, parseDateOnly(req.query.date), parseShift(req.query.shift)));
}
