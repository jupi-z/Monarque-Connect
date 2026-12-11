import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EventModule } from '../events/event.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { CashModule } from '../cash/cash.module.js';
import { QuoteController } from './quote.controller.js';
import { QuoteService } from './quote.service.js';
import { OrderController } from './order.controller.js';
import { OrderService } from './order.service.js';
import { InvoiceController } from './invoice.controller.js';
import { InvoiceService } from './invoice.service.js';
import { PaymentController } from './payment.controller.js';
import { PaymentService } from './payment.service.js';
import { PosSalesTransactionPort } from './pos-sales-transaction.port.js';

@Module({
  imports: [AuthModule, EventModule, EntitlementsModule, TenancyModule, PricingModule, CashModule],
  controllers: [QuoteController, OrderController, InvoiceController, PaymentController],
  providers: [QuoteService, OrderService, InvoiceService, PaymentService, PosSalesTransactionPort],
  exports: [PosSalesTransactionPort],
})
export class SalesModule {}
