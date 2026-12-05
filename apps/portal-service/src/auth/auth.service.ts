import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { and, eq, isNull } from 'drizzle-orm';
import { Response } from 'express';
import momenttz from 'moment-timezone';
import ms, { StringValue } from 'ms';

import {
  OtpTokenMetadata,
  RedisService,
  TokenType,
  UserOffices,
  UserRepository,
  Users,
  UserStatus,
  UserType,
} from '@libs/database';
import { TokenSessionService } from '@libs/token';
import { PortalReqUser, randomHash } from '@libs/common';
import { GOfficeService } from '@libs/modules';
import {
  BackgroundProcess,
  EmailWorkerJobEnum,
} from '@libs/background-process';
import { EmailTemplates } from '@libs/email';

import { ClientException } from '../common/exceptions';
import { hashData, verifyHashData } from '../common/utils';
import { configuration } from '../config';
import { UserService } from '../user/user.service';
import {
  CompleteSetupDto,
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SwitchOfficeDto,
} from './dto';

@Injectable()
export class AuthService {
  private logger = new Logger(AuthService.name);
  private readonly FORGOT_PASSWORD_KEY = 'forgot_password';
  private readonly INVALID_PASSWORD_RETRY_LIMIT = 3;
  private readonly RETRY_CACHE_EXPIRY = 2 * 60 * 60; // 2hr

  private readonly LOGIN_KEY = 'LOGIN_'; //lotp = login otp
  private readonly LOGIN_EXPIRY = 5 * 60;

  constructor(
    private readonly userRepo: UserRepository,
    private readonly userService: UserService,
    private readonly redisService: RedisService,
    private readonly jwtService: JwtService,
    private readonly tokenService: TokenSessionService,
    private readonly backgroundProcess: BackgroundProcess,
    private readonly gOfficeService: GOfficeService,
  ) {}

  private get db() {
    return this.userRepo.dbClient;
  }

  private throwClientError(data: {
    message: string;
    code?: string;
    details?: Record<string, unknown>;
    httpStatus?: HttpStatus;
  }): never {
    throw new ClientException(
      data.message,
      data.code ?? 'AHS',
      data.details,
      data.httpStatus ?? HttpStatus.BAD_REQUEST,
    );
  }

