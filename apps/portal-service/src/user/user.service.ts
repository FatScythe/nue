import { HttpStatus, Injectable } from '@nestjs/common';

import { isDefined } from 'class-validator';
import { and, eq, isNull, or } from 'drizzle-orm';
import momenttz from 'moment-timezone';
import ms from 'ms';
import * as otpauth from 'otpauth';
import * as qrcode from 'qrcode';
import { uuidv7 } from 'uuidv7';

import {
  Businesses,
  DEFAULT_OTP_SECRET_KEY,
  OtpTokenMetadata,
  RedisService,
  RoleRepository,
  Roles,
  TokenType,
  UserOffices,
  UserRepository,
  Users,
  UserStatus,
  UserType,
} from '@libs/database';
import { TokenSessionService } from '@libs/token';
import {
  calculatePaginationMeta,
  Environment,
  getCacheTimeBucket,
  isNumber,
  PortalReqUser,
} from '@libs/common';
import { GOfficeService, GRoleService, GUserService } from '@libs/modules';
import {
  BackgroundProcess,
  EmailWorkerJobEnum,
} from '@libs/background-process';
import { EmailTemplates } from '@libs/email';

import { ClientException } from '../common/exceptions';
import { configuration } from '../config';
import { UserOfficeService } from '../office/services/user-office.service';
import { GetAllUsersDto, InviteUserDto } from './dto';

