CREATE TABLE `finance_entries` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `provider` varchar(64) NOT NULL,
  `category` varchar(64) NOT NULL,
  `description` varchar(500) NOT NULL,
  `amountMinor` int NOT NULL,
  `currency` varchar(3) NOT NULL DEFAULT 'NGN',
  `status` enum('planned','due','paid','cancelled') NOT NULL DEFAULT 'planned',
  `reference` varchar(191),
  `incurredAt` timestamp,
  `dueAt` timestamp,
  `paidAt` timestamp,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `finance_entries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `finance_budgets` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `category` varchar(64) NOT NULL,
  `monthlyLimitMinor` int NOT NULL,
  `currency` varchar(3) NOT NULL DEFAULT 'NGN',
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `finance_budgets_id` PRIMARY KEY(`id`),
  CONSTRAINT `finance_budgets_user_category_unique` UNIQUE(`userId`,`category`)
);