  async loginUser(
    { emailAddress, otp = '', password = '', rememberMe = false }: LoginDto,
    res: Response,
  ) {
    const userRole = await this.userRepo.findOneWithRole(
      and(
        eq(Users.emailAddress, emailAddress),
        eq(Users.type, UserType.Human),
        eq(Users.deletedAt, isNull(Users.deletedAt)),
      ),
    );

    if (!userRole)
      this.throwClientError({
        message: 'Invalid Credentials',
        code: 'LU000',

        httpStatus: HttpStatus.UNAUTHORIZED,
      });

    const role = userRole.role;

    if (!userRole.otpKey || !userRole.hashedPassword) {
      // TODO: Send Email
      this.throwClientError({
        message:
          'Account setup incomplete. Please check your email to set up your password and OTP.',
        code: 'LU_SETUP_REQUIRED',
        details: {
          setUpPassword: !userRole.hashedPassword,
          setUpOtp: !userRole.otpKey,
        },
        httpStatus: HttpStatus.UNAUTHORIZED,
      });
    }

    if (userRole.status !== UserStatus.Active)
      this.throwClientError({
        message: 'User status is not active',
        code: 'LU001',
        httpStatus: HttpStatus.UNAUTHORIZED,
      });

    if (!role || !role?.permissions)
      this.throwClientError({
        message: 'Invalid user role',
        code: 'LU002',

        httpStatus: HttpStatus.UNAUTHORIZED,
      });

    const cacheKey = `${this.LOGIN_KEY}_${emailAddress}`;

    const reqUser: PortalReqUser = {
      sub: userRole.id,
      status: userRole.status,
      emailAddress: userRole.emailAddress,
      role,
      tenantId: userRole.tenantId,
      officeId: userRole.officeId,
      jti: null,
    };

    // check if otp is stored...
    const verifiedUserPwd = await this.redisService.get(cacheKey);
    const loginExpirySeconds = this.LOGIN_EXPIRY; // 5 mins

    if (!verifiedUserPwd) {
      if (otp)
        this.throwClientError({ message: 'Invalid Request', code: 'LU003' });

      const isCorrectPassword = await verifyHashData(
        userRole.hashedPassword,
        password,
      );

      if (!isCorrectPassword) {
        // send login failed email in bkg...
        await this.backgroundProcess.dispatchEmail(
          EmailWorkerJobEnum.SendLoginNotification,
          {
            emailAddress: userRole.emailAddress!,
            name: userRole.firstName,
            type: 'failed_login',
          },
        );

        const RETRY_CACHE_KEY_PREFIX = 'password_retry_';
        const retryTimes =
          (await this.redisService.get(
            `${RETRY_CACHE_KEY_PREFIX}_${userRole.id}`,
          )) || '1';

        let retryCount = Number(retryTimes);
        const retryLeft = this.INVALID_PASSWORD_RETRY_LIMIT - retryCount;

        // check how many times its been retried...
        // If retry times exceeds limit (key: [number] ---> INVALID_PASSWORD_RETRY_LIMIT), lock account...
        if (retryCount >= this.INVALID_PASSWORD_RETRY_LIMIT) {
          await this.userRepo.update(eq(Users.id, userRole.id), {
            status: UserStatus.Locked,
          });

          this.throwClientError({
            message: 'User account blocked, please contact support',
            code: 'LUOO4',
          });
        }

        retryCount++;

        // store retrial times in Redis with expiry of 2 hour for the userRole...
        await this.redisService.setEx(
          `${RETRY_CACHE_KEY_PREFIX}_${userRole.id}`,
          this.RETRY_CACHE_EXPIRY,
          String(retryCount),
        );

        const error =
          retryLeft === 1
            ? 'User account will be locked on next failed attempt. Kindly reset your password'
            : `User account will be locked after ${retryLeft} failed attempts`;

        this.throwClientError({ message: error });
      }

      // passsword is correct, provide OTP...
      await this.redisService.setEx(cacheKey, loginExpirySeconds, 'yes');

      this.throwClientError({
        message: 'Please provide OTP',
        code: 'LU006',
        details: {
          otpRequested: true,
        },
      });
    } else {
      // OTP is passed in the body dto...
      if (!otp)
        this.throwClientError({
          message: 'Please provide OTP',
          code: 'LU007',
          details: {
            otpRequested: true,
          },
        });

      await this.userService.validateTotp({
        emailAddress,
        otpSecret: userRole.otpKey,
        token: otp,
      });

      // delete otp code...
      await this.redisService.delete(cacheKey);

      // attach cookies to response...
      await this.attachCookiesToResponse({ res, user: reqUser, rememberMe });

      // send login success email in bkg...
      await this.backgroundProcess.dispatchEmail(
        EmailWorkerJobEnum.SendLoginNotification,
        {
          emailAddress: userRole.emailAddress!,
          name: userRole.firstName,
          type: 'login',
        },
      );

      return {
        message: 'User logged in successfully',
        data: {
          user: {
            id: userRole.id,
            status: userRole.status,
            firstName: userRole.firstName,
            lastName: userRole.lastName,
            ...(userRole.middleName && { middleName: userRole.middleName }),
            emailAddress: userRole.emailAddress,
            role: {
              id: role.id,
              name: role.name,
              permissions: role.permissions,
            },
          },
        },
      };
    }
  }

