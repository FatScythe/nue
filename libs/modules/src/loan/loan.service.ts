import { HttpStatus, Injectable } from '@nestjs/common';

import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import moment from 'moment';
import { uuidv7 } from 'uuidv7';

import {
  AccountProductType,
  AccountRepository,
  Accounts,
  AccountStatus,
  ChargeCalculationType,
  ChargeTime,
  DBTransaction,
  GeneralLedgerRepository,
  GeneralLedgers,
  GlStatus,
  InterestRateType,
  LoanDetails,
  LoanRepaymentFrequency,
  LoanSchedules,
  LoanScheduleStatus,
  LoanStatus,
  MoratoriumType,
  RepaymentProcessingStrategy,
  throwLoanSchedulePgError,
  TransactionCategory,
  TransactionRepository,
  TransactionStatus,
} from '@libs/database';
import {
  Calculator,
  DATE_FORMAT,
  executeTransaction,
  isDefined,
} from '@libs/common';
import {
  ApproveLoanDto,
  CalculateLoanRepaymentDto,
  DeclineLoanDto,
  DisburseLoanDto,
  RepaymentScheduleItemDto,
  UpdateLoanDetailsDto,
} from '@libs/common/dto';
import { GAccountService } from '@libs/modules';

import { throwLibModuleError } from '../utils';

export interface LoanActorContext {
  tenantId: number;
  officeId: number | null;
  userId: string;
}

@Injectable()
export class GLoanService {
  private readonly DP = 2;

  constructor(
    private readonly accountRepo: AccountRepository,
    private readonly generalLedgerRepo: GeneralLedgerRepository,
    private readonly transactionRepo: TransactionRepository,
    private readonly calc: Calculator,
    private readonly gAccountService: GAccountService,
  ) {}

  // centralize CoreException construction with fixed layer/module metadata...
  private throwError(data: {
    message: string;
    code?: string;
    httpStatus?: HttpStatus;
    details?: Record<string, unknown>;
  }): never {
    const {
      message,
      code = 'GLNS',
      httpStatus = HttpStatus.BAD_REQUEST,
      details,
    } = data;
    return throwLibModuleError({
      code,
      message,
      module: 'LOAN',
      httpStatus,
      details,
    });
  }

  async getLoanAccountDetails(
    {
      accountId,
      tenantId,
      officeId,
    }: { accountId: string; tenantId: number; officeId: number | null },
    tx?: DBTransaction,
  ) {
    const data = await this.accountRepo.findOne(
      {
        selectFn: (table) => ({
          account: table,
          loanDetails: LoanDetails,
        }),
        where: and(eq(Accounts.id, accountId), eq(Accounts.tenantId, tenantId)),
        joinFn: (query) =>
          query.leftJoin(LoanDetails, eq(LoanDetails.accountId, Accounts.id)),
      },
      tx,
    );

    if (
      data?.account &&
      isDefined<number>(officeId) &&
      data.account.officeId !== officeId
    ) {
      this.throwError({
        message: 'loan account does not belong to the specified office',
        code: 'OFFICE_ACCESS_DENIED',
        httpStatus: HttpStatus.FORBIDDEN,
        details: {
          accountId,
          officeId,
          accountOfficeId: data.account.officeId,
        },
      });
    }

    return data;
  }

