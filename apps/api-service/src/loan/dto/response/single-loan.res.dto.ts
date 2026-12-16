import { ApiProperty } from '@nestjs/swagger';

import { Expose, Type } from 'class-transformer';

import { AccountStatus } from '@libs/database';
import { RepaymentScheduleItemDto } from '@libs/common/dto';

import { LoanDetailsRespDto } from '@app/api-service/src/account/dto';

export class SingleLoanRespDto {
  @ApiProperty({ example: '87u0f64c-dc44-7e33-a444-52a0a98a0203' })
  @Expose()
  accountId: string;

  @ApiProperty({ example: '0123456789' })
  @Expose()
  accountNumber: string;

  @ApiProperty({ example: 'JOHN DOE LOAN ACCOUNT' })
  @Expose()
  accountName: string;

  @ApiProperty({ example: '123e4567-e89b-12d3-a456-426614174000' })
  @Expose()
  customerId: string;

  @ApiProperty({ enum: AccountStatus, example: AccountStatus.Active })
  @Expose()
  status: AccountStatus;

  @ApiProperty({ example: '-100000.00' })
  @Expose()
  availableBalance: string;

  @ApiProperty({ example: '-100000.00' })
  @Expose()
  bookBalance: string;

  @ApiProperty({ type: () => LoanDetailsRespDto })
  @Expose()
  @Type(() => LoanDetailsRespDto)
  loanDetails: LoanDetailsRespDto;

  @ApiProperty({
    description: 'Total principal amount borrowed',
    example: '100000',
  })
  @Expose()
  totalPrincipal: string;

  @ApiProperty({
    description: 'Total interest accrued over the tenor',
    example: '0.00',
  })
  @Expose()
  totalInterest: string;

  @ApiProperty({
    description: 'Sum of principal and total interest',
    example: '100000.00',
  })
  @Expose()
  totalRepayment: string;

  @ApiProperty({
    description:
      'Total processing charge to be paid for the duration of the loan',
    example: '1000.00',
  })
  @Expose()
  totalCharge: string;

  @ApiProperty({ type: [RepaymentScheduleItemDto] })
  @Expose()
  @Type(() => RepaymentScheduleItemDto)
  repaymentSchedule: RepaymentScheduleItemDto[];
}
