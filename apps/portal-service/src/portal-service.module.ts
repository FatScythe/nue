import { Module } from '@nestjs/common';

import { AuthModule } from './auth/auth.module';
import { PConfigModule } from './config/config.module';
import { PortalServiceController } from './portal-service.controller';
import { PortalService } from './portal-service.service';
import { UserModule } from './user/user.module';
import { RoleModule } from './role/role.module';
import { CustomerModule } from './customer/customer.module';
import { AccountProductModule } from './account-product/account-product.module';
import { KycModule } from './kyc/kyc.module';
import { TransactionModule } from './transaction/transaction.module';
import { OfficeModule } from './office/office.module';
import { AccountModule } from './account/account.module';
import { AccountingModule } from './accounting/accounting.module';
import { LienModule } from './lien/lien.module';
import { LoanModule } from './loan/loan.module';

@Module({
  imports: [PConfigModule, AuthModule, UserModule, RoleModule, CustomerModule, AccountProductModule, KycModule, TransactionModule, OfficeModule, AccountModule, AccountingModule, LienModule, LoanModule],
  controllers: [PortalServiceController],
  providers: [PortalService],
})
export class PortalServiceModule {}
