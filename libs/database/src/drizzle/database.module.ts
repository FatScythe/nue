import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import {
  DATABASE_CONNECTION,
  DrizzleProvider,
} from '@libs/database/drizzle/drizzle.provider';
import {
  AccountProductRepository,
  AccountRepository,
  GeneralLedgerRepository,
} from '@libs/database/drizzle/repository/account';
import {
  CustomerRepository,
  KycTierRepository,
} from '@libs/database/drizzle/repository/customer';
import { UserRepository } from '@libs/database/drizzle/repository/user';

import {
  JournalEntryLineRepository,
  JournalEntryRepository,
  LienRepository,
  OfficeRepository,
  RoleRepository,
  TransactionRepository,
  UserOfficeRepository,
} from './repository';

// import { REDIS_CLIENT, RedisProvider } from '@libs/database/drizzle/redis.provider';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    DrizzleProvider,
    // RedisProvider,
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
    // REDIS_CLIENT,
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
