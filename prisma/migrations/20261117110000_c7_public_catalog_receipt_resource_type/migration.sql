-- Extend the existing idempotency receipt allowlist for public catalog
-- publication commands. Keep every previously supported resource type.
ALTER TABLE "catalog_command_receipts"
  ADD CONSTRAINT "catalog_command_receipts_resource_type_c7_check"
  CHECK ("resource_type" IN (
    'CommercialOffer',
    'ItemVariant',
    'CommercialPriceVersion',
    'PricingPolicyVersion',
    'TaxPolicyVersion',
    'PricingTaxContextVersion',
    'CommercialDiscountRuleVersion',
    'PricingQuoteRevocation',
    'PublicCatalogPublication'
  ));

ALTER TABLE "catalog_command_receipts"
  DROP CONSTRAINT "catalog_command_receipts_resource_type_check";

ALTER TABLE "catalog_command_receipts"
  RENAME CONSTRAINT "catalog_command_receipts_resource_type_c7_check"
  TO "catalog_command_receipts_resource_type_check";
