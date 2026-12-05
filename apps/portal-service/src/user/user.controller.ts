import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';

import { Resources } from '@libs/database';
import { ParseNumStr, ParseUUID, type PortalReqUser } from '@libs/common';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { AssignUserOfficesDto, GetAllUsersDto, InviteUserDto } from './dto';
import { UserService } from './user.service';

@Controller('users')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get('me')
  async getCurrentUser(@GetUser() user: PortalReqUser) {
    return this.userService.getCurrentUser(user);
  }

  @Get()
  @Authorize(Resources.Team, 'view')
  async getAllUsers(
    @Query() query: GetAllUsersDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.findAllUsers(query, user);
  }

  @Get(':userId')
  @Authorize(Resources.Team, 'view')
  async getSingleUsers(
    @Param('userId', ParseUUID) userId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.findUserById(userId, user);
  }

  @Post('invite')
  @Authorize(Resources.Team, 'create')
  async inviteTeamMember(
    @Body() dto: InviteUserDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.inviteTeamMember(dto, user);
  }

  @Post(':userId/resend-invite')
  @Authorize(Resources.Team, 'create')
  async resendInvite(
    @Param('userId', ParseUUID) userId: string,
    @GetUser() adminUser: PortalReqUser,
  ) {
    return this.userService.resendInviteMember(userId, adminUser);
  }

  @Post(':userId/reset-otp')
  @Authorize(Resources.Team, 'edit')
  async resetUserOtp(
    @Param('userId', ParseUUID) userId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.resetUserOtp(userId, user);
  }

  @Post(':userId/block')
  @Authorize(Resources.Team, 'deactivate')
  async blockUserAccount(
    @Param('userId', ParseUUID) userId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.blockUser(userId, user);
  }

  @Post(':userId/unblock')
  @Authorize(Resources.Team, 'deactivate')
  async unblockUserAccount(
    @Param('userId', ParseUUID) userId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.unblockUser(userId, user);
  }

  // @Post(':userId/delete')
  // @Authorize(Resources.Team, 'deactivate')
  // async deleteUser(
  //   @Param('userId', ParseUUID) userId: string,
  //   @GetUser() user: PortalReqUser,
  // ) {
  //   return this.userService.deleteUser(userId, user);
  // }

  @Post('offices')
  async getCurrentUserOffices(@GetUser() user: PortalReqUser) {
    return this.userService.getUserOffices(user.sub, user);
  }

  @Post(':userId/offices')
  @Authorize(Resources.Team, 'view')
  async getUserOffices(
    @Param('userId', ParseUUID) targetUserId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.getUserOffices(targetUserId, user);
  }

  @Post(':userId/offices')
  @Authorize(Resources.Team, 'edit')
  async assignUserOffices(
    @Param('userId', ParseUUID) userId: string,
    @Body() dto: AssignUserOfficesDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.assignUserOffices(
      {
        userId,
        officeIds: dto.officeIds,
      },
      user,
    );
  }

  @Post(':userId/offices/:officeId/unassign')
  @Authorize(Resources.Team, 'edit')
  async unassignUserOffice(
    @Param('userId', ParseUUID) userId: string,
    @Param('officeId', ParseNumStr) officeId: number,
    @GetUser() user: PortalReqUser,
  ) {
    return this.userService.unassignUserOffice(
      {
        userId,
        officeId,
      },
      user,
    );
  }
}
