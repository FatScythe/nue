import { CustomerTier, CustomerType } from '../../enums';
import { KycStepConfig, KycTiers } from '../../schemas';

const TIER_ZERO_STEPS: KycStepConfig[] = [];

const TIER_ONE_STEPS: KycStepConfig[] = [
  {
    code: 'phone_otp',
    label: 'Phone Number Verification',
    required: true,
    order: 1,
    inputType: 'string',
  },
  {
    code: 'email_otp',
    label: 'Email Verification',
    required: true,
    order: 2,
    inputType: 'string',
  },
];

const TIER_TWO_STEPS: KycStepConfig[] = [
  ...TIER_ONE_STEPS,
  {
    code: 'bvn',
    label: 'Bank Verification Number',
    required: true,
    order: 3,
    inputType: 'string',
  },
  {
    code: 'nin',
    label: 'National Identification Number',
    required: true,
    order: 4,
    inputType: 'string',
  },
  {
    code: 'date_of_birth',
    label: 'Date of Birth',
    required: true,
    order: 5,
    inputType: 'date',
  },
];

const TIER_THREE_STEPS: KycStepConfig[] = [
  ...TIER_TWO_STEPS,
  {
    code: 'utility_bill',
    label: 'Utility Bill Address Verification',
    required: true,
    order: 6,
    inputType: 'url',
  },
];

const BUSINESS_TIER_ONE_STEPS: KycStepConfig[] = [
  {
    code: 'cac_registration',
    label: 'CAC Registration Details',
    required: true,
    order: 1,
    inputType: 'object',
  },
  {
    code: 'business_email',
    label: 'Official Business Email',
    required: true,
    order: 2,
    inputType: 'string',
  },
];

export const KYC_TIERS_FIXTURE: Omit<
  typeof KycTiers.$inferInsert,
  'tenantId' | 'createdBy' | 'approvedBy'
>[] = [
  {
    id: '01950000-0000-7000-8000-000000000010',
    tier: CustomerTier.TierZero,
    name: 'Tier 0 - Unverified',
    description: 'Default tier on signup with restricted limits',
    customerType: CustomerType.Individual,
    steps: TIER_ZERO_STEPS,
    requiredDocuments: [],
    singleTransactionLimit: BigInt(0),
    dailyTransactionLimit: BigInt(0),
    monthlyTransactionLimit: BigInt(0),
    maxBalanceLimit: BigInt(0),
    isActive: true,
  },
  {
    id: '01950000-0000-7000-8000-000000000011',
    tier: CustomerTier.TierOne,
    name: 'Tier 1 - Basic',
    description: 'Phone and email verified individual tier',
    customerType: CustomerType.Individual,
    steps: TIER_ONE_STEPS,
    requiredDocuments: [],
    singleTransactionLimit: BigInt(500_000), // minor units
    dailyTransactionLimit: BigInt(3_000_000),
    monthlyTransactionLimit: BigInt(10_000_000),
    maxBalanceLimit: BigInt(30_000_000),
    isActive: true,
  },
  {
    id: '01950000-0000-7000-8000-000000000012',
    tier: CustomerTier.TierTwo,
    name: 'Tier 2 - Verified ID',
    description: 'BVN/NIN verified individual tier',
    customerType: CustomerType.Individual,
    steps: TIER_TWO_STEPS,
    requiredDocuments: ['NIN'],
    singleTransactionLimit: BigInt(5_000_000),
    dailyTransactionLimit: BigInt(20_000_000),
    monthlyTransactionLimit: BigInt(100_000_000),
    maxBalanceLimit: BigInt(500_000_000),
    isActive: true,
  },
  {
    id: '01950000-0000-7000-8000-000000000013',
    tier: CustomerTier.TierThree,
    name: 'Tier 3 - Full KYC',
    description: 'Full identity and address verified individual tier',
    customerType: CustomerType.Individual,
    steps: TIER_THREE_STEPS,
    requiredDocuments: ['NIN', 'UTILITY_BILL'],
    singleTransactionLimit: null,
    dailyTransactionLimit: null,
    monthlyTransactionLimit: null,
    maxBalanceLimit: null,
    isActive: true,
  },
  {
    id: '01950000-0000-7000-8000-000000000014',
    tier: CustomerTier.TierOne,
    name: 'Business Tier 1',
    description: 'Initial verified corporate business tier',
    customerType: CustomerType.Corporate,
    steps: BUSINESS_TIER_ONE_STEPS,
    requiredDocuments: ['CAC'],
    singleTransactionLimit: BigInt(10_000_000),
    dailyTransactionLimit: BigInt(50_000_000),
    monthlyTransactionLimit: BigInt(250_000_000),
    maxBalanceLimit: null,
    isActive: true,
  },
];
