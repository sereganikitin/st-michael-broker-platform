ALTER TABLE "lots"
  ADD COLUMN "layout_code" TEXT,
  ADD COLUMN "layout_type" TEXT,
  ADD COLUMN "selling_points" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
