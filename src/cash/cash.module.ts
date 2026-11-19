import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EventModule } from '../events/event.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { CashAccountService } from './cash-account.service.js';
import { CashMovementService } from './cash-movement.service.js';
import { CashAccountController, CashMovementController, CashTransferController } from './cash.controller.js';
import { PosCashAccountController, PosCashSessionController, PosTerminalController } from './pos.controller.js';
import { PosService } from './pos.service.js';

@Module({
  imports: [AuthModule, EventModule, TenancyModule],
  controllers: [CashAccountController, CashMovementController, CashTransferController, PosCashAccountController, PosTerminalController, PosCashSessionController],
  providers: [CashAccountService, CashMovementService, PosService],
  exports: [CashAccountService, CashMovementService, PosService],
})
export class CashModule {}
