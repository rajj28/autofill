-- The rule-based scorer's notes were published as portfolio text. Remove them
-- where they are still exactly as generated; anything the owner edited is kept.
UPDATE "PortfolioItem" p
SET "impact" = NULL
FROM "Curation" c
WHERE c."evidenceId" = p."evidenceId" AND c."model" LIKE 'heuristic%' AND p."impact" = c."potentialImpact";

UPDATE "PortfolioItem" p
SET "summary" = ''
FROM "Curation" c
WHERE c."evidenceId" = p."evidenceId" AND c."model" LIKE 'heuristic%' AND p."summary" = c."whyItMatters" AND c."whyItMatters" <> '';

UPDATE "PortfolioItem" p
SET "description" = COALESCE(
  NULLIF(btrim(left(p."description", length(p."description") - length(c."whyItMatters"))), ''),
  NULLIF(p."summary", ''),
  p."title"
)
FROM "Curation" c
WHERE c."evidenceId" = p."evidenceId" AND c."model" LIKE 'heuristic%' AND c."whyItMatters" <> ''
  AND right(p."description", length(c."whyItMatters")) = c."whyItMatters";
