-- One website update per member at a time: the agents can take most of a minute.
ALTER TABLE "SiteTarget" ADD COLUMN "publishingUntil" TIMESTAMP(3);
