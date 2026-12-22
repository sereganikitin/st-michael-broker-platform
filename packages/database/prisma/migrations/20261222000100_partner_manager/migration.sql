-- Single audited change to the partner card, never reapplied at API startup.
-- Guard the live pair so an intervening reassignment is not overwritten.
WITH partner AS (
  SELECT jsonb_build_object(
    'name', 'Юрий Никитчук',
    'role', 'Руководитель отдела по работе с партнёрами',
    'phone', '+7 (919) 999-00-49',
    'additionalPhones', '[]'::jsonb,
    'photo', '/v2/img/manager-yuri-nikitchuk-20261222.webp'
  ) AS card
), changed AS (
  UPDATE "site_content" AS c
  SET "value" = jsonb_set(jsonb_set(c."value", '{manager}', p.card), '{managers,0}', p.card),
      "updated_at" = CURRENT_TIMESTAMP, "updated_by" = NULL
  FROM partner AS p
  WHERE c."key" = 'contact'
    AND c."value" #>> '{manager,name}' = 'Вишневская Анастасия'
    AND c."value" #>> '{manager,phone}' = '+7 (930) 012-94-52'
    AND c."value" #>> '{managers,0,name}' = 'Дарья Великанова'
    AND c."value" #>> '{managers,0,phone}' = '+7 (930) 012-94-52'
  RETURNING c."key", c."value"
)
INSERT INTO "site_content_revisions" ("id", "key", "value", "editor_name")
SELECT gen_random_uuid()::text, "key", "value", 'Обновление контакта партнёров · 22.12.2026'
FROM changed;
