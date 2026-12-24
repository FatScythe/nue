import { Module } from '@nestjs/common';

import { DatabaseModule } from '@libs/database';

import { AccountProductModule } from './account-product/account-product.module';
import { AccountModule } from './account/account.module';
import { AccountingModule } from './accounting/accounting.module';
import { AuthModule } from './auth/auth.module';
import { PConfigModule } from './config/config.module';
import { CustomerModule } from './customer/customer.module';
import { KycModule } from './kyc/kyc.module';
import { LienModule } from './lien/lien.module';
import { LoanModule } from './loan/loan.module';
import { OfficeModule } from './office/office.module';
import { PortalServiceController } from './portal-service.controller';
import { PortalService } from './portal-service.service';
import { RoleModule } from './role/role.module';
import { TransactionModule } from './transaction/transaction.module';
import { UserModule } from './user/user.module';

@Module({
  imports: [
    PConfigModule,
    DatabaseModule,
    AuthModule,
    UserModule,
    RoleModule,
    CustomerModule,
    AccountProductModule,
    KycModule,
    TransactionModule,
    OfficeModule,
    AccountModule,
    AccountingModule,
    LienModule,
    LoanModule,
  ],
  controllers: [PortalServiceController],
  providers: [PortalService],
})
export class PortalServiceModule {}
