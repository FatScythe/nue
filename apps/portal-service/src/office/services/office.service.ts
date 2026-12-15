import { Injectable } from '@nestjs/common';

import { isDefined } from 'class-validator';
import { and, eq, isNull, ne } from 'drizzle-orm';

import { OfficeRepository, Offices, RedisService } from '@libs/database';
import { calculatePaginationMeta, PortalReqUser } from '@libs/common';
import { GOfficeService, TenantOfficeItem } from '@libs/modules';

import {
  throwBadRequest,
  throwConflict,
  throwNotFound,
  throwServiceUnavailable,
} from '../../common/exceptions';
import {
  CreateOfficeDto,
  GetOfficesDto,
  SetHeadOfficeDto,
  UpdateOfficeDto,
} from '../dto';

export type OfficeResponse = Omit<TenantOfficeItem, 'tenantId' | 'deletedAt'>;

@Injectable()
export class OfficeService {
  constructor(
    private readonly gOfficeService: GOfficeService,
    private readonly officeRepo: OfficeRepository,
    private readonly redisService: RedisService,
  ) {}

  private get db() {
    return this.officeRepo.dbClient;
  }

  private normalizeCode(code: string) {
    return code.trim().toUpperCase();
  }

  private toOfficeResponse(office: TenantOfficeItem): OfficeResponse {
    const {
      tenantId: _tenantId,
      deletedAt: _deletedAt,
      parentId,
      ...rest
    } = office;

    return {
      ...rest,
      parentId: parentId ?? null,
    };
  }

