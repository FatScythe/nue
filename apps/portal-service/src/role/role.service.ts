import { Injectable } from '@nestjs/common';

import { and, eq, isNull } from 'drizzle-orm';

import {
  actionLabels,
  DEFAULT_PERMISSION,
  RedisService,
  resourceLabels,
  Resources,
  RoleRepository,
  Roles,
  RoleStatus,
  UserRepository,
  Users,
  UserStatus,
  validScopes,
} from '@libs/database';
import { calculatePaginationMeta, PortalReqUser } from '@libs/common';
import { GRoleService, GUserService } from '@libs/modules';

import { throwBadRequest, throwNotFound } from '../common/exceptions';
import { CreateRoleDto, GetAllRoles, UpdateRoleDto } from './dto';

@Injectable()
export class RoleService {
  constructor(
    private readonly roleRepo: RoleRepository,
    private readonly userRepo: UserRepository,
    private readonly redisService: RedisService,
    private readonly gRoleService: GRoleService,
    private readonly gUserService: GUserService,
  ) {}

  async createRole(dto: CreateRoleDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const userId = user.sub;

    const { name, permissions } = dto;

    const roleExist = await this.roleRepo.exists(
      and(
        eq(Roles.name, name),
        eq(Roles.tenantId, tenantId),
        isNull(Roles.deletedAt),
      ),
    );

    if (roleExist) {
      throwBadRequest(`Role with name - ${name} already exist`, 'CR001', {
        name,
      });
    }

    const createdRole = await this.roleRepo.create({
      name,
      permissions,
      status: RoleStatus.Active,
      tenantId,
      createdBy: userId,
      approvedBy: userId,
    });

    if (createdRole) {
      await this.gRoleService.upsertTenantRoleInCache(
        tenantId,
        createdRole,
        this.redisService,
      );
    }

    return { message: 'Role created sucessfully' };
  }

  async updateRole({
    roleId,
    dto,
    user,
  }: {
    roleId: string;
    dto: UpdateRoleDto;
    user: PortalReqUser;
  }) {
    const tenantId = user.tenantId!;
    const { name, permissions } = dto;

    const role = await this.roleRepo.findOne({
      where: and(
        eq(Roles.id, roleId),
        eq(Roles.tenantId, tenantId),
        isNull(Roles.deletedAt),
      ),
    });

    if (!role) {
      throwNotFound('Role not found', 'UPR001');
    }

    if (name && name !== role.name) {
      const nameExists = await this.roleRepo.exists(
        and(
          eq(Roles.name, name),
          eq(Roles.tenantId, tenantId),
          isNull(Roles.deletedAt),
        ),
      );

      if (nameExists) {
        throwBadRequest(
          `Role "${name}" already exists in your organization`,
          'UPR002',
          { name },
        );
      }
    }

    const updateObj: Partial<typeof Roles.$inferInsert> = {
      ...(name && { name }),
      ...(permissions && { permissions }),
    };

    if (Object.keys(updateObj).length > 0) {
      const updatedRole = await this.roleRepo.update(
        eq(Roles.id, roleId),
        updateObj,
      );

      if (updatedRole) {
        await this.gRoleService.upsertTenantRoleInCache(
          tenantId,
          updatedRole,
          this.redisService,
        );
      }
    }

    return { message: 'Role updated successfully' };
  }

