import { Customers } from '@libs/database/drizzle/schemas';

import { CUSTOMERS_FIXTURE } from '../fixtures/customers.fixture';

export async function seedCustomers(
  tx: any,
  payload: { tenantId: number; officeId: number; userId: string },
) {
  const records = CUSTOMERS_FIXTURE.map((customer) => ({
    ...customer,
    tenantId: payload.tenantId,
    officeId: payload.officeId,
    createdBy: payload.userId,
  }));

  const insertedCustomers = await tx
    .insert(Customers)
    .values(records)
    .onConflictDoUpdate({
      target: Customers.id,
      set: {
        updatedAt: new Date(),
      },
    })
    .returning();

  return insertedCustomers;
}
