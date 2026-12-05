import * as dotenv from 'dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { runSeedTask } from '../../seed.runner';
import { DEFAULT_GL_DEPOSIT_CODE } from '../database.constant';
import * as schema from '../schemas';
import { seedAccountProducts } from './handlers/account_product.seed';
import { seedAccounts } from './handlers/account.seed';
import { seedBusinessTenant } from './handlers/business.seed';
import { seedCustomers } from './handlers/customer.seed';
import { seedGeneralLedgers } from './handlers/general_ledger.seed';
import { seedKycTiers } from './handlers/kyc_tiers.seed';
import { seedOffices } from './handlers/office.seed';
import { seedCoreRoles } from './handlers/role.seed';
import { seedSystemAdmin } from './handlers/system_admin.seed';
import { seedBusinessUsers } from './handlers/user.seed';

dotenv.config({ path: '../../_env/api.env' });

const connectionString = process.env.DATABASE_URL!;
const dbName = process.env.DATABASE_NAME!;

const finalUrl = connectionString.endsWith('/')
  ? `${connectionString}${dbName}`
  : `${connectionString}/${dbName}`;

const pool = new Pool({ connectionString: finalUrl });
const db = drizzle(pool, { schema });

async function runSeeds() {
  console.log('🌱 Initializing Master Seed Execution...\n');

  try {
    await db.transaction(async (tx) => {
      // System Admin
      const sysAdmin = await runSeedTask('System Admin', () =>
        seedSystemAdmin(tx),
      );

      // Business Tenant
      const business = await runSeedTask('Business Tenant', () =>
        seedBusinessTenant(tx),
      );

      // Core Roles (Requires sysAdmin.id)
      const coreRole = await runSeedTask('Core Admin Role', () =>
        seedCoreRoles(tx, { sysAdminId: sysAdmin.id }),
      );

      // Business Users (Requires business.id, sysAdmin.id, coreRole.id)
      const { humanUser } = await runSeedTask(
        'Business Users (Human & API)',
        () =>
          seedBusinessUsers(tx, {
            businessId: business.id,
            sysAdminId: sysAdmin.id,
            roleId: coreRole.id,
          }),
      );

      // General Ledgers (Requires business.id, sysAdmin.id)
      const genLedger = await runSeedTask('General Ledgers', () =>
        seedGeneralLedgers(tx, {
          businessId: business.id,
          sysAdminId: sysAdmin.id,
        }),
      );

      // Offices (Requires business.id)
      const office = await runSeedTask('Head Office', () =>
        seedOffices(tx, {
          businessId: business.id,
          userId: humanUser.id,
        }),
      );

      // Customers
      const customers = await runSeedTask('Customers', () =>
        seedCustomers(tx, {
          tenantId: business.id,
          officeId: office.id,
          userId: humanUser.id,
        }),
      );

      // Account-Product
      const accountProducts = await runSeedTask('Account Products', () =>
        seedAccountProducts(tx, {
          tenantId: business.id,
          genLedger,
          userId: humanUser.id,
        }),
      );

      // Accounts
      const accounts = await runSeedTask('Accounts', () =>
        seedAccounts(tx, {
          tenantId: business.id,
          officeId: office.id,
          controlGlAccountId: genLedger.find(
            (i) => i.code === DEFAULT_GL_DEPOSIT_CODE,
          )?.id,
          userId: humanUser.id,
        }),
      );

      // KYC Tier
      const kycTiers = await runSeedTask('KYC Tiers', () =>
        seedKycTiers(tx, {
          tenantId: business.id,
          userId: humanUser.id,
        }),
      );
    });

    console.log('🚀 All seeds completed successfully!');
  } catch (error) {
    console.error('❌ Database seeding failed:', error);
    process.exit(1);
  } finally {
    await pool.end();
    console.log('✓ Database connection closed');
  }
}

runSeeds();
