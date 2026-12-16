import { ApiProperty } from '@nestjs/swagger';

import { Expose, Type } from 'class-transformer';

export class RepaymentScheduleItemDto {
  @ApiProperty({ example: 1 })
  @Expose()
  installmentNumber: number;

  @ApiProperty({ example: '2026-10-15T00:00:00.000Z' })
  @Expose()
  dueDate: Date;

  @ApiProperty({ example: '8333.33' })
  @Expose()
  principalAmount: string;

  @ApiProperty({ example: '0.00' })
  @Expose()
  interestAmount: string;

  @ApiProperty({ example: '9375.00' })
  @Expose()
  totalInstallment: string;

  @ApiProperty({ example: '91666.67' })
  @Expose()
  remainingBalance: string;

  @ApiProperty({ example: '0' })
  @Expose()
  chargeAmount: string;

  @ApiProperty({ example: '0' })
  @Expose()
  chargePaid: string;
}

export class CalculateLoanRepaymentRespDto {
  @ApiProperty({
    description: 'Total principal amount borrowed',
    example: '100000.00',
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
  schedules: RepaymentScheduleItemDto[];
}
