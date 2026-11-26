import {
  DEFAULT_ACC_PRODUCT_LOAN_ID,
  DEFAULT_ACC_PRODUCT_SAVINGS_ID,
  GL_UUID_LOAN_FEES,
  GL_UUID_LOAN_INTEREST,
  GL_UUID_LOAN_PORTFOLIO,
  GL_UUID_LOAN_PROVISION,
  GL_UUID_SAVINGS_CONTROL,
  GL_UUID_SAVINGS_FEES,
} from '../../database.constant';
import {
  AccountProductStatus,
  AccountProductType,
  ChargeCalculationType,
  ChargeTime,
  InterestRateType,
  LoanRepaymentFrequency,
  RepaymentProcessingStrategy,
} from '../../enums';
import { Currency } from '../../schemas';
import { AccountProducts } from '../../schemas/account_product';

export const ACCOUNT_PRODUCTS_FIXTURES: Array<
  Omit<typeof AccountProducts.$inferInsert, 'tenantId' | 'createdBy'>
> = [
  {
    id: DEFAULT_ACC_PRODUCT_SAVINGS_ID,
    name: 'Standard Savings Account',
    code: 'SAV-STD-001',
    description:
      'Standard individual savings account with baseline interest and monthly maintenance fees.',
    type: AccountProductType.Savings,
    status: AccountProductStatus.Active,
    isShariaCompliant: false,
    supportedCurrencies: [Currency.Ngn],
    minBalance: 0n,
    minInitialDeposit: 500n,
    defaultRate: '0.00',
    adminFee: 0n,
    controlGlAccountId: GL_UUID_SAVINGS_CONTROL,
    feeIncomeGlAccountId: GL_UUID_SAVINGS_FEES,
    metadata: { category: 'retail' },
  },
  {
    id: DEFAULT_ACC_PRODUCT_LOAN_ID,
    name: 'SME Working Capital Loan',
    code: 'LON-SME-001',
    description:
      'Short-term working capital facility designed for registered small businesses.',
    type: AccountProductType.Loan,
    status: AccountProductStatus.Active,
    isShariaCompliant: false,
    supportedCurrencies: [Currency.Ngn],
    minAmount: 50000n,
    maxAmount: 5000000n,
    defaultRate: '0.00',
    minTenor: 1,
    maxTenor: 12,
    lateFeeAmount: 1000n,
    earlyLiquidationPenaltyRate: '0.00',
    chargeCalculationType: ChargeCalculationType.Percentage,
    chargeTime: ChargeTime.Upfront,
    chargeValue: '1.5000',
    repaymentFrequency: LoanRepaymentFrequency.Monthly,
    repaymentProcessingStrategy: RepaymentProcessingStrategy.PCI,
    interestRateType: InterestRateType.DecliningBalance,
    controlGlAccountId: GL_UUID_LOAN_PORTFOLIO,
    incomeGlAccountId: GL_UUID_LOAN_INTEREST,
    expenseGlAccountId: GL_UUID_LOAN_PROVISION,
    feeIncomeGlAccountId: GL_UUID_LOAN_FEES,
    metadata: { category: 'commercial' },
  },
];
