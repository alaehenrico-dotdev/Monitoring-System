-- One amount entered from a movement role's own page (Production first). The amount goes into the
-- grid column through the normal entry save; this table records where it came from.
CREATE TABLE `role_entries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `role` ENUM('ENCODER', 'SUPERVISOR_ADMIN', 'AUDITOR', 'PRODUCTION', 'RECEIVING', 'DELIVERY_OUT') NOT NULL,
    `columnKey` VARCHAR(64) NOT NULL,
    `location` ENUM('ONLINE', 'OFFLINE', 'TOTAL') NOT NULL,
    `productId` INTEGER NOT NULL,
    `quantity` DECIMAL(14, 2) NOT NULL,
    `entryDate` DATE NOT NULL,
    `shift` ENUM('MORNING', 'NIGHT') NOT NULL,
    `enteredById` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `role_entries_enteredById_entryDate_shift_idx`(`enteredById`, `entryDate`, `shift`),
    INDEX `role_entries_role_entryDate_shift_idx`(`role`, `entryDate`, `shift`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `role_entries` ADD CONSTRAINT `role_entries_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `role_entries` ADD CONSTRAINT `role_entries_enteredById_fkey` FOREIGN KEY (`enteredById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