  async findAll(dto: GetOfficesDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const officesMap = await this.gOfficeService.getTenantOffices(
      tenantId,
      this.db,
      this.redisService,
    );

    let items = Array.from(officesMap.values());

    if (dto.isHeadOffice !== undefined) {
      items = items.filter(
        (item) => Boolean(item.isHeadOffice) === dto.isHeadOffice,
      );
    }

    if (dto.code) {
      const normalizedCode = this.normalizeCode(dto.code);
      items = items.filter(
        (item) => this.normalizeCode(item.code) === normalizedCode,
      );
    }

    if (isDefined<number>(dto.parentOfficeId)) {
      items = items.filter(
        (item) =>
          item.parentId &&
          dto.parentOfficeId &&
          item.parentId === dto.parentOfficeId,
      );
    }

    const searchTerm = dto?.search?.trim()?.toLowerCase();
    if (searchTerm) {
      items = items.filter(
        (item) =>
          item.name.toLowerCase().includes(searchTerm) ||
          item.code.toLowerCase().includes(searchTerm) ||
          item.phoneNumber.toLowerCase().includes(searchTerm) ||
          item.addressLine1.toLowerCase().includes(searchTerm),
      );
    }

    const total = items.length;
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const startIndex = (page - 1) * limit;
    const pagedItems = items.slice(startIndex, startIndex + limit);

    return {
      data: pagedItems.map((item) => this.toOfficeResponse(item)),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async findOne(
    officeId: number,
    user: PortalReqUser,
  ): Promise<OfficeResponse> {
    const tenantId = user.tenantId!;

    const office = await this.gOfficeService.getTenantOfficeById(
      tenantId,
      officeId,
      this.db,
      this.redisService,
    );

    if (!office) {
      throwNotFound(`Office not found`, 'OFFICE_NOT_FOUND', { officeId });
    }

    return this.toOfficeResponse(office);
  }

  async create(
    dto: CreateOfficeDto,
    user: PortalReqUser,
  ): Promise<OfficeResponse> {
    const tenantId = user.tenantId!;
    const normalizedCode = this.normalizeCode(dto.code);

    const createdOffice = await this.officeRepo.create({
      tenantId,
      name: dto.name,
      code: normalizedCode,
      isHeadOffice: Boolean(dto.isHeadOffice),
      parentId: dto.parentOfficeId ?? null,
      dateOfIncorporation: dto.dateOfIncorporation ?? null,
      phoneNumber: dto.phoneNumber.trim(),
      addressLine1: dto.addressLine1.trim(),
      addressLine2: dto.addressLine2?.trim() ?? null,
      createdBy: user.sub,
    });

    if (!createdOffice) {
      throwServiceUnavailable('Unable to create office record', 'COF001');
    }

    if (dto.isHeadOffice) {
      await this.gOfficeService.updateTenantOfficeCache(
        tenantId,
        this.db,
        this.redisService,
      );
    } else {
      await this.gOfficeService.upsertTenantOfficeInCache(
        tenantId,
        createdOffice,
        this.redisService,
      );
    }

    return this.toOfficeResponse(createdOffice);
  }

  async update(
    officeId: number,
    dto: UpdateOfficeDto,
    user: PortalReqUser,
  ): Promise<OfficeResponse> {
    const tenantId = user.tenantId!;
    const dbClient = this.db;

    const existing = await this.gOfficeService.getTenantOfficeById(
      tenantId,
      officeId,
      dbClient,
      this.redisService,
    );

    if (!existing) {
      throwNotFound('Office not found', 'OFFICE_NOT_FOUND', { officeId });
    }

    const nextCode = dto.code ? this.normalizeCode(dto.code) : existing.code;

    if (nextCode !== existing.code) {
      const isDuplicatedCode = await this.officeRepo.exists(
        and(
          eq(Offices.tenantId, tenantId),
          eq(Offices.code, nextCode),
          ne(Offices.id, officeId),
        ),
      );

      if (isDuplicatedCode) {
        throwConflict(
          `Office code ${nextCode} already exists for this tenant`,
          'UOF001',
          { code: nextCode },
        );
      }
    }

    const updatedOffice = await this.officeRepo.update(
      and(
        eq(Offices.id, officeId),
        eq(Offices.tenantId, tenantId),
        isNull(Offices.deletedAt),
      )!,
      {
        name: dto.name !== undefined ? dto.name.trim() : existing.name,
        code: nextCode,
        parentId:
          dto.parentOfficeId !== undefined
            ? dto.parentOfficeId
            : existing.parentId,
        dateOfIncorporation:
          dto.dateOfIncorporation !== undefined
            ? dto.dateOfIncorporation
            : existing.dateOfIncorporation,
        phoneNumber:
          dto.phoneNumber !== undefined
            ? dto.phoneNumber.trim()
            : existing.phoneNumber,
        addressLine1:
          dto.addressLine1 !== undefined
            ? dto.addressLine1.trim()
            : existing.addressLine1,
        addressLine2:
          dto.addressLine2 !== undefined
            ? (dto.addressLine2?.trim() ?? null)
            : existing.addressLine2,
        updatedAt: new Date(),
      },
    );

    if (!updatedOffice) {
      throwServiceUnavailable(`Unable to complete action`, 'UOF002', {
        officeId,
      });
    }

    await this.gOfficeService.upsertTenantOfficeInCache(
      tenantId,
      updatedOffice,
      this.redisService,
    );

    return this.toOfficeResponse(updatedOffice);
  }

  async softDelete(
    officeId: number,
    user: PortalReqUser,
  ): Promise<{ message: string }> {
    const tenantId = user.tenantId!;

    const dbClient = this.db;

    const existing = await this.gOfficeService.getTenantOfficeById(
      tenantId,
      officeId,
      dbClient,
      this.redisService,
    );

    if (!existing) {
      throwNotFound('Office  not found', 'OFFICE_NOT_FOUND', { officeId });
    }

    if (existing.isHeadOffice) {
      throwBadRequest(
        'Cannot deactivate or delete the head office directly',
        'SDF001',
      );
    }

    const now = new Date();

    await this.officeRepo.update(
      and(
        eq(Offices.id, officeId),
        eq(Offices.tenantId, tenantId),
        isNull(Offices.deletedAt),
      )!,
      {
        deletedAt: now,
        updatedAt: now,
      },
    );

    await this.gOfficeService.removeTenantOfficeFromCache(
      tenantId,
      officeId,
      this.redisService,
    );

    return { message: `Office deleted` };
  }

  async changeHeadOffice(
    dto: SetHeadOfficeDto,
    user: PortalReqUser,
  ): Promise<OfficeResponse> {
    const tenantId = user.tenantId!;
    const { previousHeadOfficeId, newHeadOfficeId } = dto;

    if (previousHeadOfficeId === newHeadOfficeId) {
      throwBadRequest(
        'Previous head office and new head office must be different',
        'SHO001',
        { previousHeadOfficeId, newHeadOfficeId },
      );
    }

    const [previousHq, nextHq] = await Promise.all([
      this.gOfficeService.getTenantOfficeById(
        tenantId,
        previousHeadOfficeId,
        this.db,
        this.redisService,
      ),
      this.gOfficeService.getTenantOfficeById(
        tenantId,
        newHeadOfficeId,
        this.db,
        this.redisService,
      ),
    ]);

    if (!previousHq) {
      throwNotFound(`Previous head office not found`, 'SH0002', {
        officeId: previousHeadOfficeId,
      });
    }

    if (!nextHq) {
      throwNotFound(`New head office not found`, 'SHO003', {
        officeId: newHeadOfficeId,
      });
    }

    if (!previousHq.isHeadOffice) {
      throwBadRequest(
        `Office ${previousHeadOfficeId} is not currently a head office`,
        'SHO004',
        { previousHeadOfficeId },
      );
    }

    if (nextHq.isHeadOffice && nextHq.parentId == null) {
      return this.toOfficeResponse(nextHq);
    }

    const updated = await this.db.transaction(async (tx) => {
      const now = new Date();

      await this.officeRepo.update(
        and(
          eq(Offices.id, previousHeadOfficeId),
          eq(Offices.tenantId, tenantId),
          isNull(Offices.deletedAt),
        )!,
        {
          isHeadOffice: false,
          updatedAt: now,
        },
        tx,
      );

      const promoted = await this.officeRepo.update(
        and(
          eq(Offices.id, newHeadOfficeId),
          eq(Offices.tenantId, tenantId),
          isNull(Offices.deletedAt),
        )!,
        {
          isHeadOffice: true,
          parentId: null,
          updatedAt: now,
        },
        tx,
      );

      return promoted;
    });

    await this.gOfficeService.updateTenantOfficeCache(
      tenantId,
      this.db,
      this.redisService,
    );

    return this.toOfficeResponse(updated);
  }
}
