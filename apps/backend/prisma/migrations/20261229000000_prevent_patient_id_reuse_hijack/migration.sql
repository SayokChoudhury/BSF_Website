-- Guard against brand-new patient_admissions INSERTs (patient_account_id IS NULL)
-- silently hijacking an existing/archived patient's patient_finance_profiles row,
-- admission_episodes, and finance ledger solely because patient_id collided.
--
-- Restore & readmission flows always set NEW.patient_account_id explicitly, so
-- legitimate restores continue to link to the original patient account cleanly.

CREATE OR REPLACE FUNCTION "bsf_sync_admission_to_finance_profile"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_account_id UUID;
  v_episode_id UUID;
  v_next_seq INTEGER;
  v_is_active BOOLEAN;
BEGIN
  v_is_active := (LOWER(TRIM(NEW."admission_status")) <> 'discharged');

  IF TG_OP = 'INSERT' THEN
    -- Match strictly on patient_id so two different patients can never share
    -- a patient_finance_profiles account/ledger by name alone.
    SELECT "id" INTO v_account_id
    FROM "patient_finance_profiles"
    WHERE "patient_id" = NEW."patient_id"
    LIMIT 1;

    -- Refuse to silently merge a brand-new admission (patient_account_id IS NULL)
    -- into an existing/archived patient's profile and historical episodes.
    IF v_account_id IS NOT NULL AND NEW."patient_account_id" IS NULL THEN
      RAISE EXCEPTION
        'Cannot create a new admission with patient_id "%" because it already belongs to existing patient finance profile "%".',
        NEW."patient_id", v_account_id
        USING ERRCODE = '23505';
    END IF;

    IF v_account_id IS NULL THEN
      v_account_id := COALESCE(NEW."patient_account_id", gen_random_uuid());
      INSERT INTO "patient_finance_profiles" (
        "id", "patient_id", "patient_name", "father_name", "guardian_name",
        "guardian_phone_number", "guardian_email", "guardian_email_verified",
        "guardian_email_verified_at", "guardian_email_verification_note",
        "guardian_email_verified_by", "statement_email_excluded",
        "statement_email_exclusion_reason", "patient_photo_url", "patient_photo_key",
        "admission_status", "admission_date", "discharge_date", "last_settled_cutoff_at",
        "full_address", "assigned_room_bed_no", "created_at", "updated_at"
      ) VALUES (
        v_account_id, NEW."patient_id", NEW."patient_name", NEW."father_name", NEW."guardian_name",
        NEW."guardian_phone_number", NEW."guardian_email", NEW."guardian_email_verified",
        NEW."guardian_email_verified_at", NEW."guardian_email_verification_note",
        NEW."guardian_email_verified_by", NEW."statement_email_excluded",
        NEW."statement_email_exclusion_reason", NEW."patient_photo_url", NEW."patient_photo_key",
        NEW."admission_status", NEW."admission_date", NEW."discharge_date", NEW."last_settled_cutoff_at",
        NEW."full_address", NEW."assigned_room_bed_no", COALESCE(NEW."created_at", CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
      );
    ELSE
      UPDATE "patient_finance_profiles"
      SET
        "patient_name" = NEW."patient_name",
        "father_name" = NEW."father_name",
        "guardian_name" = NEW."guardian_name",
        "guardian_phone_number" = NEW."guardian_phone_number",
        "guardian_email" = NEW."guardian_email",
        "guardian_email_verified" = NEW."guardian_email_verified",
        "guardian_email_verified_at" = NEW."guardian_email_verified_at",
        "guardian_email_verification_note" = NEW."guardian_email_verification_note",
        "guardian_email_verified_by" = NEW."guardian_email_verified_by",
        "statement_email_excluded" = NEW."statement_email_excluded",
        "statement_email_exclusion_reason" = NEW."statement_email_exclusion_reason",
        "patient_photo_url" = NEW."patient_photo_url",
        "patient_photo_key" = NEW."patient_photo_key",
        "admission_status" = NEW."admission_status",
        "admission_date" = NEW."admission_date",
        "discharge_date" = NEW."discharge_date",
        "last_settled_cutoff_at" = COALESCE(NEW."last_settled_cutoff_at", "last_settled_cutoff_at"),
        "full_address" = NEW."full_address",
        "assigned_room_bed_no" = NEW."assigned_room_bed_no",
        "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = v_account_id;
    END IF;

    v_episode_id := NEW."current_episode_id";
    IF v_episode_id IS NULL THEN
      SELECT COALESCE(MAX("episode_sequence"), 0) + 1 INTO v_next_seq
      FROM "admission_episodes"
      WHERE "patient_account_id" = v_account_id;

      v_episode_id := gen_random_uuid();
      INSERT INTO "admission_episodes" (
        "id", "patient_account_id", "patient_id", "patient_name",
        "admission_date", "discharge_date", "admission_status",
        "episode_sequence", "is_current_active", "created_at", "updated_at"
      ) VALUES (
        v_episode_id, v_account_id, NEW."patient_id", NEW."patient_name",
        NEW."admission_date", NEW."discharge_date", NEW."admission_status",
        v_next_seq, v_is_active, COALESCE(NEW."created_at", CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
      );
    ELSE
      UPDATE "admission_episodes"
      SET
        "patient_name" = NEW."patient_name",
        "admission_date" = NEW."admission_date",
        "discharge_date" = NEW."discharge_date",
        "admission_status" = NEW."admission_status",
        "is_current_active" = v_is_active,
        "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = v_episode_id;
    END IF;

    IF NEW."patient_account_id" IS DISTINCT FROM v_account_id
       OR NEW."current_episode_id" IS DISTINCT FROM v_episode_id THEN
      UPDATE "patient_admissions"
      SET
        "patient_account_id" = v_account_id,
        "current_episode_id" = v_episode_id
      WHERE "patient_name" = NEW."patient_name";
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  v_account_id := COALESCE(NEW."patient_account_id", OLD."patient_account_id");
  IF v_account_id IS NULL THEN
    SELECT "id" INTO v_account_id
    FROM "patient_finance_profiles"
    WHERE "patient_id" = NEW."patient_id"
    LIMIT 1;
  END IF;

  IF v_account_id IS NOT NULL THEN
    UPDATE "patient_finance_profiles"
    SET
      "patient_name" = NEW."patient_name",
      "father_name" = NEW."father_name",
      "guardian_name" = NEW."guardian_name",
      "guardian_phone_number" = NEW."guardian_phone_number",
      "guardian_email" = NEW."guardian_email",
      "guardian_email_verified" = NEW."guardian_email_verified",
      "guardian_email_verified_at" = NEW."guardian_email_verified_at",
      "guardian_email_verification_note" = NEW."guardian_email_verification_note",
      "guardian_email_verified_by" = NEW."guardian_email_verified_by",
      "statement_email_excluded" = NEW."statement_email_excluded",
      "statement_email_exclusion_reason" = NEW."statement_email_exclusion_reason",
      "patient_photo_url" = NEW."patient_photo_url",
      "patient_photo_key" = NEW."patient_photo_key",
      "admission_status" = NEW."admission_status",
      "admission_date" = NEW."admission_date",
      "discharge_date" = NEW."discharge_date",
      "last_settled_cutoff_at" = NEW."last_settled_cutoff_at",
      "full_address" = NEW."full_address",
      "assigned_room_bed_no" = NEW."assigned_room_bed_no",
      "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = v_account_id;
  END IF;

  v_episode_id := COALESCE(NEW."current_episode_id", OLD."current_episode_id");
  IF v_episode_id IS NOT NULL THEN
    UPDATE "admission_episodes"
    SET
      "patient_name" = NEW."patient_name",
      "admission_date" = NEW."admission_date",
      "discharge_date" = NEW."discharge_date",
      "admission_status" = NEW."admission_status",
      "is_current_active" = v_is_active,
      "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = v_episode_id;
  END IF;

  RETURN NEW;
END;
$$;
