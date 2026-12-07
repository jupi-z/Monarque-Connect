import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { EventModule } from '../events/event.module.js';
import { EconomicCostRecordController } from './economic-cost-record.controller.js';
import { EconomicCostSummaryController } from './economic-cost-summary.controller.js';
import { EconomicCostAllocationController } from './economic-cost-allocation.controller.js';
import { EconomicUsageController } from './economic-usage.controller.js';
import { EconomicCostRecordService } from './economic-cost-record.service.js';
import { EconomicCostAllocationService } from './economic-cost-allocation.service.js';
import { EconomicUsageService } from './economic-usage.service.js';

@Module({
  imports: [AuthModule, EntitlementsModule, EventModule],
  controllers: [EconomicUsageController, EconomicCostRecordController, EconomicCostSummaryController, EconomicCostAllocationController],
  providers: [EconomicUsageService, EconomicCostRecordService, EconomicCostAllocationService],
})
export class EconomicsModule {}
