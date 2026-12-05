import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import type { Response } from 'express';

import { Environment, type PortalReqUser } from '@libs/common';

import { GetUser, Public } from '../common/decorators';
import { configuration } from '../config';
import { AuthService } from './auth.service';
import {
  CompleteSetupDto,
  ForgotPasswordDto,
  LoginDto,
  ResetPasswordDto,
  SwitchOfficeDto,
} from './dto';
import { CookieGuard } from './guards';

@Controller('auth')
@Public()
@Throttle({
  default: {
    limit: configuration().nodeEnv === Environment.Production ? 3 : 8,
    ttl: 3 * 1000,
  },
})
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @HttpCode(HttpStatus.OK)
  @Post('login')
  loginUser(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.authService.loginUser(dto, response);
  }

  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  @Throttle({
    default: {
      limit: configuration().nodeEnv === Environment.Production ? 1 : 8,
      ttl: 5 * 60 * 1000,
    },
  })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @HttpCode(HttpStatus.OK)
  @Post('verify-setup-token')
  verifySetupOrResetToken(@Query('token') token: string) {
    return this.authService.verifySetup(token);
  }

  @HttpCode(HttpStatus.OK)
  @Post('complete-setup')
  completeUserSetup(
    @Query('token') token: string,
    @Body() dto: CompleteSetupDto,
  ) {
    return this.authService.completeUserSetup(token, dto);
  }

  @Post('switch-office')
  @UseGuards(CookieGuard)
  async switchOffice(
    @Body() dto: SwitchOfficeDto,
    @GetUser() user: PortalReqUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authService.switchOffice({ dto, user, res });
  }

  @HttpCode(HttpStatus.OK)
  @Get('logout')
  logoutUser(
    @GetUser() user: PortalReqUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.authService.logOut(user, response);
  }
}
