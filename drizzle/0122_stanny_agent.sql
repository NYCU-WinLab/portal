-- The lab's own Stanny in chat (issue 596): nobody owns it (check agents_owner).
-- Hidden from members until STANNY_CHAT_MEMBERS names them.
INSERT INTO "agents" ("handle", "name") VALUES ('stanny', '小昱宏') ON CONFLICT ("handle") DO NOTHING;
