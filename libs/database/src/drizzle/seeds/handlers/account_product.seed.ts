import {
  DEFAULT_ACC_PRODUCT_LOAN_ID,
  DEFAULT_ACC_PRODUCT_SAVINGS_ID,
  DEFAULT_GL_DEPOSIT_CODE,
  DEFAULT_GL_DEPOSIT_FEE_CODE,
  DEFAULT_GL_LOAN_DEPOSIT_CODE,
  DEFAULT_GL_LOAN_FEE_CODE,
} from '../../database.constant';
import { AccountProducts } from '../../schemas/account_product';
import { ACCOUNT_PRODUCTS_FIXTURES } from '../fixtures/account_product.fixture';

export async function seedAccountProducts(
  tx: any,
  payload: {
    tenantId: number;
    genLedger: Array<{ id: string; code: string }>;
    userId: string;
  },
) {
  const { tenantId, genLedger } = payload;

  const findGlId = (code: string) => genLedger.find((i) => i.code === code)?.id;

  const records = ACCOUNT_PRODUCTS_FIXTURES.map((product) => {
    let controlGlAccountId = product.controlGlAccountId;
    let incomeGlAccountId = product.incomeGlAccountId;
    let expenseGlAccountId = product.expenseGlAccountId;
    let feeIncomeGlAccountId = product.feeIncomeGlAccountId;
    let charityGlAccountId = product.charityGlAccountId;

    if (product.id === DEFAULT_ACC_PRODUCT_SAVINGS_ID) {
      controlGlAccountId =
        findGlId(DEFAULT_GL_DEPOSIT_CODE) || controlGlAccountId;
      feeIncomeGlAccountId =
        findGlId(DEFAULT_GL_DEPOSIT_FEE_CODE) || feeIncomeGlAccountId;
    } else if (product.id === DEFAULT_ACC_PRODUCT_LOAN_ID) {
      controlGlAccountId =
        findGlId(DEFAULT_GL_LOAN_DEPOSIT_CODE) || controlGlAccountId;
      feeIncomeGlAccountId =
        findGlId(DEFAULT_GL_LOAN_FEE_CODE) || feeIncomeGlAccountId;
    }

    return {
      ...product,
      tenantId,
      ...(controlGlAccountId && { controlGlAccountId }),
      ...(incomeGlAccountId && { incomeGlAccountId }),
      ...(expenseGlAccountId && { expenseGlAccountId }),
      ...(feeIncomeGlAccountId && { feeIncomeGlAccountId }),
      ...(charityGlAccountId && { charityGlAccountId }),
      createdBy: payload.userId,
      approvedBy: payload.userId,
    };
  });

  const insertedAccountProds = await tx
    .insert(AccountProducts)
    .values(records)
    .onConflictDoUpdate({
      target: [AccountProducts.code, AccountProducts.tenantId],
      set: {
        updatedAt: new Date(),
      },
    })
    .returning();

  return insertedAccountProds;
}