  async getSingleLoanData(
    params: {
      accountId: string;
      actor: LoanActorContext;
    },
    tx?: DBTransaction,
  ) {
    const { accountId, actor } = params;
    const { tenantId, officeId } = actor;

    const {
      account: accountData,
      product,
      loanDetails,
    } = await this.gAccountService.resolveAccountDetailsWithConfig(
      {
        accountId,
        tenantId,
        officeId,
      },
      tx,
    );

    if (
      !accountData ||
      accountData.type !== AccountProductType.Loan ||
      !loanDetails
    ) {
      this.throwError({
        message: 'Invalid loan account',
        code: 'INVALID_ACCOUNT',
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    const { principalAmount, outstandingBalance, chargeValue, interestRate } =
      loanDetails;

    const principalMajor = this.calc.toMajorStr(principalAmount, this.DP);
    const chargeValueMajor = this.calc.toMajorStr(chargeValue, this.DP);

    this.gAccountService.validateLoanAccountParameters({
      principalAmountMajor: principalMajor,
      tenor: loanDetails.tenor ?? 0,
      chargeValue: chargeValueMajor,
      chargeCalculationType: loanDetails.chargeCalculationType ?? undefined,
      chargeTime: loanDetails.chargeTime ?? undefined,
      feeGlCodeOrId:
        loanDetails.feeIncomeGlAccountId ?? product?.feeIncomeGlAccountId,
      productMinAmount: product?.minAmount,
      productMaxAmount: product?.maxAmount,
      productMinTenor: product?.minTenor,
      productMaxTenor: product?.maxTenor,
    });

    const formattedLoanDetails = {
      ...loanDetails,
      interestRate: +this.calc.toMajorStr(interestRate, this.DP),
      principalAmount: principalMajor,
      outstandingBalance: this.calc.toMajorStr(outstandingBalance, this.DP),
      chargeValue: chargeValueMajor,
    };

    const availableBalance = await this.gAccountService.resolveAvailableBalance(
      {
        account: {
          ...accountData,
          bookBalance: accountData.bookBalance!,
          lienAmount: accountData.lienAmount!,
          tenantId: accountData.tenantId ?? tenantId,
        },
        product,
        accountDetails: loanDetails,
      },
      tx,
    );

    if (
      [LoanStatus.Active, LoanStatus.Disbursed].includes(loanDetails.status)
    ) {
      let schedules: Array<typeof LoanSchedules.$inferSelect>;

      try {
        schedules = await (tx ?? this.accountRepo.dbClient)
          .select()
          .from(LoanSchedules)
          .where(
            and(
              eq(LoanSchedules.accountId, accountId),
              eq(LoanSchedules.tenantId, tenantId),
              isNull(LoanSchedules.deletedAt),
            ),
          )
          .orderBy(asc(LoanSchedules.installmentNumber));
      } catch (error) {
        return throwLoanSchedulePgError(error, undefined, { layer: 'LIB' });
      }

      let runningBalance = this.calc.round(principalAmount);
      let totalInterest = '0';

      const formattedSchedules: RepaymentScheduleItemDto[] = schedules.map(
        (scheduleItem) => {
          const principalVal = this.calc.toMajor(scheduleItem.principalAmount);
          const updatedBalance = this.calc.subtract(
            runningBalance,
            principalVal,
          );
          runningBalance = this.calc.isLessThan(updatedBalance, '0')
            ? '0'
            : updatedBalance;

          totalInterest = this.calc.add(
            totalInterest,
            this.calc.toMajor(scheduleItem.interestAmount),
          );

          return {
            id: scheduleItem.id,
            installmentNumber: scheduleItem.installmentNumber,
            dueDate: scheduleItem.dueDate,
            principalAmount: this.calc.toMajorStr(
              scheduleItem.principalAmount,
              2,
            ),
            interestAmount: this.calc.toMajorStr(
              scheduleItem.interestAmount,
              2,
            ),
            totalInstallment: this.calc.toMajorStr(
              scheduleItem.totalInstallment,
              2,
            ),
            remainingBalance: this.calc.toMajorStr(runningBalance, this.DP),
            chargeAmount: this.calc.toMajorStr(
              scheduleItem.chargeAmount,
              this.DP,
            ),
            chargePaid: this.calc.toMajorStr(scheduleItem.chargePaid, this.DP),
          };
        },
      );

      const totalRepayment = this.calc.toMajorStr(
        this.calc.add(this.calc.toMajor(principalAmount), totalInterest),
        2,
      );
      const totalPrincipal = this.calc.toMajorStr(
        this.calc.toMajor(principalAmount),
        2,
      );

      return {
        accountId: accountData.id,
        accountNumber: accountData.accountNumber,
        accountName: accountData.accountName,
        customerId: accountData.customerId,
        status: accountData.status,
        availableBalance: this.calc.toMajorStr(availableBalance, this.DP),
        bookBalance: this.calc.toMajorStr(accountData.bookBalance, this.DP),
        loanDetails: formattedLoanDetails,
        totalPrincipal,
        totalInterest: this.calc.toMajorStr(totalInterest, this.DP),
        totalRepayment,
        repaymentSchedule: formattedSchedules,
      };
    }

    const {
      schedules,
      totalInterest,
      totalPrincipal,
      totalRepayment,
      totalChargeAmount,
    } = this.calculateLoanRepayment({
      principalAmount: this.calc.round(principalAmount),
      interestRate: Number(loanDetails.interestRate),
      tenor: loanDetails.tenor!,
      repaymentFrequency: loanDetails.repaymentFrequency!,
      repaymentStartDate: loanDetails.repaymentStartDate
        ? moment(loanDetails.repaymentStartDate).format(DATE_FORMAT)
        : undefined,
      moratoriumType: loanDetails.moratoriumType!,
      moratoriumPeriod: loanDetails.moratoriumPeriod!,
    });

    const formattedSchedule = schedules.map((schedule) => {
      const {
        chargeAmount,
        chargePaid,
        dueDate,
        installmentNumber,
        interestAmount,
        principalAmount,
        remainingBalance,
        totalInstallment,
      } = schedule;

      return {
        installmentNumber,
        dueDate,
        principalAmount: this.calc.toMajorStr(principalAmount, this.DP),
        interestAmount: this.calc.toMajorStr(interestAmount, this.DP),
        totalInstallment: this.calc.toMajorStr(totalInstallment, this.DP),
        remainingBalance: this.calc.toMajorStr(remainingBalance, this.DP),
        chargeAmount: this.calc.toMajorStr(chargeAmount, this.DP),
        chargePaid: this.calc.toMajorStr(chargePaid, this.DP),
      };
    });

    return {
      accountId: accountData.id,
      accountNumber: accountData.accountNumber,
      accountName: accountData.accountName,
      customerId: accountData.customerId,
      status: accountData.status,
      availableBalance: this.calc.toMajorStr(availableBalance, this.DP),
      bookBalance: this.calc.toMajorStr(accountData.bookBalance, this.DP),
      loanDetails: formattedLoanDetails,
      totalPrincipal: this.calc.toMajorStr(totalPrincipal, this.DP),
      totalInterest: this.calc.toMajorStr(totalInterest, this.DP),
      totalRepayment: this.calc.toMajorStr(totalRepayment, this.DP),
      totalCharge: this.calc.toMajorStr(totalChargeAmount, this.DP),
      repaymentSchedule: formattedSchedule,
    };
  }

  getPeriodsPerYear(frequency: LoanRepaymentFrequency): number {
    switch (frequency) {
      case LoanRepaymentFrequency.Weekly:
        return 52;
      case LoanRepaymentFrequency.BiWeekly:
        return 26;
      case LoanRepaymentFrequency.Monthly:
        return 12;
      case LoanRepaymentFrequency.Quarterly:
        return 4;
      case LoanRepaymentFrequency.Yearly:
        return 1;
      default:
        return 12;
    }
  }

  calculateLoanRepayment(dto: {
    principalAmount: string;
    tenor: number;
    repaymentFrequency: LoanRepaymentFrequency;
    repaymentStartDate?: string;
    interestRate: number | string;
    interestRateType?: InterestRateType | null;
    moratoriumType?: MoratoriumType | null;
    moratoriumPeriod?: number | null;
    chargeCalculationType?: ChargeCalculationType | null;
    chargeTime?: ChargeTime | null;
    chargeValue?: string | null;
  }) {
    const {
      tenor,
      repaymentFrequency,
      repaymentStartDate,
      interestRate,
      interestRateType = InterestRateType.DecliningBalance,
      moratoriumType = MoratoriumType.None,
      moratoriumPeriod = 0,
      chargeCalculationType = ChargeCalculationType.Fixed,
      chargeTime = ChargeTime.Upfront,
    } = dto;

    const effectiveMoratoriumPeriod = moratoriumPeriod ?? 0;
    const effectiveInterestRateType =
      interestRateType ?? InterestRateType.DecliningBalance;
    const effectiveMoratoriumType = moratoriumType ?? MoratoriumType.None;
    const effectiveChargeCalcType =
      chargeCalculationType ?? ChargeCalculationType.Fixed;
    const effectiveChargeTime = chargeTime ?? ChargeTime.Upfront;

    const principalMajor = dto.principalAmount;
    const chargeValue = dto?.chargeValue || '0';

    const periodsPerYear = this.getPeriodsPerYear(repaymentFrequency);
    const periodicRateMajor = this.calc.divideMany(
      interestRate,
      100,
      periodsPerYear,
    );

    const activeTenor = this.calc.subtract(tenor, effectiveMoratoriumPeriod);

    if (this.calc.isLessThanOrEqual(activeTenor, '0')) {
      this.throwError({
        message: 'tenor must be greater than moratorium period',
        code: 'INVALID_TENOR',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    let totalChargeAmount = '0';
    let chargeAmount = '0';
    let emiCharge = '0';

    if (this.calc.isGreaterThan(chargeValue, '0')) {
      if (
        effectiveChargeCalcType === ChargeCalculationType.Percentage &&
        !this.calc.isWithinRange(chargeValue, '0', '100')
      ) {
        this.throwError({
          message:
            'charge value for percentage calculation type must be between 0 and 100',
          code: 'INVALID_CHARGE_VALUE',
          httpStatus: HttpStatus.BAD_REQUEST,
        });
      }

      if (effectiveChargeCalcType === ChargeCalculationType.Percentage) {
        chargeAmount = this.calc.multiply(
          principalMajor,
          this.calc.divide(chargeValue, '100'),
        );
      } else {
        chargeAmount = chargeValue;
      }

      if (effectiveChargeTime === ChargeTime.Installment) {
        emiCharge = this.calc.divide(chargeAmount, activeTenor);
        totalChargeAmount = chargeAmount;
      } else if (effectiveChargeTime === ChargeTime.Upfront) {
        totalChargeAmount = chargeAmount;
      } else {
        this.throwError({
          message: 'Invalid charge time',
          code: 'INVALID_CHARGE_TIME',
          httpStatus: HttpStatus.BAD_REQUEST,
        });
      }
    }

    let emi = '0';

    if (this.calc.isEqual(periodicRateMajor, '0')) {
      emi = this.calc.divide(principalMajor, activeTenor);
    } else if (effectiveInterestRateType === InterestRateType.Flat) {
      const principalPerPeriod = this.calc.divide(principalMajor, activeTenor);
      const flatInterestPerPeriod = this.calc.multiply(
        principalMajor,
        periodicRateMajor,
      );
      emi = this.calc.add(principalPerPeriod, flatInterestPerPeriod);
    } else if (
      effectiveInterestRateType === InterestRateType.DecliningBalance
    ) {
      const onePlusR = this.calc.add(1, periodicRateMajor);
      const ratePow = this.calc.pow(onePlusR, activeTenor);

      const numerator = this.calc.multiplyMany(
        principalMajor,
        periodicRateMajor,
        ratePow,
      );
      const denominator = this.calc.subtract(ratePow, 1);

      emi = this.calc.divide(numerator, denominator);
    } else {
      this.throwError({
        message: 'invalid interest rate type',
        code: 'INVALID_INTEREST_RATE_TYPE',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    let balance = principalMajor;
    let totalInterest = '0';
    const schedules: RepaymentScheduleItemDto[] = [];
    let currentDate = repaymentStartDate
      ? moment(repaymentStartDate, DATE_FORMAT)
      : moment();

    for (let i = 1; i <= tenor; i++) {
      const isMoratorium =
        i <= effectiveMoratoriumPeriod &&
        effectiveMoratoriumType !== MoratoriumType.None;

      let interestComponent =
        effectiveInterestRateType === InterestRateType.Flat
          ? this.calc.multiply(principalMajor, periodicRateMajor)
          : this.calc.multiply(balance, periodicRateMajor);

      let principalComponent = '0';
      let installmentAmount = '0';
      let currentCharge = '0';

      if (isMoratorium) {
        if (effectiveMoratoriumType === MoratoriumType.PrincipalAndInterest) {
          installmentAmount = '0';
          principalComponent = '0';
          interestComponent = '0';
        } else {
          installmentAmount = interestComponent;
          principalComponent = '0';
        }
      } else {
        currentCharge = emiCharge;

        if (effectiveInterestRateType === InterestRateType.Flat) {
          principalComponent = this.calc.divide(principalMajor, activeTenor);
          installmentAmount = emi;
        } else {
          installmentAmount = emi;
          principalComponent = this.calc.subtract(
            installmentAmount,
            interestComponent,
          );
        }

        if (i === tenor) {
          principalComponent = balance;
          installmentAmount = this.calc.add(
            principalComponent,
            interestComponent,
          );
          balance = '0';
        } else {
          const newBalance = this.calc.subtract(balance, principalComponent);
          balance = this.calc.isLessThan(newBalance, 0) ? '0' : newBalance;
        }
      }

      totalInterest = this.calc.add(totalInterest, interestComponent);

      schedules.push({
        installmentNumber: i,
        dueDate: currentDate.toDate(),
        principalAmount: principalComponent,
        interestAmount: interestComponent,
        totalInstallment: this.calc.add(installmentAmount, currentCharge),
        remainingBalance: balance,
        chargeAmount: currentCharge,
        chargePaid: '0',
      });

      currentDate = this.gAccountService.calculateRepaymentNextDate(
        currentDate,
        repaymentFrequency,
      );
    }

    const totalRepayment = this.calc.add(
      principalMajor,
      this.calc.add(totalInterest, totalChargeAmount),
    );

    return {
      totalPrincipal: principalMajor,
      totalInterest,
      totalChargeAmount,
      totalRepayment,
      schedules,
    };
  }

  getLoanSchedule(dto: CalculateLoanRepaymentDto) {
    const {
      totalPrincipal,
      totalInterest,
      totalRepayment,
      totalChargeAmount,
      schedules,
    } = this.calculateLoanRepayment(dto);

    const formattedSchedules = schedules.map((schedule) => ({
      installmentNumber: schedule.installmentNumber,
      dueDate: schedule.dueDate,
      principalAmount: this.calc.toMajorStr(schedule.principalAmount, this.DP),
      interestAmount: this.calc.toMajorStr(schedule.interestAmount, this.DP),
      totalInstallment: this.calc.toMajorStr(
        schedule.totalInstallment,
        this.DP,
      ),
      remainingBalance: this.calc.toMajorStr(
        schedule.remainingBalance,
        this.DP,
      ),
      chargeAmount: this.calc.toMajorStr(schedule.chargeAmount, this.DP),
      chargePaid: this.calc.toMajorStr(schedule.chargePaid, this.DP),
    }));

    return {
      totalPrincipal: this.calc.toMajorStr(totalPrincipal, this.DP),
      totalInterest: this.calc.toMajorStr(totalInterest, this.DP),
      totalRepayment: this.calc.toMajorStr(totalRepayment, this.DP),
      totalCharge: this.calc.toMajorStr(totalChargeAmount, this.DP),
      schedules: formattedSchedules,
    };
  }

  async approveLoan(
    params: {
      accountId: string;
      dto: ApproveLoanDto;
      actor: LoanActorContext;
    },
    tx?: DBTransaction,
  ) {
    const { accountId, dto, actor } = params;
    const { tenantId, officeId } = actor;

    const result = await this.getLoanAccountDetails(
      { accountId, tenantId, officeId },
      tx,
    );

    const accountData = result?.account;
    const loanDetails = result?.loanDetails;

    if (!accountData || !loanDetails) {
      this.throwError({
        message: 'invalid loan account',
        code: 'INVALID_ACCOUNT',
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    if (
      ![AccountStatus.Active, AccountStatus.Pending].includes(
        accountData.status,
      )
    ) {
      this.throwError({
        message: `invalid loan account status ${accountData.status}`,
        code: 'INVALID_ACCOUNT_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { status: accountData.status },
      });
    }

    if (loanDetails.status !== LoanStatus.Pending) {
      this.throwError({
        message: `invalid status, cannot approve loan in status: ${loanDetails.status}`,
        code: 'INVALID_LOAN_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { status: loanDetails.status },
      });
    }

    if (
      this.calc.isGreaterThan(loanDetails.chargeValue, '0') &&
      !loanDetails.feeIncomeGlAccountId
    ) {
      this.throwError({
        message: 'please provide fee income GL account',
        code: 'MISSING_FEE_GL_ACCOUNT',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    await executeTransaction(
      this.accountRepo.dbClient,
      async (tx) => {
        if (accountData.status === AccountStatus.Pending) {
          await this.accountRepo.update(
            and(eq(Accounts.id, accountId), eq(Accounts.tenantId, tenantId))!,
            {
              status: AccountStatus.Active,
            },
            tx,
          );
        }

        await this.accountRepo.updateLoanDetails(
          eq(LoanDetails.accountId, accountId),
          {
            approvalNote: dto.note,
            status: LoanStatus.Approved,
          },
          tx,
        );
      },
      tx,
    );
  }

  async declineLoan(
    params: {
      accountId: string;
      dto: DeclineLoanDto;
      actor: LoanActorContext;
    },
    tx?: DBTransaction,
  ) {
    const { accountId, dto, actor } = params;
    const { tenantId, officeId } = actor;

    const result = await this.getLoanAccountDetails(
      { accountId, tenantId, officeId },
      tx,
    );

    const accountData = result?.account;
    const loanDetails = result?.loanDetails;

    if (!accountData || !loanDetails) {
      this.throwError({
        message: 'invalid loan account',
        code: 'INVALID_ACCOUNT',
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    if (loanDetails.status !== LoanStatus.Pending) {
      this.throwError({
        message: `cannot decline loan in status: ${loanDetails.status}`,
        code: 'INVALID_LOAN_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { status: loanDetails.status },
      });
    }

    await executeTransaction(
      this.accountRepo.dbClient,
      async (tx) => {
        await this.accountRepo.update(
          eq(Accounts.id, accountId),
          {
            status: AccountStatus.Rejected,
          },
          tx,
        );

        await this.accountRepo.updateLoanDetails(
          eq(LoanDetails.accountId, accountId),
          {
            declineReason: dto.reason,
            status: LoanStatus.Declined,
            closedAt: new Date(),
          },
          tx,
        );
      },
      tx,
    );
  }

  async undoApproval(
    params: { accountId: string; actor: LoanActorContext },
    tx?: DBTransaction,
  ) {
    const { accountId, actor } = params;
    const { tenantId, officeId } = actor;

    const result = await this.getLoanAccountDetails(
      { accountId, tenantId, officeId },
      tx,
    );

    const accountData = result?.account;
    const loanDetails = result?.loanDetails;

    if (!accountData || !loanDetails) {
      this.throwError({
        message: 'invalid loan account',
        code: 'INVALID_ACCOUNT',
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    if (
      ![LoanStatus.Approved, LoanStatus.Declined].includes(loanDetails.status)
    ) {
      this.throwError({
        message: `cannot undo decision for loan in status: ${loanDetails.status}`,
        code: 'INVALID_LOAN_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { status: loanDetails.status },
      });
    }

    await executeTransaction(
      this.accountRepo.dbClient,
      async (tx) => {
        await this.accountRepo.updateLoanDetails(
          and(
            eq(LoanDetails.accountId, accountId),
            eq(LoanDetails.status, loanDetails.status),
            eq(LoanDetails.tenantId, tenantId),
          )!,
          {
            status: LoanStatus.Pending,
            approvalNote: null,
            declineReason: null,
          },
          tx,
        );

        await this.accountRepo.update(
          and(eq(Accounts.id, accountId), eq(Accounts.tenantId, tenantId))!,
          {
            status: AccountStatus.Pending,
          },
          tx,
        );
      },
      tx,
    );
  }

  async updateLoanDetails(
    params: {
      accountId: string;
      dto: UpdateLoanDetailsDto;
      actor: LoanActorContext;
    },
    tx?: DBTransaction,
  ) {
    const { accountId, dto, actor } = params;
    const { tenantId, officeId } = actor;

    const {
      account: resolvedAccount,
      product,
      loanDetails,
    } = await this.gAccountService.resolveAccountDetailsWithConfig(
      {
        accountId,
        tenantId,
        officeId,
      },
      tx,
    );

    if (
      !resolvedAccount ||
      resolvedAccount.type !== AccountProductType.Loan ||
      !loanDetails
    ) {
      this.throwError({
        message: 'invalid loan account',
        code: 'INVALID_ACCOUNT',
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    const loanStatus = loanDetails.status;

    if (loanStatus !== LoanStatus.Pending) {
      this.throwError({
        message: `unable to update details of non-pending loan with status: ${loanStatus}`,
        code: 'INVALID_LOAN_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { status: loanStatus },
      });
    }

    const effectivePrincipal =
      dto.principalAmount ||
      this.calc.toMajorStr(loanDetails.principalAmount, undefined);
    const effectiveTenor = dto.tenor ?? loanDetails.tenor ?? 0;
    const effectiveCharge =
      dto.chargeValue !== undefined
        ? dto.chargeValue
        : this.calc.toMajorStr(loanDetails.chargeValue, undefined);
    const effectiveChargeType =
      dto.chargeCalculationType ||
      loanDetails.chargeCalculationType ||
      undefined;
    const effectiveChargeTime =
      dto.chargeTime || loanDetails.chargeTime || undefined;
    const effectiveFeeGl =
      dto.feeGlCode ||
      loanDetails.feeIncomeGlAccountId ||
      product?.feeIncomeGlAccountId;

    this.gAccountService.validateLoanAccountParameters({
      principalAmountMajor: effectivePrincipal,
      tenor: effectiveTenor,
      chargeValue: effectiveCharge,
      chargeCalculationType: effectiveChargeType,
      chargeTime: effectiveChargeTime,
      feeGlCodeOrId: effectiveFeeGl,
      productMinAmount: product?.minAmount,
      productMaxAmount: product?.maxAmount,
      productMinTenor: product?.minTenor,
      productMaxTenor: product?.maxTenor,
    });

    if (dto.repaymentAccountId || dto.disbursementAccountId) {
      const linkedAccountIds = Array.from(
        new Set(
          [
            dto.repaymentAccountId || loanDetails.repaymentAccountId,
            dto.disbursementAccountId || loanDetails.disbursementAccountId,
          ].filter(Boolean) as string[],
        ),
      );

      if (linkedAccountIds.length > 0) {
        const linkedAccounts = await this.accountRepo.findAll(
          {
            where: and(
              inArray(Accounts.id, linkedAccountIds),
              eq(Accounts.tenantId, tenantId),
              eq(Accounts.customerId, String(resolvedAccount.customerId)),
            ),
          },
          tx,
        );

        if (linkedAccounts.length !== linkedAccountIds.length) {
          this.throwError({
            message:
              'One or more linked accounts were not found or do not belong to this customer',
            code: 'INVALID_LINKED_ACCOUNT',
            httpStatus: HttpStatus.BAD_REQUEST,
          });
        }
      }
    }

    let incomeGlId =
      loanDetails.incomeGlAccountId ?? product?.incomeGlAccountId ?? null;
    let feeGlId =
      loanDetails.feeIncomeGlAccountId ?? product?.feeIncomeGlAccountId ?? null;

    const glCodesToFetch = Array.from(
      new Set([dto.incomeGlCode, dto.feeGlCode].filter(Boolean) as string[]),
    );

    if (glCodesToFetch.length > 0) {
      const glAccounts = await this.generalLedgerRepo.findAll(
        {
          selectFn: (table) => ({
            id: table.id,
            code: table.code,
            status: table.status,
          }),
          where: and(
            inArray(GeneralLedgers.code, glCodesToFetch),
            eq(GeneralLedgers.tenantId, tenantId),
          ),
        },
        tx,
      );

      if (dto.incomeGlCode) {
        const found = glAccounts.find((acc) => acc.code === dto.incomeGlCode);
        if (!found || found.status !== GlStatus.Active) {
          this.throwError({
            message: 'invalid income GL code',
            code: 'INVALID_INCOME_GL_ACCOUNT',
            httpStatus: HttpStatus.BAD_REQUEST,
          });
        }
        incomeGlId = found.id;
      }

      if (dto.feeGlCode) {
        const found = glAccounts.find((acc) => acc.code === dto.feeGlCode);
        if (!found || found.status !== GlStatus.Active) {
          this.throwError({
            message: 'invalid fee GL code',
            code: 'INVALID_FEE_GL_ACCOUNT',
            httpStatus: HttpStatus.BAD_REQUEST,
          });
        }
        feeGlId = found.id;
      }
    }

    await executeTransaction(
      this.accountRepo.dbClient,
      async (tx) => {
        if (dto.accountName) {
          await this.accountRepo.update(
            and(eq(Accounts.id, accountId))!,
            {
              accountName: dto.accountName.toUpperCase().trim(),
            },
            tx,
          );
        }

        const principalMinor = dto.principalAmount
          ? this.calc.toMinor(dto.principalAmount)
          : undefined;
        const chargeValueMajor = dto.chargeValue
          ? this.calc.round(dto.chargeValue, 4)
          : undefined;

        await this.accountRepo.updateLoanDetails(
          eq(LoanDetails.accountId, accountId),
          {
            ...(principalMinor && {
              principalAmount: principalMinor,
              outstandingBalance: principalMinor,
            }),
            ...(dto.tenor && { tenor: dto.tenor }),
            ...(dto.repaymentFrequency && {
              repaymentFrequency: dto.repaymentFrequency,
            }),
            ...(dto.interestRate !== undefined && {
              interestRate: this.calc.round(dto.interestRate, this.DP),
            }),
            ...(dto.interestRateType && {
              interestRateType: dto.interestRateType,
            }),
            ...(dto.chargeCalculationType && {
              chargeCalculationType: dto.chargeCalculationType,
            }),
            ...(dto.chargeTime && { chargeTime: dto.chargeTime }),
            ...(chargeValueMajor && { chargeValue: chargeValueMajor }),
            ...(dto.moratoriumType && { moratoriumType: dto.moratoriumType }),
            ...(dto.moratoriumPeriod !== undefined && {
              moratoriumPeriod: dto.moratoriumPeriod,
            }),
            ...(dto.repaymentProcessingStrategy !== undefined && {
              repaymentProcessingStrategy:
                dto.repaymentProcessingStrategy ||
                RepaymentProcessingStrategy.PCI,
            }),
            ...(dto.disbursementAccountId !== undefined && {
              disbursementAccountId: dto.disbursementAccountId || null,
            }),
            ...(dto.repaymentAccountId !== undefined && {
              repaymentAccountId: dto.repaymentAccountId || null,
            }),
            ...(incomeGlId && { incomeGlAccountId: incomeGlId }),
            feeIncomeGlAccountId: feeGlId,
          },
          tx,
        );
      },
      tx,
    );
  }

  async prepareDisbursement(
    params: {
      accountId: string;
      dto: DisburseLoanDto;
      actor: LoanActorContext;
    },
    tx?: DBTransaction,
  ) {
    const { accountId, dto, actor } = params;
    const { tenantId, officeId, userId } = actor;
    const { disbursementAccountId, repaymentAccountId, disbursementDate } = dto;

    const {
      account: accountData,
      product,
      loanDetails,
    } = await this.gAccountService.resolveAccountDetailsWithConfig(
      {
        accountId,
        officeId,
        tenantId,
      },
      tx,
    );

    if (
      !accountData ||
      accountData.type !== AccountProductType.Loan ||
      !loanDetails
    ) {
      this.throwError({
        message: 'invalid loan account',
        code: 'INVALID_ACCOUNT',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (accountData.status !== AccountStatus.Active) {
      this.throwError({
        message: `invalid loan account status: ${accountData.status}`,
        code: 'INVALID_ACCOUNT_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { status: accountData.status },
      });
    }

    if (loanDetails.status !== LoanStatus.Approved) {
      this.throwError({
        message: 'only approved loans can be disbursed',
        code: 'INVALID_LOAN_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { loanStatus: loanDetails.status },
      });
    }

    const effectiveDisbursementAccountId =
      disbursementAccountId ?? loanDetails.disbursementAccountId;
    const effectiveRepaymentAccountId =
      repaymentAccountId ?? loanDetails.repaymentAccountId;

    if (!effectiveDisbursementAccountId || !effectiveRepaymentAccountId) {
      this.throwError({
        message:
          'disbursement and repayment account must be provided or linked to the loan',
        code: 'MISSING_LINKED_ACCOUNTS',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (
      accountId === effectiveDisbursementAccountId ||
      accountId === effectiveRepaymentAccountId
    ) {
      this.throwError({
        message:
          'disbursement and repayment account cannot be the same as loan account',
        code: 'INVALID_LINKED_ACCOUNT',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const linkedAccountIds = Array.from(
      new Set(
        [effectiveDisbursementAccountId, effectiveRepaymentAccountId].filter(
          Boolean,
        ) as string[],
      ),
    );

    let disbursementAccount: typeof Accounts.$inferSelect | null = null;
    let repaymentAccount: typeof Accounts.$inferSelect | null = null;

    const targetAccounts = await this.accountRepo.findAll(
      {
        where: and(
          inArray(Accounts.id, linkedAccountIds),
          eq(Accounts.tenantId, tenantId),
        ),
      },
      tx,
    );

    if (targetAccounts.length !== linkedAccountIds.length) {
      this.throwError({
        message: 'one or more linked accounts were not found',
        code: 'INVALID_LINKED_ACCOUNT',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const principalMinor = loanDetails.principalAmount;
    const principalMajor = this.calc.toMajorStr(principalMinor, undefined);
    const chargeValue = loanDetails.chargeValue;

    let feeMajor = '0';
    if (loanDetails.chargeTime === ChargeTime.Upfront && chargeValue) {
      if (
        loanDetails.chargeCalculationType === ChargeCalculationType.Percentage
      ) {
        const feeRate = this.calc.divide(chargeValue, '100');
        feeMajor = this.calc.multiply(principalMajor, feeRate);
      } else {
        feeMajor = chargeValue;
      }
    }

    const isUpfrontFeeApplied =
      loanDetails.chargeTime === ChargeTime.Upfront &&
      this.calc.isGreaterThan(feeMajor, '0');
    const feeMinor = isUpfrontFeeApplied ? this.calc.toMinor(feeMajor) : 0n;

    for (const targetAcc of targetAccounts) {
      if (targetAcc.customerId !== accountData.customerId) {
        this.throwError({
          message: `account ${targetAcc.id} does not belong to the loan customer`,
          code: 'INVALID_ACCOUNT_OWNER',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { accountId: targetAcc.id },
        });
      }

      if (targetAcc.type === AccountProductType.Loan) {
        this.throwError({
          message:
            'account is a loan account and cannot be used for disbursement or repayment',
          code: 'INVALID_ACCOUNT_TYPE',
          httpStatus: HttpStatus.BAD_REQUEST,
          details: { accountId: targetAcc.id },
        });
      }

      if (targetAcc.id === effectiveDisbursementAccountId) {
        this.gAccountService.assertPostingAllowed({
          account: targetAcc,
          amountMinor: 0n,
          entryType: 'credit',
        });
        disbursementAccount = targetAcc;
      }

      if (targetAcc.id === effectiveRepaymentAccountId) {
        if (targetAcc.status !== AccountStatus.Active) {
          this.throwError({
            message: 'Repayment account is not active',
            code: 'INVALID_ACCOUNT_STATUS',
            httpStatus: HttpStatus.BAD_REQUEST,
            details: { currentStatus: targetAcc.status },
          });
        }

        const availableBalance =
          await this.gAccountService.resolveAvailableBalance(
            {
              account: {
                ...targetAcc,
                tenantId: targetAcc.tenantId ?? tenantId,
              },
            },
            tx,
          );

        const overdraftLimitMinor =
          this.calc.isGreaterThan(availableBalance, 0n) &&
          targetAcc.type === AccountProductType.Savings
            ? BigInt(
                this.calc.subtract(
                  availableBalance,
                  this.calc.subtract(
                    targetAcc.bookBalance,
                    targetAcc.lienAmount,
                  ),
                ),
              )
            : 0n;

        this.gAccountService.assertPostingAllowed({
          account: targetAcc,
          amountMinor: feeMinor,
          entryType: 'debit',
          overdraftLimitMinor,
        });

        repaymentAccount = targetAcc;
      }
    }

    if (!disbursementAccount || !repaymentAccount) {
      this.throwError({
        message: 'invalid linked accounts provided',
        code: 'INVALID_LINKED_ACCOUNT',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const loanGlId = product?.controlGlAccountId;
    if (!loanGlId) {
      this.throwError({
        message: 'invalid loan account GL',
        code: 'INVALID_GL_ACCOUNT',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const feeGlId =
      loanDetails.feeIncomeGlAccountId ?? product?.feeIncomeGlAccountId ?? null;

    if (isUpfrontFeeApplied && !feeGlId) {
      this.throwError({
        message: 'fee GL is required for upfront fee disbursement',
        code: 'MISSING_FEE_GL_ACCOUNT',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const transactionAt = new Date();
    const disbursedAt = disbursementDate
      ? moment(disbursementDate, DATE_FORMAT).toDate()
      : transactionAt;

    const repaymentCalculation = this.calculateLoanRepayment({
      principalAmount: principalMajor,
      interestRate: Number(loanDetails.interestRate),
      tenor: loanDetails.tenor!,
      repaymentFrequency: loanDetails.repaymentFrequency!,
      repaymentStartDate: moment(disbursedAt).format(DATE_FORMAT),
      moratoriumType: loanDetails.moratoriumType!,
      moratoriumPeriod: loanDetails.moratoriumPeriod!,
      chargeValue: loanDetails.chargeValue!,
      chargeTime: loanDetails.chargeTime!,
      chargeCalculationType: loanDetails.chargeCalculationType!,
    });

    const scheduleRecords = repaymentCalculation.schedules.map((item) => ({
      id: uuidv7(),
      accountId,
      tenantId,
      installmentNumber: item.installmentNumber,
      dueDate: item.dueDate,
      principalAmount: this.calc.toMinor(item.principalAmount),
      interestAmount: this.calc.toMinor(item.interestAmount),
      totalInstallment: this.calc.toMinor(item.totalInstallment),
      principalPaid: BigInt('0'),
      interestPaid: BigInt('0'),
      totalPaid: BigInt('0'),
      penaltyAccrued: BigInt('0'),
      status: LoanScheduleStatus.Scheduled,
      createdBy: userId,
      createdAt: transactionAt,
      updatedAt: transactionAt,
    }));

    const netDisbursementMajor = isUpfrontFeeApplied
      ? this.calc.subtract(principalMajor, feeMajor)
      : principalMajor;
    const reference = `LOAN-${accountData.id}`;
    const narration = `Disburse loan to disbursement account id: ${effectiveDisbursementAccountId}, account number: ${disbursementAccount.accountNumber}`;

    return {
      accountData,
      loanDetails,
      disbursementAccount,
      repaymentAccount,
      effectiveDisbursementAccountId,
      effectiveRepaymentAccountId,
      loanGlId,
      feeGlId,
      principalMajor,
      feeMajor,
      feeMinor,
      isUpfrontFeeApplied,
      netDisbursementMajor,
      reference,
      narration,
      transactionAt,
      disbursedAt,
      scheduleRecords,
      transferInput: {
        comments: narration,
        credits: [
          {
            accountId: effectiveDisbursementAccountId,
            amountMajor: netDisbursementMajor,
          },
          ...(isUpfrontFeeApplied && feeGlId
            ? [{ glAccountId: feeGlId, amountMajor: feeMajor }]
            : []),
        ],
        debits: [{ glAccountId: loanGlId, amountMajor: principalMajor }],
        referenceNumber: reference,
        transactionDate: moment(disbursedAt).format(DATE_FORMAT),
      },
    };
  }

  async finalizeDisbursement(
    prepared: Awaited<ReturnType<GLoanService['prepareDisbursement']>>,
    userId: string,
    tx?: DBTransaction,
  ) {
    const accountLoanDetail = await this.accountRepo.findOneLoanDetail(
      {
        where: eq(LoanDetails.accountId, prepared.accountData.id),
        lock: 'update',
      },
      tx,
    );

    if (!accountLoanDetail) {
      this.throwError({
        message: 'invalid loan account details',
        code: 'INVALID_LOAN_DETAILS',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (accountLoanDetail.status !== LoanStatus.Approved) {
      this.throwError({
        message: 'invalid loan status',
        code: 'INVALID_LOAN_STATUS',
        httpStatus: HttpStatus.BAD_REQUEST,
        details: { status: accountLoanDetail.status },
      });
    }

    await this.transactionRepo.create(
      {
        id: uuidv7(),
        tenantId: prepared.accountData.tenantId!,
        senderAccountId: accountLoanDetail.accountId,
        receiverAccountId: prepared.effectiveDisbursementAccountId,
        amount: this.calc.toMinor(prepared.netDisbursementMajor),
        fee:
          prepared.isUpfrontFeeApplied && prepared.feeGlId
            ? prepared.feeMinor
            : BigInt('0'),
        category: TransactionCategory.Withdrawal,
        status: TransactionStatus.Successful,
        reference: `${prepared.reference}_DEB`,
        narration: prepared.narration,
        officeId: prepared.accountData.officeId,
        createdBy: userId,
        createdAt: prepared.transactionAt,
        updatedAt: prepared.transactionAt,
      },
      tx,
    );

    await this.accountRepo.updateLoanDetails(
      eq(LoanDetails.accountId, prepared.accountData.id),
      {
        status: LoanStatus.Disbursed,
        disbursementAccountId: prepared.effectiveDisbursementAccountId,
        repaymentAccountId: prepared.effectiveRepaymentAccountId,
        feeIncomeGlAccountId: prepared.feeGlId,
        disbursedAt: prepared.disbursedAt,
      },
      tx,
    );

    await this.accountRepo.update(
      eq(Accounts.id, prepared.accountData.id),
      {
        status: AccountStatus.Active,
        bookBalance: this.calc.toMinor(
          this.calc.multiply(prepared.principalMajor, '-1'),
        ),
        updatedAt: prepared.transactionAt,
      },
      tx,
    );

    await (tx ?? this.accountRepo.dbClient)
      .insert(LoanSchedules)
      .values(prepared.scheduleRecords);
  }
}
