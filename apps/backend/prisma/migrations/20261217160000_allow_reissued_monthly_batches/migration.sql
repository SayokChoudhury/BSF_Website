-- Narrow partial unique index on monthly batches so concurrent PENDING/PROCESSING batches are still prevented,
-- while clicking "Run Previous Month Batch" (or manual workflow_dispatch) creates a brand-new batch after
-- an earlier monthly batch has already finished (COMPLETED / PARTIAL_FAILURE / FAILED).
DROP INDEX IF EXISTS "uq_monthly_invoice_batch_active";

CREATE UNIQUE INDEX "uq_monthly_invoice_batch_active"
  ON "invoice_batches"("billing_year_month")
  WHERE "batch_type" IN ('MONTHLY_SCHEDULED', 'MONTHLY_MANUAL')
    AND "status" IN ('PENDING', 'PROCESSING');
