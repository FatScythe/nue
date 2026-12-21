import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import {
  DATABASE_CONNECTION,
  DrizzleProvider,
} from '@libs/database/drizzle/drizzle.provider';

import {
  AccountProductRepository,
  AccountRepository,
  CustomerRepository,
  GeneralLedgerRepository,
  JournalEntryLineRepository,
  JournalEntryRepository,
  KycTierRepository,
  LienRepository,
  OfficeRepository,
  RoleRepository,
  TransactionRepository,
  UserOfficeRepository,
  UserRepository,
} from './repository';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    DrizzleProvider,
    CustomerRepository,
    KycTierRepository,
    AccountProductRepository,
    AccountRepository,
    UserRepository,
    LienRepository,
    GeneralLedgerRepository,
    JournalEntryRepository,
    TransactionRepository,
    JournalEntryLineRepository,
    RoleRepository,
    OfficeRepository,
    UserOfficeRepository,
  ],
  exports: [
    DATABASE_CONNECTION,
    CustomerRepository,
    KycTierRepository,
    AccountProductRepository,
    AccountRepository,
    UserRepository,
    LienRepository,
    GeneralLedgerRepository,
    JournalEntryRepository,
    TransactionRepository,
    JournalEntryLineRepository,
    RoleRepository,
    OfficeRepository,
    UserOfficeRepository,
  ],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_CONNECTION) private readonly db: any) {}

  /**
   * safety: ensure the connection pool is closed
   * when the Core, Portal, or Worker service stops.
   */
  async onApplicationShutdown() {
    const pool = (this.db as any).$client;
    if (pool && typeof pool.end === 'function') {
      await pool.end();
      console.log('Database connection pool closed safely.');
    }
  }
}
