import { and, eq, isNull } from 'drizzle-orm';

import { KycTiers } from '@libs/database/drizzle/schemas';

import { KYC_TIERS_FIXTURE } from '../fixtures/kyc_tiers.fixture';

export async function seedKycTiers(
  tx: any,
  payload: {
    tenantId: number;
    userId: string;
  },
) {
  const results: (typeof KycTiers.$inferInsert)[] = [];

  for (const item of KYC_TIERS_FIXTURE) {
    const [existing] = await tx
      .select()
      .from(KycTiers)
      .where(
        and(
          eq(KycTiers.tenantId, payload.tenantId),
          eq(KycTiers.tier, item.tier),
          eq(KycTiers.customerType, item.customerType!),
          isNull(KycTiers.deletedAt),
        ),
      )
      .limit(1);

    if (existing) {
      const [updated] = await tx
        .update(KycTiers)
        .set({
          name: item.name,
          description: item.description,
          steps: item.steps,
          requiredDocuments: item.requiredDocuments,
          singleTransactionLimit: item.singleTransactionLimit,
          dailyTransactionLimit: item.dailyTransactionLimit,
          monthlyTransactionLimit: item.monthlyTransactionLimit,
          maxBalanceLimit: item.maxBalanceLimit,
          isActive: item.isActive,
          updatedAt: new Date(),
        })
        .where(eq(KycTiers.id, existing.id))
        .returning();

      results.push(updated);
    } else {
      const [inserted] = await tx
        .insert(KycTiers)
        .values({
          ...item,
          tenantId: payload.tenantId,
          createdBy: payload.userId,
          approvedBy: payload.userId,
        })
        .returning();

      results.push(inserted);
    }
  }

  return results;
}
