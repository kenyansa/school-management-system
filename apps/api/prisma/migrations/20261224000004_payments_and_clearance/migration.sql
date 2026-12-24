-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('prompt', 'manual');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'paid', 'failed', 'review', 'reversed');

-- CreateEnum
CREATE TYPE "WaiverStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "AgreementReason" AS ENUM ('financial_difficulty', 'disputed', 'other');

-- CreateEnum
CREATE TYPE "ClearanceState" AS ENUM ('open', 'cleared', 'closed_with_debt');

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "student_id" UUID NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "amount" INTEGER NOT NULL,
    "phone" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "resolved_at" TIMESTAMPTZ,
    "note" TEXT,
    "callback_token_hash" TEXT,
    "checkout_request_id" TEXT,
    "receipt" TEXT,
    "received_amount" INTEGER,
    "next_check_at" TIMESTAMPTZ,
    "started_by_id" UUID NOT NULL,
    "started_by" TEXT NOT NULL,
    "confirmed_by" TEXT,
    "paid_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_charges" (
    "payment_id" UUID NOT NULL,
    "charge_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "open" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "payment_charges_pkey" PRIMARY KEY ("payment_id","charge_id")
);

-- CreateTable
CREATE TABLE "mpesa_messages" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mpesa_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "receipt" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "recorded_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waivers" (
    "id" UUID NOT NULL,
    "charge_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "hardship" BOOLEAN NOT NULL DEFAULT false,
    "status" "WaiverStatus" NOT NULL DEFAULT 'pending',
    "requested_by_id" UUID NOT NULL,
    "requested_by" TEXT NOT NULL,
    "decided_by" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "debt_agreements" (
    "id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "owed" INTEGER NOT NULL,
    "reason" "AgreementReason" NOT NULL,
    "promise_on" DATE,
    "note" TEXT,
    "recorded_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "debt_agreements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clearances" (
    "id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "state" "ClearanceState" NOT NULL DEFAULT 'open',
    "office_items" TEXT[],
    "note" TEXT,
    "decided_by" TEXT,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clearances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clearance_checks" (
    "clearance_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "note" TEXT,
    "checked_by" TEXT NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clearance_checks_pkey" PRIMARY KEY ("clearance_id","key")
);

-- CreateTable
CREATE TABLE "certificates" (
    "student_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "received_on" DATE NOT NULL,
    "collected_on" DATE,
    "collected_by" TEXT,
    "id_seen" TEXT,
    "permission_note" TEXT,
    "owed_then" INTEGER,
    "recorded_by" TEXT,

    CONSTRAINT "certificates_pkey" PRIMARY KEY ("student_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_number_key" ON "payments"("number");

-- CreateIndex
CREATE UNIQUE INDEX "payments_callback_token_hash_key" ON "payments"("callback_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "payments_checkout_request_id_key" ON "payments"("checkout_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_receipt_key" ON "payments"("receipt");

-- CreateIndex
CREATE INDEX "payments_student_id_idx" ON "payments"("student_id");

-- CreateIndex
CREATE INDEX "payments_next_check_at_idx" ON "payments"("next_check_at");

-- CreateIndex
CREATE INDEX "payments_phone_created_at_idx" ON "payments"("phone", "created_at");

-- CreateIndex
CREATE INDEX "payment_charges_charge_id_idx" ON "payment_charges"("charge_id");

-- CreateIndex
CREATE INDEX "mpesa_messages_payment_id_idx" ON "mpesa_messages"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_receipt_key" ON "refunds"("receipt");

-- CreateIndex
CREATE INDEX "refunds_payment_id_idx" ON "refunds"("payment_id");

-- CreateIndex
CREATE INDEX "waivers_charge_id_idx" ON "waivers"("charge_id");

-- CreateIndex
CREATE INDEX "debt_agreements_student_id_idx" ON "debt_agreements"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "clearances_student_id_key" ON "clearances"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_number_key" ON "certificates"("number");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_charges" ADD CONSTRAINT "payment_charges_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_charges" ADD CONSTRAINT "payment_charges_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mpesa_messages" ADD CONSTRAINT "mpesa_messages_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "debt_agreements" ADD CONSTRAINT "debt_agreements_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clearances" ADD CONSTRAINT "clearances_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clearance_checks" ADD CONSTRAINT "clearance_checks_clearance_id_fkey" FOREIGN KEY ("clearance_id") REFERENCES "clearances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE UNIQUE INDEX "one_open_attempt_per_charge" ON "payment_charges"("charge_id") WHERE "open";
CREATE UNIQUE INDEX "one_pending_waiver_per_charge" ON "waivers"("charge_id") WHERE "status" = 'pending';
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "waivers" ADD CONSTRAINT "waivers_amount_positive" CHECK ("amount" > 0);
