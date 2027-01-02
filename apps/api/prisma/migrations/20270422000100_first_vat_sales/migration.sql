-- Expand only: a new table the release running during the deploy never uses.
CREATE TABLE "first_vat_sales" (
    "region" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "soldAt" TIMESTAMP(3) NOT NULL,
    "registerBy" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "first_vat_sales_pkey" PRIMARY KEY ("region")
);
