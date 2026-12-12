-- B-22 / BR-VER-17 (approved D-31), WF-086 Data Match, VCASE-15: the reviewer types the value the document shows and
-- marks each field Match or Check (no OCR, no registry lookup). Additive: existing cases start with no rows.
-- AlterTable
ALTER TABLE "verification_cases" ADD COLUMN "data_match" JSONB NOT NULL DEFAULT '{}';

-- The JSON must be an object keyed by field.
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_data_match_object_ck" CHECK (jsonb_typeof("data_match") = 'object');
