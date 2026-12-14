import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { Resources } from '@libs/database';
import { ParseUUID, RequestPath, type PortalReqUser } from '@libs/common';
import {
  AddCustomerLoopEntryDto,
  CreateCustomerDto,
  GetCustomersQueryDto,
  UpdateCustomerDto,
} from '@libs/common/dto';
import { IdempotencyKey } from '@libs/idempotency';

import { Authorize } from '../auth/decorator';
import { GetUser } from '../common/decorators';
import { CustomerService } from './customer.service';

@Controller('customers')
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Authorize(Resources.Customer, 'view')
  @Get()
  getCustomers(
    @Query() query: GetCustomersQueryDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.customerService.getCustomers(query, user);
  }

  @Authorize(Resources.Customer, 'create')
  @Post()
  createCustomer(
    @Body() dto: CreateCustomerDto,
    @GetUser() user: PortalReqUser,
    @RequestPath() requestPath: string,
    @IdempotencyKey() idempotencyKey?: string,
  ) {
    return this.customerService.createCustomer({
      dto,
      user,
      requestPath,
      idempotencyKey,
    });
  }

  @Authorize(Resources.Customer, 'view')
  @Get(':id')
  getSingleCustomer(
    @Param('id', ParseUUID) customerId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.customerService.getSingleCustomer(customerId, user);
  }

  @Authorize(Resources.Customer, 'edit')
  @Patch(':id')
  updateCustomer(
    @Param('id', ParseUUID) customerId: string,
    @Body() dto: UpdateCustomerDto,
    @GetUser() user: PortalReqUser,
  ) {
    return this.customerService.updateCustomer({ customerId, dto, user });
  }

  @Authorize(Resources.Customer, 'edit')
  @Post(':id/activate')
  activateCustomer(
    @Param('id', ParseUUID) customerId: string,
    @GetUser() user: PortalReqUser,
  ) {
    return this.customerService.activateCustomer(customerId, user);
  }

  @Authorize(Resources.Customer, 'edit')
  @Post(':id/loop/entries')
  updateCustomerLoopEntries(
    @Param('id', ParseUUID) customerId: string,
    @GetUser() user: PortalReqUser,
    @Body() dto: AddCustomerLoopEntryDto,
  ) {
    return this.customerService.addLoopEntry({ customerId, dto, user });
  }
}