  async forgotPassword({ emailAddress }: ForgotPasswordDto) {
    const user = await this.userRepo.findOne({
      selectFn: (record) => ({
        id: record.id,
        status: record.status,
        firstName: record.firstName,
      }),
      where: eq(Users.emailAddress, emailAddress),
    });

    if (user) {
      if (
        user.status === UserStatus.Blocked ||
        user.status === UserStatus.Inactive
      ) {
        this.throwClientError({ message: 'Please contact support.' });
      }

      // invalidate any old unused invite tokens for this user...
      await this.tokenService.deleteTokensByUser(user.id, [
        TokenType.PasswordReset,
      ]);

      const tokenExpiryTime = 10 * 60 * 1000; // 10 minutes in ms
      const token = await this.tokenService.createToken({
        userId: user.id,
        type: TokenType.PasswordReset,
        expiresIn: tokenExpiryTime,
      });

      const resetURL = this.resetPasswordLink(token);
      const expiryTime = momenttz(momenttz.now() + tokenExpiryTime)
        .tz('Africa/Lagos')
        .format('MMMM DD, YYYY hh:mm A');

      await this.backgroundProcess.dispatchEmail(
        EmailWorkerJobEnum.SendGeneralNotification,
        {
          emailAddress,
          subject: 'Reset Your Nue CBA Password',
          data: {
            firstName: user.firstName || 'there',
            body: EmailTemplates.ResetPasswordTemp({ expiryTime, resetURL }),
          },
        },
        {
          jobId: `password_reset_${emailAddress}_${token}_${Date.now()}`,
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    }

    return {
      message: 'Please check your email inbox for a reset password link',
    };
  }

  resetPasswordLink(token: string) {
    return `${configuration().frontendDomain}/reset-password?token=${token}`;
  }

  async resetPassword(dto: ResetPasswordDto) {
    // ensure passwords matches...
    if (dto.password !== dto.confirmPassword) {
      this.throwClientError({
        message: 'Passwords do not match',
        code: 'RP000',
      });
    }

    // verify & delete token from db ...
    const tokenRecord = await this.tokenService.consumeToken(dto.token, [
      TokenType.PasswordReset,
    ]);

    if (!tokenRecord || tokenRecord.type !== TokenType.PasswordReset) {
      this.throwClientError({
        message: 'Invalid or expired password reset link',
        code: 'RP001',
      });
    }

    // fetch user and verify they are strictly Active...
    const user = await this.userRepo.findOne({
      selectFn: (record) => ({ id: record.id, status: record.status }),
      where: eq(Users.id, tokenRecord.userId),
    });

    if (!user || user.status !== UserStatus.Active) {
      this.throwClientError({
        message: 'Action not allowed. User must be active.',
        code: 'RP002',
      });
    }

    // hash new password and update...
    const hashedPassword = await hashData(dto.password);
    await this.userRepo.update(eq(Users.id, user.id), {
      hashedPassword,
    });

    // revoke active sessions...
    await this.tokenService.revokeSession(user.id);

    return {
      message:
        'Password has been successfully reset. Please log in with your new password.',
    };
  }

  async verifySetup(token: string) {
    const tokenRecord = await this.tokenService.verifyToken(token, [
      TokenType.Invite,
      TokenType.OtpReset,
    ]);

    if (!tokenRecord) {
      this.throwClientError({
        message: 'Invalid or expired token',
        code: 'VS001',
      });
    }

    const user = await this.userRepo.findOne({
      selectFn: (record) => ({
        id: record.id,
        status: record.status,
        emailAddress: record.emailAddress,
        hashedPassword: record.hashedPassword,
        otpKey: record.secretKey,
        isOtpEnabled: record.isOtpEnabled,
      }),
      where: eq(Users.id, tokenRecord.userId),
    });

    if (!user || user.status === UserStatus.Blocked) {
      this.throwClientError({ message: 'Invalid Credentials', code: 'VS002' });
    }

    const setUpPassword = !user.hashedPassword;
    const setUpOtp = !user.otpKey;

    let qrData: null | { qrCodeUrl: string } = null;

    if (setUpOtp) {
      let secret = tokenRecord.metadata?.temporaryOtpSecret;
      let qrCodeUrl = tokenRecord.metadata?.temporaryQrCodeUrl;

      // if secret doesn't exist in metadata yet, generate it once and cache it...
      if (!secret || !qrCodeUrl) {
        const generated = await this.userService.generateTotpSecret(
          user.emailAddress,
        );
        secret = generated.secret;
        qrCodeUrl = generated.qrCodeUrl;

        await this.tokenService.updateMetadata<OtpTokenMetadata>(token, {
          ...tokenRecord.metadata,
          temporaryOtpSecret: secret,
          temporaryQrCodeUrl: qrCodeUrl,
        });
      }

      qrData = { qrCodeUrl };
    }

    return {
      message: 'Token verified successfully',
      data: {
        emailAddress: user.emailAddress,
        setUpPassword,
        setUpOtp,
        qrData,
      },
    };
  }

  async completeUserSetup(token: string, dto: CompleteSetupDto) {
    const tokenRecord = await this.tokenService.verifyToken(token, [
      TokenType.Invite,
      TokenType.OtpReset,
    ]);

    if (!tokenRecord) {
      this.throwClientError({
        message: 'Invalid or expired token',
        code: 'CS001',
      });
    }

    const user = await this.userRepo.findOne({
      where: eq(Users.id, tokenRecord.userId),
    });

    if (!user) {
      this.throwClientError({ message: 'Invalid Credentials', code: 'CS002' });
    }

    const updatePayload: Partial<typeof Users.$inferInsert> = {
      status: UserStatus.Active,
    };

    // handle password setup if missing...
    if (!user.hashedPassword) {
      if (!dto.password) {
        this.throwClientError({
          message: 'Password is required',
          code: 'CS003',
        });
      }

      updatePayload.hashedPassword = await hashData(dto.password);
    }

    // handle OTP setup if missing (new user invite or admin OTP reset)...
    if (!user.secretKey) {
      if (!dto.otp) {
        this.throwClientError({
          message: 'OTP code is required',
          code: 'CS004',
        });
      }

      const cachedSecret = tokenRecord.metadata?.temporaryOtpSecret;
      if (!cachedSecret) {
        this.throwClientError({
          message: 'OTP session expired, please restart setup',
          code: 'CS005',
        });
      }

      const isValid = this.userService.verifyTotp({
        otpSecret: cachedSecret,
        token: dto.otp,
      });

      if (!isValid) {
        this.throwClientError({
          message: 'Invalid verification code from authenticator app',
          code: 'CS006',
        });
      }

      updatePayload.secretKey = cachedSecret;
      // safely update the flag upon successful scan/verification...
      updatePayload.isOtpEnabled = true;
    }

    // update user record in database...
    await this.userRepo.update(eq(Users.id, user.id), updatePayload);

    // delete token directly...
    await this.tokenService.deleteToken(token, [
      TokenType.Invite,
      TokenType.OtpReset,
    ]);

    return {
      message: 'Account setup successfully completed. You can now log in.',
    };
  }

  async switchOffice({
    dto,
    user,
    res,
  }: {
    dto: SwitchOfficeDto;
    user: PortalReqUser;
    res: Response;
  }) {
    const tenantId = user.tenantId!;
    const nextOfficeId = dto.officeId ?? null;

    // fetch current persisted user record to check actual Users.officeId...
    const dbUser = await this.userRepo.findOne({
      where: eq(Users.id, user.sub),
      selectFn: (table) => ({
        id: table.id,
        tenantId: table.tenantId,
        officeId: table.tenantId,
      }),
    });

    if (!dbUser || dbUser.tenantId !== tenantId) {
      this.throwClientError({
        message: 'Invalid Credentials',
        code: 'SWO001',
        httpStatus: HttpStatus.UNAUTHORIZED,
      });
    }

    // switching to "All Branches" (null) is only allowed if persisted Users.officeId is null...
    if (nextOfficeId === null && dbUser.officeId != null) {
      this.throwClientError({
        message:
          'Cannot switch to All Branches when user is assigned to a specific office',
        code: 'SWO003',
        details: { currentOfficeId: dbUser.officeId },
        httpStatus: HttpStatus.FORBIDDEN,
      });
    }

    const officesMap = await this.gOfficeService.getTenantOffices(
      tenantId,
      this.db,
      this.redisService,
    );

    if (nextOfficeId !== null) {
      const targetOffice = officesMap.get(nextOfficeId);

      if (!targetOffice) {
        this.throwClientError({
          message: `Office ${nextOfficeId} not found`,
          code: 'SWO001',
          details: { officeId: nextOfficeId },
          httpStatus: HttpStatus.NOT_FOUND,
        });
      }

      const [assigned] = await this.db
        .select({ officeId: UserOffices.officeId })
        .from(UserOffices)
        .where(
          and(
            eq(UserOffices.tenantId, tenantId),
            eq(UserOffices.userId, user.sub),
            eq(UserOffices.officeId, nextOfficeId),
            isNull(UserOffices.deletedAt),
          ),
        )
        .limit(1);

      if (!assigned) {
        this.throwClientError({
          message: `You do not have active access to office ${nextOfficeId}`,
          code: 'AHS003',
          details: { officeId: nextOfficeId },
          httpStatus: HttpStatus.FORBIDDEN,
        });
      }
    }

    const existingSession = user.jti
      ? await this.tokenService.verifyToken(user.jti, [TokenType.Session])
      : null;

    const rememberMe = Boolean(existingSession?.metadata?.rememberMe);

    if (user.jti) {
      await this.tokenService.deleteToken(user.jti, [TokenType.Session]);
    }

    const updatedUser: PortalReqUser = {
      ...user,
      firstName: user.firstName ?? existingSession?.metadata?.firstName,
      lastName: user.lastName ?? existingSession?.metadata?.lastName,
      middleName: user.middleName ?? existingSession?.metadata?.middleName,
      officeId: nextOfficeId,
    };

    await this.attachCookiesToResponse({
      res,
      user: updatedUser,
      rememberMe,
    });

    return {
      officeId: nextOfficeId,
      officeName: this.gOfficeService.resolveOfficeName(
        nextOfficeId,
        officesMap,
      ),
    };
  }

  async attachCookiesToResponse({
    res,
    user,
    rememberMe = false,
  }: {
    res: Response;
    user: PortalReqUser;
    rememberMe: boolean;
  }): Promise<void> {
    const config = configuration();

    const accessTokenExpiry = config.accessTokenExpiry as StringValue;

    const refreshTokenExpiry: StringValue = rememberMe
      ? config.rememberMeTokenExpiry
      : config.refreshTokenExpiry;

    // Use ms() to convert expiry string to milliseconds, then divide by 1000 for seconds TTL...
    const sessionTTL = Math.floor(ms(refreshTokenExpiry) / 1000);

    // store session in MongoDB...
    const jti = await this.tokenService.createToken({
      userId: user.sub,
      type: TokenType.Session,
      expiresIn: refreshTokenExpiry,
      metadata: {
        rememberMe,
        emailAddress: user.emailAddress,
        firstName: user.firstName || null,
        lastName: user.lastName || null,
        middleName: user.middleName || null,
        status: user.status,
        role: user.role,
        officeId: user.officeId,
        tenantId: user.tenantId,
      },
      customToken: randomHash(40),
    });

    const payload: Omit<PortalReqUser, 'otpKey'> = {
      sub: user.sub,
      status: user.status,
      emailAddress: user.emailAddress,
      tenantId: user.tenantId,
      officeId: user.officeId,
      role: user.role,
      jti,
    };

    const [accessTokenJWT, refreshTokenJWT] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: config.accessTokenSecret,
        expiresIn: accessTokenExpiry,
        algorithm: 'HS256',
      }),

      this.jwtService.signAsync(payload, {
        secret: config.refreshTokenSecret,
        expiresIn: refreshTokenExpiry,
        algorithm: 'HS256',
      }),
    ]);

    const secure = config.secureCookies;
    const sameSite = config.sameSite;

    res.cookie('accessToken', accessTokenJWT, {
      httpOnly: true,
      secure,
      signed: true,
      sameSite,
      maxAge: ms(accessTokenExpiry),
    });

    res.cookie('refreshToken', refreshTokenJWT, {
      httpOnly: true,
      secure,
      signed: true,
      sameSite,
      maxAge: sessionTTL * 1000,
    });
  }

  async logOut(user: PortalReqUser | null, res: Response) {
    if (user && user.jti) {
      await this.tokenService.revokeSession(user.jti);
    }

    const config = configuration();

    const secure = config.secureCookies;
    const sameSite = config.sameSite;

    res.cookie('accessToken', 'logout', {
      httpOnly: true,
      secure,
      signed: true,
      sameSite,
      maxAge: 0,
    });

    res.cookie('refreshToken', 'logount', {
      httpOnly: true,
      secure,
      signed: true,
      sameSite,
      maxAge: 0,
    });

    return { message: 'Logged out sucessfully' };
  }
}