  async getAllRoles(query: GetAllRoles, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const page = Number(query.page ?? '1');
    const limit = Number(query.limit ?? '10');
    const offset = (page - 1) * limit;

    const [rolesMap, usersMap] = await Promise.all([
      this.gRoleService.getTenantRoles(
        tenantId,
        this.roleRepo.dbClient,
        this.redisService,
      ),
      this.gUserService.getTenantUsers(
        tenantId,
        this.roleRepo.dbClient,
        this.redisService,
      ),
    ]);

    let items = Array.from(rolesMap.values());

    const statusFilter = query.status;
    if (statusFilter) {
      items = items.filter((r) => r.status === statusFilter);
    }

    const searchTerm = query.search?.trim().toLowerCase();

    if (searchTerm) {
      items = items.filter(
        (r) =>
          r.name.toLowerCase().includes(searchTerm) ||
          r.status.toLowerCase().includes(searchTerm),
      );
    }

    const total = items.length;
    const paginatedRoles = items.slice(offset, offset + limit);

    return {
      data: paginatedRoles.map((role) => ({
        id: role.id,
        name: role.name,
        status: role.status,
        permissions: role.permissions,
        createdAt: role.createdAt,
        isCustomRole: role.tenantId === tenantId,
        createdBy: this.gUserService.toActorSummary(role.createdBy, usersMap),
        approvedBy: this.gUserService.toActorSummary(role.approvedBy, usersMap),
      })),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async activateRole(roleId: string, adminUser: PortalReqUser) {
    const tenantId = adminUser.tenantId!;

    const role = await this.roleRepo.findOne({
      where: and(
        eq(Roles.id, roleId),
        eq(Roles.tenantId, tenantId),
        isNull(Roles.deletedAt),
      ),
    });

    if (!role) {
      throwNotFound('Role not found', 'ARL001', { roleId });
    }

    if (role.status === RoleStatus.Active) {
      throwBadRequest('Role is already active', 'ARL002', {
        roleStatus: role.status,
      });
    }

    const updatedRole = await this.roleRepo.update(eq(Roles.id, roleId), {
      status: RoleStatus.Active,
    });

    if (updatedRole) {
      await this.gRoleService.upsertTenantRoleInCache(
        tenantId,
        updatedRole,
        this.redisService,
      );
    }

    return { message: 'Role activated successfully' };
  }

  async deactivateRole(roleId: string, adminUser: PortalReqUser) {
    const tenantId = adminUser.tenantId!;

    const role = await this.roleRepo.findOne({
      where: and(
        eq(Roles.id, roleId),
        eq(Roles.tenantId, tenantId),
        isNull(Roles.deletedAt),
      ),
    });

    if (!role) {
      throwNotFound('Role not found', 'DRL001', { roleId });
    }

    if (role.status === RoleStatus.Inactive) {
      throwBadRequest('Role is already inactive', 'DRL002', {
        roleStatus: role.status,
      });
    }

    const assignedUsersCount = await this.userRepo.count(
      and(
        eq(Users.roleId, roleId),
        eq(Users.tenantId, tenantId),
        eq(Users.status, UserStatus.Active),
      ),
    );

    if (assignedUsersCount > 0) {
      throwBadRequest(
        `Cannot deactivate role because it is currently assigned to ${assignedUsersCount} active user(s)`,
        'DRL004',
        { assignedUsersCount, roleId },
      );
    }

    const updatedRole = await this.roleRepo.update(eq(Roles.id, roleId), {
      status: RoleStatus.Inactive,
    });

    if (updatedRole) {
      await this.gRoleService.upsertTenantRoleInCache(
        tenantId,
        updatedRole,
        this.redisService,
      );
    }

    return { message: 'Role deactivated successfully' };
  }

  async deleteRole(id: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const now = new Date();

    const existing = await this.roleRepo.findOne({
      where: and(
        eq(Roles.id, id),
        eq(Roles.tenantId, tenantId),
        isNull(Roles.deletedAt),
      ),
    });

    if (!existing) {
      throwNotFound(`role ${id} not found`, 'DER001', { roleId: id });
    }

    const deletedName = existing.name.startsWith(`DEL_${id}_`)
      ? existing.name
      : `DEL_${id}_${existing.name}`;

    await this.roleRepo.update(
      and(
        eq(Roles.id, id),
        eq(Roles.tenantId, tenantId),
        isNull(Roles.deletedAt),
      )!,
      {
        name: deletedName,
        deletedAt: now,
      },
    );

    await this.gRoleService.removeTenantRoleFromCache(
      tenantId,
      id,
      this.redisService,
    );

    return { message: 'Role deleted sucessfully' };
  }

  getRoleScopes() {
    const grouped = validScopes.reduce(
      (acc, scope) => {
        const [resource, action] = scope.split(':');

        if (!acc[resource]) {
          acc[resource] = {
            resource,
            label: resourceLabels[resource] || this.toTitleCase(resource),
            permissions: [],
          };
        }

        acc[resource].permissions.push({
          scope,
          action,
          label: actionLabels[action] || this.toTitleCase(action),
        });

        return acc;
      },
      {} as Record<
        string,
        {
          resource: string;
          label: string;
          permissions: { scope: string; action: string; label: string }[];
        }
      >,
    );

    return { message: 'api scopes', data: Object.values(grouped) };
  }

  async getRolePermissionInfo() {
    const data = Object.entries(DEFAULT_PERMISSION).map(([key, value]) => {
      return {
        resource: key,
        label: resourceLabels[key] || this.toTitleCase(key),
        permissions: this.getActionPermissions(key as Resources, value),
      };
    });

    return { message: 'role resources and action details', data };
  }

  private getActionPermissions(
    resource: Resources,
    permissions: Record<string, boolean>,
  ) {
    const actionPermissions: Array<{ key: string; text: string }> = [];

    Object.keys(permissions).forEach((key) => {
      actionPermissions.push({
        key: key,
        text: this.generateActionText(resource, key),
      });
    });

    return actionPermissions;
  }

  private generateActionText(resource: string, action: string): string {
    // check dictionary first, otherwise format gracefully...
    if (actionLabels[action]) {
      return actionLabels[action].toLowerCase() + ' ' + resource;
    }
    return `${action} ${resource}`.toLowerCase();
  }

  private toTitleCase(str: string): string {
    return str.charAt(0).toUpperCase() + str.slice(1).replace(/[-_]/g, ' ');
  }
}