@Injectable()
export class UserService {
  constructor(
    private readonly userRepo: UserRepository,
    private readonly roleRepo: RoleRepository,
    private readonly tokenService: TokenSessionService,
    private readonly backgroundProcess: BackgroundProcess,
    private readonly gUserService: GUserService,
    private readonly gRoleService: GRoleService,
    private readonly redisService: RedisService,
    private readonly userOfficeService: UserOfficeService,
    private readonly gOfficeService: GOfficeService,
  ) {}

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'URS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  private get db() {
    return this.userRepo.dbClient;
  }

  async getCurrentUser(user: PortalReqUser) {
    const dbUser = await this.userRepo.findOneWithRole(eq(Users.id, user.sub));
    if (!dbUser)
      this.throwClientError({
        message: 'Invalid Credentials',
        code: 'GCU001',

        httpStatus: HttpStatus.UNAUTHORIZED,
      });

    const role = dbUser.role;

    return {
      id: dbUser.id,
      status: dbUser.status,
      firstName: dbUser.firstName,
      lastName: dbUser.lastName,
      ...(dbUser.middleName && { middleName: dbUser.middleName }),
      emailAddress: dbUser.emailAddress,
      role: {
        id: role.id,
        name: role.name,
        permissions: role.permissions,
      },
    };
  }

  async validateTotp({
    emailAddress,
    otpSecret,
    token,
  }: {
    emailAddress?: string;
    otpSecret?: string;
    token: string;
  }): Promise<boolean> {
    let secret = otpSecret;

    // if secret is not explicitly provided, fetch from DB using emailAddress...
    if (!secret) {
      if (!emailAddress) {
        this.throwClientError({ message: 'Invalid Request', code: 'VOTP01' });
      }

      const normalizedEmailAddress = emailAddress.toLowerCase();

      const user = await this.userRepo.findOne({
        selectFn: (record) => ({
          id: record.id,
          otpKey: record.secretKey,
        }),
        where: eq(Users.emailAddress, normalizedEmailAddress),
      });

      if (!user || !user.otpKey) {
        this.throwClientError({
          message: 'Invalid user OTP configuration',
          code: 'VOTP02',
        });
      }

      secret = user.otpKey;
    }

    if (
      token === '000000' &&
      [Environment.Development, Environment.Test].includes(
        configuration().nodeEnv,
      ) &&
      secret === DEFAULT_OTP_SECRET_KEY
    ) {
      return true;
    }

    const isValidToken = this.verifyTotp({ otpSecret: secret!, token });

    if (!isValidToken) {
      this.throwClientError({
        message: 'Invalid verification code from authenticator app',
        code: 'VOTP03',
      });
    }

    return true;
  }

  async generateTotpSecret(emailAddress: string) {
    const totp = new otpauth.TOTP({
      issuer: 'Nue Core Banking Application',
      label: emailAddress,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
    });

    const secret = totp.secret.base32; // base32 string to save to Users.otpKey...
    const otpAuthUrl = totp.toString();

    const qrCodeUrl = await qrcode.toDataURL(otpAuthUrl);

    return { qrCodeUrl, secret };
  }

  verifyTotp({
    otpSecret,
    token,
  }: {
    otpSecret: string;
    token: string;
  }): boolean {
    const totp = new otpauth.TOTP({
      issuer: 'Nue Core Banking Application',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: otpauth.Secret.fromBase32(otpSecret),
    });

    // validate returns the delta (time-step difference) if valid, or null if invalid...
    // window: 1 allows a slight clock drift tolerance (30 seconds before/after)...
    const delta = totp.validate({ token, window: 1 });
    return delta !== null;
  }

  async inviteTeamMember(dto: InviteUserDto, adminUser: PortalReqUser) {
    const tenantId = adminUser.tenantId!;

    // use explicit dto.officeId when provided; otherwise inherit adminUser.officeId...
    const officeId = dto.officeId ?? adminUser.officeId;

    const emailExist = await this.userRepo.exists(
      and(
        eq(Users.emailAddress, dto.emailAddress),
        eq(Users.tenantId, tenantId),
      ),
    );

    if (emailExist) {
      this.throwClientError({
        message: 'A team member with email already exist',
        code: 'ITM001',
      });
    }

    const roleExist = await this.roleRepo.exists(
      and(
        eq(Roles.id, dto.roleId),
        isNull(Roles.deletedAt),
        or(eq(Roles.tenantId, tenantId), isNull(Roles.tenantId)),
      ),
    );

    if (!roleExist) {
      this.throwClientError({ message: 'Invalid role', code: 'ITM002' });
    }

    const newUserId = uuidv7();

    await this.db.transaction(async (tx) => {
      // insert new user with null password & null otpKey...
      const createdUser = await this.userRepo.create(
        {
          id: newUserId,
          type: UserType.Human,
          tenantId,
          emailAddress: dto.emailAddress,
          firstName: dto.firstName,
          ...(dto.middleName && { otherNames: dto.middleName }),
          lastName: dto.lastName,
          roleId: dto.roleId,
          status: UserStatus.Pending,
          createdBy: adminUser.sub,
          officeId,
          hashedPassword: null,
          secretKey: null,
        },
        tx,
      );

      if (isDefined<number>(officeId)) {
        const now = new Date();

        // Only assert when an explicit dto.officeId is passed
        const reqOfficeId = dto.officeId;

        if (isNumber(reqOfficeId)) {
          // check if admin user can manage that office...
          await this.gOfficeService.assertUserCanManageOffices(
            {
              tenantId,
              userId: adminUser.sub,
              targetOfficeIds: [reqOfficeId],
            },
            tx,
          );
        }

        // create user-office record...
        await tx.insert(UserOffices).values({
          officeId,
          tenantId,
          userId: createdUser.id,
          createdBy: adminUser.sub,
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    // process token and dispatch email via shared helper
    return this.processAndDispatchInvite({
      userId: newUserId,
      emailAddress: dto.emailAddress,
      firstName: dto.firstName,
      roleId: dto.roleId,
      adminUser,
      isResend: false,
    });
  }

  async resendInviteMember(userId: string, adminUser: PortalReqUser) {
    // ensure the pending invitation user exists within this tenant...
    const existingUser = await this.userRepo.findOne({
      where: and(
        eq(Users.id, userId),
        eq(Users.tenantId, adminUser.tenantId!),
        eq(Users.status, UserStatus.Pending),
        isNull(Users.deletedAt),
      ),
    });

    if (!existingUser) {
      this.throwClientError({
        message: 'No pending invitation found for this user',
        code: 'ITM003',
      });
    }

    // invalidate any old unused invite tokens for this user...
    await this.tokenService.deleteTokensByUser(existingUser.id, [
      TokenType.Invite,
    ]);

    return this.processAndDispatchInvite({
      userId: existingUser.id,
      emailAddress: existingUser.emailAddress!,
      firstName: existingUser.firstName,
      roleId: existingUser.roleId!,
      adminUser,
      isResend: true,
    });
  }

  async findAllUsers(query: GetAllUsersDto, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const page = Number(query.page ?? '1');
    const limit = Number(query.limit ?? '10');
    const offset = (page - 1) * limit;

    const usersMap = await this.gUserService.getTenantUsers(
      tenantId,
      this.userRepo.dbClient,
      this.redisService,
      { limit: 250 },
    );

    let items = Array.from(usersMap.values());

    if (query.status) {
      items = items.filter((u) => u.status === query.status);
    }

    if (query.search?.trim()) {
      const term = query.search.trim().toLowerCase();
      items = items.filter(
        (u) =>
          u.firstName.toLowerCase().includes(term) ||
          u.lastName.toLowerCase().includes(term) ||
          (u.emailAddress?.toLowerCase().includes(term) ?? false),
      );
    }

    const total = items.length;
    const paginatedUsers = items.slice(offset, offset + limit);

    return {
      data: paginatedUsers.map((user) => {
        const {
          id,
          firstName,
          lastName,
          emailAddress,
          status,
          roleId,
          createdBy,
          otherNames,
          createdAt,
        } = user;
        return {
          id,
          firstName,
          lastName,
          otherNames,
          emailAddress,
          status,
          roleId,
          createdBy: this.gUserService.toActorSummary(createdBy, usersMap),
          createdAt,
        };
      }),
      meta: calculatePaginationMeta(total, page, limit),
    };
  }

  async findUserById(id: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;

    const usersMap = await this.gUserService.getTenantUsers(
      tenantId,
      this.userRepo.dbClient,
      this.redisService,
      { limit: 250 },
    );

    let foundUser = usersMap.get(id) ?? null;

    if (!foundUser)
      foundUser = await this.gUserService.getTenantUserById(
        tenantId,
        id,
        this.userRepo.dbClient,
        this.redisService,
      );

    if (!foundUser) {
      this.throwClientError({
        message: `user ${id} not found`,
        code: 'FUID001',
        details: { userId: id },
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    const rolesMap = await this.gRoleService.getTenantRoles(
      tenantId,
      this.userRepo.dbClient,
      this.redisService,
    );

    return {
      id: foundUser.id,
      status: foundUser.status,
      emailAddress: foundUser.emailAddress,
      otherNames: foundUser.otherNames || '',
      firstName: foundUser.firstName,
      lastName: foundUser.lastName,
      role: this.gRoleService.toRoleSummary(foundUser.roleId, rolesMap),
      createdBy: this.gUserService.toActorSummary(
        foundUser.createdBy,
        usersMap,
      ),
      approvedBy: this.gUserService.toActorSummary(
        foundUser.approvedBy,
        usersMap,
      ),
      createdAt: foundUser.createdAt,
    };
  }

  async deleteUser(id: string, user: PortalReqUser) {
    const tenantId = user.tenantId!;
    const now = new Date();

    const existing = await this.userRepo.findOne({
      where: and(
        eq(Users.id, id),
        eq(Users.tenantId, tenantId),
        isNull(Users.deletedAt),
      ),
      selectFn(table) {
        return { emailAddress: table.emailAddress };
      },
    });

    if (!existing) {
      this.throwClientError({
        message: `user ${id} not found`,
        code: 'DEU001',
        details: { userId: id },
        httpStatus: HttpStatus.NOT_FOUND,
      });
    }

    const deletedEmail = existing.emailAddress
      ? existing.emailAddress.startsWith(`DEL_${id}_`)
        ? existing.emailAddress
        : `DEL_${id}_${existing.emailAddress}`
      : null;

    await this.userRepo.update(
      and(
        eq(Users.id, id),
        eq(Users.tenantId, tenantId),
        isNull(Users.deletedAt),
      )!,
      {
        status: UserStatus.Inactive,
        ...(deletedEmail ? { emailAddress: deletedEmail } : {}),
        deletedAt: now,
      },
    );

    await this.gUserService.updateTenantUserCache(
      tenantId,
      this.userRepo.dbClient,
      this.redisService,
    );

    return { message: 'User profile deleted' };
  }

  /**
   * helper to handle token generation, link creation, and background job dispatch with a jobId lock.
   */
  private async processAndDispatchInvite(params: {
    userId: string;
    emailAddress: string;
    firstName: string;
    roleId: string;
    adminUser: PortalReqUser;
    isResend?: boolean;
  }) {
    const { userId, emailAddress, firstName, roleId, adminUser, isResend } =
      params;

    // fetch admin details and tenant name in a single query...
    const adminWithTenant = await this.userRepo.findOne({
      where: eq(Users.id, adminUser.sub),
      selectFn: (users) => ({
        firstName: users.firstName,
        lastName: users.lastName,
        tenantName: Businesses.name,
      }),
      joinFn: (query) =>
        query.innerJoin(Businesses, eq(Users.tenantId, Businesses.id)),
    });

    const adminFullName = adminWithTenant
      ? `${adminWithTenant.firstName} ${adminWithTenant.lastName}`
      : 'An administrator';
    const organizationName = adminWithTenant?.tenantName || 'Nue CBA';

    // invalidate any old unused invite tokens for this user...
    await this.tokenService.deleteTokensByUser(userId, [TokenType.Invite]);

    // generate temporary invitation token (48h expiry)...
    const tokenExpiryTime = '48h';
    const invitationToken = await this.tokenService.createToken({
      userId,
      type: TokenType.Invite,
      expiresIn: tokenExpiryTime,
      metadata: { tenantId: adminUser.tenantId, roleId },
    });

    const setupLink = this.setUpAccountLink(invitationToken);

    // format expiration time for the email template...
    const expiryMs = ms(tokenExpiryTime);
    const expiryTime = momenttz(Date.now() + expiryMs)
      .tz('Africa/Lagos')
      .format('MMMM DD, YYYY [at] hh:mm A');

    // Using a deterministic jobId prevents duplicate emails if clicked rapidly or retried
    // getCacheTimeBucket prevent deduplication over a time window (e.g., prevent spamming within 5 mins):
    const jobId = `invite:${emailAddress}:${getCacheTimeBucket()}`;

    await this.backgroundProcess.dispatchEmail(
      EmailWorkerJobEnum.InviteUserEmailNotification,
      {
        emailAddress,
        firstName,
        organizationName,
        invitedBy: adminFullName,
        setupLink,
        validityTime: expiryTime,
      },
      {
        jobId,
        removeOnComplete: true,
      },
    );

    return {
      message: isResend
        ? 'Invitation resent successfully'
        : 'Invite sent successfully',
    };
  }

  async resetUserOtp(userId: string, adminUser: PortalReqUser) {
    if (userId === adminUser.sub) {
      this.throwClientError({
        message: 'Unable to perform action on self',
        code: 'UR001',
      });
    }

    // verify target user belongs to the same tenant and exists...
    const user = await this.userRepo.findOne({
      selectFn: (record) => ({
        id: record.id,
        firstName: record.firstName,
        emailAddress: record.emailAddress,
      }),
      where: and(
        eq(Users.id, userId),
        eq(Users.tenantId, adminUser.tenantId!),
        isNull(Users.deletedAt),
      ),
    });

    if (!user) {
      this.throwClientError({
        message: 'User not found or unauthorized',
        code: 'UR002',
        details: { userId },
      });
    }

    // clear otpKey and disable OTP flag...
    await this.userRepo.update(eq(Users.id, user.id), {
      secretKey: null,
      isOtpEnabled: false,
    });

    // create a temporary token for OTP reset (ensure TokenType.OtpReset exists in your enums)...
    const generated = await this.generateTotpSecret(user.emailAddress);

    const tokenExpiryTime = 24 * 60 * 60 * 1000; // 24hrs in ms

    // invalidate any old unused invite tokens for this user...
    await this.tokenService.deleteTokensByUser(user.id, [TokenType.OtpReset]);

    const resetToken = await this.tokenService.createToken({
      userId: user.id,
      type: TokenType.OtpReset,
      expiresIn: tokenExpiryTime,
      metadata: {
        temporaryOtpSecret: generated.secret,
        temporaryQrCodeUrl: generated.qrCodeUrl,
      } satisfies OtpTokenMetadata,
    });

    // send email with reset/setup link...
    const setupUrl = this.setUpAccountLink(resetToken);
    const expiryTime = momenttz(momenttz.now() + tokenExpiryTime)
      .tz('Africa/Lagos')
      .format('MMMM DD, YYYY hh:mm A');

    await this.backgroundProcess.dispatchEmail(
      EmailWorkerJobEnum.SendGeneralNotification,
      {
        emailAddress: user.emailAddress!,
        subject: 'Reset Authenticator OTP - Nue CBA',
        data: {
          firstName: user.firstName,
          body: EmailTemplates.ResetOtpTemp({ setupUrl, expiryTime }),
        },
      },
    );
    // await this.emailService.sendOtpResetEmail(user.emailAddress, setupUrl, expiryTime);

    return {
      message:
        'User OTP has been successfully reset. Setup instructions sent via email.',
    };
  }

  async blockUser(userId: string, adminUser: PortalReqUser) {
    if (userId === adminUser.sub) {
      this.throwClientError({
        message: 'Unable to perform action on self',
        code: 'BU001',
        httpStatus: HttpStatus.CONFLICT,
      });
    }

    // verify target user belongs to the same tenant and exists...
    const user = await this.userRepo.findOne({
      selectFn: (record) => ({
        id: record.id,
        status: record.status,
      }),
      where: and(
        eq(Users.id, userId),
        eq(Users.tenantId, adminUser.tenantId!),
        isNull(Users.deletedAt),
      ),
    });

    if (!user) {
      this.throwClientError({
        message: 'User not found or unauthorized',
        code: 'BU002',
        details: { userId },
      });
    }

    const message = 'User account blocked successfully.';
    if (user.status === UserStatus.Blocked) {
      return { message };
    }

    if (user.status !== UserStatus.Active) {
      this.throwClientError({
        message: 'Invalid user account. Cannot perform action for this user',
        code: 'BU003',
      });
    }

    // block user's account...
    await this.userRepo.update(eq(Users.id, user.id), {
      status: UserStatus.Blocked,
    });

    return {
      message,
    };
  }

  async unblockUser(userId: string, adminUser: PortalReqUser) {
    if (userId === adminUser.sub) {
      this.throwClientError({
        message: 'Unable to perform action on self',
        code: 'UBU01',
      });
    }

    // verify target user belongs to the same tenant and exists...
    const user = await this.userRepo.findOne({
      selectFn: (record) => ({
        id: record.id,
        status: record.status,
      }),
      where: and(
        eq(Users.id, userId),
        eq(Users.tenantId, adminUser.tenantId!),
        isNull(Users.deletedAt),
      ),
    });

    if (!user) {
      this.throwClientError({
        message: 'User not found or unauthorized',
        code: 'UBU02',
        details: { userId },
      });
    }

    const message = 'User account activated successfully.';
    if (user.status === UserStatus.Active) {
      return { message };
    }

    if (user.status !== UserStatus.Blocked) {
      this.throwClientError({
        message: 'Invalid user account. Cannot perform action for this user',
        code: 'BU003',
      });
    }

    // activate user's account...
    await this.userRepo.update(eq(Users.id, user.id), {
      status: UserStatus.Active,
    });

    return {
      message,
    };
  }

  async assignUserOffices(
    payload: { userId: string; officeIds: number[] },
    adminUser: PortalReqUser,
  ) {
    const tenantId = adminUser.tenantId!;
    const uniqueOfficeIds = Array.from(new Set(payload?.officeIds));

    if (!payload.userId) {
      this.throwClientError({
        message: 'Please provide user id',
        code: 'AUO001',
        details: { userId: payload.userId },
      });
    }

    if (uniqueOfficeIds.length === 0) {
      this.throwClientError({
        message: 'Please provide office IDs to assign user',
        code: 'AUO002',
        details: { officeIds: payload.officeIds },
      });
    }

    // validate that admin user has access to office to assign users to...
    await this.gOfficeService.assertUserCanManageOffices(
      {
        tenantId,
        userId: adminUser.sub,
        targetOfficeIds: uniqueOfficeIds,
      },
      this.db,
    );

    await this.userOfficeService.assignUserOffices(payload, adminUser);

    return { message: 'User assigned to office(s) successfully' };
  }

  async unassignUserOffice(
    payload: { userId: string; officeId: number },
    adminUser: PortalReqUser,
  ) {
    const tenantId = adminUser.tenantId!;

    if (!payload.userId) {
      this.throwClientError({
        message: 'Please provide user id',
        code: 'UAUO01',
        details: { userId: payload.userId },
      });
    }

    if (!payload.officeId) {
      this.throwClientError({
        message: 'Please provide office id to unassign user',
        code: 'UAUO02',
        details: { officeId: payload.officeId },
      });
    }

    // validate that admin user has access to office to unassign users...
    await this.gOfficeService.assertUserCanManageOffices(
      {
        tenantId,
        userId: adminUser.sub,
        targetOfficeIds: [payload.officeId],
      },
      this.db,
    );

    await this.userOfficeService.unassignUserOffice(payload, adminUser);

    return { message: 'User usassigned to office successfully' };
  }

  async getUserOffices(targetUserId: string, currentUser: PortalReqUser) {
    const tenantId = currentUser.tenantId!;

    const [assignments, officesMap] = await Promise.all([
      this.db
        .select({
          userId: UserOffices.userId,
          officeId: UserOffices.officeId,
          createdAt: UserOffices.createdAt,
          updatedAt: UserOffices.updatedAt,
        })
        .from(UserOffices)
        .where(
          and(
            eq(UserOffices.tenantId, tenantId),
            eq(UserOffices.userId, targetUserId),
            isNull(UserOffices.deletedAt),
          ),
        ),
      this.gOfficeService.getTenantOffices(
        tenantId,
        this.db,
        this.redisService,
      ),
    ]);

    return assignments.map((item) => ({
      officeId: item.officeId,
      officeName: this.gOfficeService.resolveOfficeName(
        item.officeId,
        officesMap,
      ),
    }));
  }

  setUpAccountLink(token: string) {
    return `${configuration().frontendDomain}/setup-account?token=${token}`;
  }
}
