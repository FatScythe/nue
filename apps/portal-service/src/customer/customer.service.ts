import { HttpStatus, Injectable } from '@nestjs/common';

import { and, eq, isNull } from 'drizzle-orm';

import {
  CustomerLoopEntries,
  CustomerRepository,
  Customers,
} from '@libs/database';
import { PortalReqUser, updateMetaData } from '@libs/common';

import { ClientException } from '../common/exceptions';
import { AddCustomerLoopEntryDto } from './dto';

@Injectable()
export class CustomerService {
  private readonly KNOWN_KYC_KEYS = new Set([
    'bvn',
    'nin',
    'tin',
    'rcNumber',
    'rc_number',
  ]);
  constructor(private readonly customerRepo: CustomerRepository) {}

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'CTS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  async addLoopEntry(
    customerId: string,
    dto: AddCustomerLoopEntryDto,
    user: PortalReqUser,
  ) {
    const tenantId = user.tenantId!;
    const entryName = dto.name.trim();

    const customer = await this.customerRepo.findOne({
      where: and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, tenantId),
        isNull(Customers.deletedAt),
      ),
    });

    if (!customer) {
      this.throwClientError({
        message: `Customer ${customerId} not found`,
        code: 'ALE001',
        details: { customerId },
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    const currentLoopEntries = customer.metadata;

    const storeUnderKyc =
      dto.isKyc === true || this.KNOWN_KYC_KEYS.has(entryName);

    const loopEntries = storeUnderKyc
      ? {
          kyc: {
            ...(currentLoopEntries.kyc ?? {}),
            [entryName]: dto.value,
          },
        }
      : {
          [entryName]: dto.value,
        };

    const updatedLoopEntries = updateMetaData<CustomerLoopEntries>(
      currentLoopEntries,
      loopEntries,
    );

    const updatedCustomer = await this.customerRepo.update(
      and(
        eq(Customers.id, customerId),
        eq(Customers.tenantId, tenantId),
        isNull(Customers.deletedAt),
      )!,
      {
        metadata: updatedLoopEntries,
        updatedAt: new Date(),
      },
    );

    return {
      message: 'Customer loop entry saved',
      data: updatedCustomer,
    };
  }
}
