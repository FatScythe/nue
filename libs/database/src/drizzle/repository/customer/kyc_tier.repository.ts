import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';

import { DATABASE_CONNECTION } from '@libs/database/drizzle/drizzle.provider';
import { BaseRepository } from '@libs/database/drizzle/repository/base.repository';
import * as schema from '@libs/database/drizzle/schemas';
import { KycTiers } from '@libs/database/drizzle/schemas';
import { CoreException } from '@libs/common';

import { throwKycTierPgError } from '../../pg.error';
import { DbErrorPayload } from '../../types';

@Injectable()
export class KycTierRepository extends BaseRepository<typeof schema.KycTiers> {
  constructor(
    @Inject(DATABASE_CONNECTION)
    protected readonly db: NodePgDatabase<typeof schema>,
  ) {
    super(db, KycTiers);
  }

  buildError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): CoreException {
    const {
      message,
      code = 'KTR',
      httpStatus = HttpStatus.INTERNAL_SERVER_ERROR,
      details,
    } = data;

    return new CoreException({
      message,
      code,
      httpStatus,
      details,
      layer: 'REPOSITORY',
      module: 'KYC_TIER',
    });
  }

  private validateLimit(
    value: bigint | number | string | null | undefined,
    fieldName: string,
  ): bigint | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;

    const parsed = typeof value === 'bigint' ? value : BigInt(value);
    if (parsed < 0n) {
      throw this.buildError({
        message: `${fieldName} cannot be negative`,
        code: 'VALIDATION_FAILED',
        details: { field: fieldName, value: parsed.toString() },
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    return parsed;
  }

  async transformAndValidate(
    data: typeof KycTiers.$inferInsert,
  ): Promise<typeof KycTiers.$inferInsert> {
    const { name, createdBy, tenantId, tier } = data;

    if (!name?.trim()) {
      throw this.buildError({
        message: 'KYC tier name is required',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!tenantId) {
      throw this.buildError({
        message: 'Tenant ID is required to create a KYC tier',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!createdBy) {
      throw this.buildError({
        message: 'Creator user ID is required to create a KYC tier',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    if (!tier) {
      throw this.buildError({
        message: 'Tier level is required to create a KYC tier',
        code: 'VALIDATION_FAILED',
        httpStatus: HttpStatus.BAD_REQUEST,
      });
    }

    const singleTransactionLimit = this.validateLimit(
      data.singleTransactionLimit,
      'singleTransactionLimit',
    );
    const dailyTransactionLimit = this.validateLimit(
      data.dailyTransactionLimit,
      'dailyTransactionLimit',
    );
    const monthlyTransactionLimit = this.validateLimit(
      data.monthlyTransactionLimit,
      'monthlyTransactionLimit',
    );
    const maxBalanceLimit = this.validateLimit(
      data.maxBalanceLimit,
      'maxBalanceLimit',
    );

    const normalizedSteps = [...(data.steps ?? [])].sort(
      (a, b) => a.order - b.order,
    );

    const now = new Date();
    return {
      ...data,
      id: data.id || uuidv7(),
      name: name.trim(),
      description: data.description?.trim() ?? null,
      steps: normalizedSteps,
      requiredDocuments: data.requiredDocuments ?? [],
      ...(singleTransactionLimit !== undefined && { singleTransactionLimit }),
      ...(dailyTransactionLimit !== undefined && { dailyTransactionLimit }),
      ...(monthlyTransactionLimit !== undefined && { monthlyTransactionLimit }),
      ...(maxBalanceLimit !== undefined && { maxBalanceLimit }),
      isActive: data.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };
  }

  protected throwDbError(error: unknown, payload?: DbErrorPayload): never {
    return throwKycTierPgError(error, payload, { layer: 'REPOSITORY' });
  }
}
