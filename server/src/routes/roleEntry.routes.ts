import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import { authenticate, authorize, ROLES } from "../middleware/auth";
import { getMyRoleEntries, getRoleStatus, postRoleEntry } from "../controllers/roleEntry.controller";

const router = Router();

// Production's own page. Receiving and Delivery Out are added here when their pages are built;
// until then they are refused at the allow-list (middleware/auth.ts) and by authorize().
router.get("/mine", authenticate, authorize(ROLES.PRODUCTION), asyncHandler(getMyRoleEntries));
router.get("/status", authenticate, authorize(ROLES.PRODUCTION), asyncHandler(getRoleStatus));
router.post("/", authenticate, authorize(ROLES.PRODUCTION), asyncHandler(postRoleEntry));

export default router;
