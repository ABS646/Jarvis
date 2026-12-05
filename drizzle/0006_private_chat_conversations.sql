CREATE TABLE `chat_conversations` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `conversationId` varchar(80) NOT NULL,
  `title` varchar(191) NOT NULL DEFAULT 'New command session',
  `messages` longtext NOT NULL,
  `archived` int NOT NULL DEFAULT 0,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `chat_conversations_id` PRIMARY KEY(`id`),
  CONSTRAINT `chat_conversations_user_conversation_unique` UNIQUE(`userId`,`conversationId`)
);
