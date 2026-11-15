import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CashModule } from '../cash/cash.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { EventModule } from '../events/event.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PosSaleController } from './pos-sale.controller.js';
import { PosSaleService } from './pos-sale.service.js';

@Module({
  imports: [AuthModule, CashModule, EntitlementsModule, EventModule, InventoryModule, PricingModule, SalesModule, TenancyModule],
  controllers: [PosSaleController],
  providers: [PosSaleService],
})
export class PosSalesModule {}
