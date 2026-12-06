import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { EconomicUsageController } from './economic-usage.controller.js';
import { EconomicUsageService } from './economic-usage.service.js';

@Module({
  imports: [AuthModule, EntitlementsModule],
  controllers: [EconomicUsageController],
  providers: [EconomicUsageService],
})
export class EconomicsModule {}
