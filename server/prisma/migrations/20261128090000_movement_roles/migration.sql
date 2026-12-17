-- Adds the PRODUCTION, RECEIVING and DELIVERY_OUT roles. Sign-in and an empty page only for now:
-- the API refuses them every route but their own account endpoints (middleware/auth.ts).
ALTER TABLE `users` MODIFY `role` ENUM('ENCODER', 'SUPERVISOR_ADMIN', 'AUDITOR', 'PRODUCTION', 'RECEIVING', 'DELIVERY_OUT') NOT NULL;
