-- CreateEnum
CREATE TYPE "FinanceTransactionType" AS ENUM ('PAYMENT', 'BILL', 'EXPENSE', 'ADVANCE', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "FinanceCategory" AS ENUM ('TREATMENT_FEE', 'MEDICINE', 'DOCTOR_VISIT', 'ROOM_BOARD', 'DIAGNOSTICS', 'ADMISSION_ADVANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "FinancePaymentMethod" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'N_A');

-- CreateEnum
CREATE TYPE "FinanceTransactionStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED', 'REFUNDED');

-- CreateTable
CREATE TABLE "patient_admissions" (
    "patient_name" VARCHAR(160) NOT NULL,
    "patient_id" VARCHAR(60) NOT NULL,
    "father_name" VARCHAR(160),
    "age" INTEGER,
    "gender" VARCHAR(40),
    "date_of_birth" DATE,
    "mobile_number" VARCHAR(40),
    "full_address" TEXT,
    "occupation" VARCHAR(120),
    "marital_status" VARCHAR(40),
    "emergency_contact_number" VARCHAR(40),
    "admission_date" DATE NOT NULL,
    "admission_time" VARCHAR(30),
    "referred_by" VARCHAR(160),
    "admission_type" VARCHAR(80),
    "main_addiction" VARCHAR(160),
    "duration_of_addiction" VARCHAR(120),
    "previous_rehab_history" TEXT,
    "reason_for_admission" TEXT,
    "assigned_counsellor" VARCHAR(160),
    "assigned_room_bed_no" VARCHAR(60),
    "alcohol_consumption_history" TEXT,
    "drug_consumption_history" TEXT,
    "substance_type" VARCHAR(200),
    "daily_consumption_quantity" VARCHAR(160),
    "consumption_frequency" VARCHAR(120),
    "age_at_first_use" INTEGER,
    "last_consumption_date" DATE,
    "withdrawal_symptoms" TEXT,
    "previous_relapse_history" TEXT,
    "family_addiction_history" TEXT,
    "previous_medical_illness" TEXT,
    "current_medical_problems" TEXT,
    "previous_surgery" TEXT,
    "current_medications" TEXT,
    "allergies" TEXT,
    "psychiatric_history" TEXT,
    "sleep_pattern" VARCHAR(160),
    "appetite" VARCHAR(160),
    "mental_health_assessment" TEXT,
    "doctor_observations" TEXT,
    "emergency_medical_notes" TEXT,
    "initial_assessment_date" DATE,
    "individual_counselling_sessions" TEXT,
    "family_counselling_sessions" TEXT,
    "psychiatrist_consultation" TEXT,
    "general_physician_consultation" TEXT,
    "daily_progress_report" TEXT,
    "behavioural_observations" TEXT,
    "treatment_plan" TEXT,
    "medication_records" TEXT,
    "recovery_progress" TEXT,
    "discharge_date" DATE,
    "total_treatment_days" INTEGER,
    "discharge_status" VARCHAR(80),
    "reason_for_discharge" TEXT,
    "counsellor_final_remarks" TEXT,
    "doctor_final_remarks" TEXT,
    "follow_up_appointment_date" DATE,
    "aftercare_plan" TEXT,
    "family_handover_details" TEXT,
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "patient_admissions_pkey" PRIMARY KEY ("patient_name")
);

-- CreateTable
CREATE TABLE "patient_financial_transactions" (
    "id" UUID NOT NULL,
    "patient_name" VARCHAR(160) NOT NULL,
    "transaction_type" "FinanceTransactionType" NOT NULL,
    "category" "FinanceCategory" NOT NULL DEFAULT 'TREATMENT_FEE',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "transaction_amount_inr" DECIMAL(12,2) NOT NULL,
    "transaction_date" TIMESTAMPTZ NOT NULL,
    "transaction_reason" VARCHAR(500) NOT NULL,
    "payment_method" "FinancePaymentMethod",
    "reference_no" VARCHAR(100),
    "status" "FinanceTransactionStatus" NOT NULL DEFAULT 'PENDING',
    "is_settled" BOOLEAN NOT NULL DEFAULT false,
    "settled_at" TIMESTAMPTZ,
    "cancelled_or_refunded_at" TIMESTAMPTZ,
    "status_note" VARCHAR(300),
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "patient_financial_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "patient_admissions_patient_id_key" ON "patient_admissions"("patient_id");

-- CreateIndex
CREATE INDEX "patient_admissions_admission_date_idx" ON "patient_admissions"("admission_date" DESC);

-- CreateIndex
CREATE INDEX "patient_admissions_discharge_status_idx" ON "patient_admissions"("discharge_status");

-- CreateIndex
CREATE INDEX "patient_financial_transactions_patient_name_transaction_dat_idx" ON "patient_financial_transactions"("patient_name", "transaction_date" DESC);

-- CreateIndex
CREATE INDEX "patient_financial_transactions_status_transaction_date_idx" ON "patient_financial_transactions"("status", "transaction_date" DESC);

-- CreateIndex
CREATE INDEX "patient_financial_transactions_transaction_type_idx" ON "patient_financial_transactions"("transaction_type");

-- AddForeignKey
ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_admissions" ADD CONSTRAINT "patient_admissions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_patient_name_fkey" FOREIGN KEY ("patient_name") REFERENCES "patient_admissions"("patient_name") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "patient_financial_transactions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Enforce INR currency and strictly positive transaction amount at DB level
ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "chk_finance_currency_inr" CHECK ("currency" = 'INR');
ALTER TABLE "patient_financial_transactions" ADD CONSTRAINT "chk_finance_amount_positive" CHECK ("transaction_amount_inr" > 0);
