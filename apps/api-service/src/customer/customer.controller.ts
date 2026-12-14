import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';

import { Resources } from '@libs/database';
// libs...
import { ParseUUID, RequestPath, type ApiReqUser } from '@libs/common';
import {
  ChangeCustomerTierDto,
  CreateCustomerDto,
  GetCustomersQueryDto,
  UpdateCustomerDto,
} from '@libs/common/dto';
import { IdempotencyKey } from '@libs/idempotency';

import {
  ApiSuccessResponseData,
  GetUser,
  Permissions,
  Scope,
} from '../common/decorator';
import { GenericRespDto } from '../common/dto';
import { CustomerService } from './customer.service';
import {
  CreateCustomerRespDto,
  GetCustomerWithAccountsResponseDto,
  GetSingleCustomerResponseDto,
  PaginatedCustomersResponseDto,
} from './dto';

@ApiTags('Customers')
@ApiSecurity('bearer-token')
@Scope(Resources.Customer)
@Controller('customers')
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Permissions('customer:create')
  @Post('/')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new individual or corporate customer' })
  @ApiSuccessResponseData(CreateCustomerRespDto, {
    status: HttpStatus.CREATED,
    description: 'Customer created successfully',
  })
  createCustomer(
    @Body() dto: CreateCustomerDto,
    @GetUser() user: ApiReqUser,
    @RequestPath() requestPath: string,
    @IdempotencyKey() idempotencyKey?: string,
  ): Promise<CreateCustomerRespDto> {
    return this.customerService.createCustomer({
      dto,
      user,
      idempotencyKey,
      requestPath,
    });
  }

  @Permissions('customer:read')
  @Get('/')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get all customers with pagination and filters' })
  @ApiSuccessResponseData(PaginatedCustomersResponseDto, {
    status: HttpStatus.OK,
    description: 'Customers retrieved successfully',
  })
  getCustomers(
    @Query() dto: GetCustomersQueryDto,
    @GetUser() user: ApiReqUser,
  ): Promise<PaginatedCustomersResponseDto> {
    return this.customerService.getCustomers(dto, user);
  }

  @Permissions('customer:read')
  @Get('/:id/accounts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get customer with their accounts' })
  @ApiSuccessResponseData(GetCustomerWithAccountsResponseDto, {
    status: HttpStatus.OK,
    description: 'Customer with accounts retrieved successfully',
  })
  getCustomerWithAccounts(
    @Param('id', ParseUUID) customerId: string,
    @GetUser() user: ApiReqUser,
  ): Promise<GetCustomerWithAccountsResponseDto> {
    return this.customerService.getCustomerWithAccounts(customerId, user);
  }

  @Permissions('customer:read')
  @Get('/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get a single customer by id' })
  @ApiSuccessResponseData(GetSingleCustomerResponseDto, {
    status: HttpStatus.OK,
    description: 'Customer retrieved successfully',
  })
  getSingleCustomer(
    @Param('id', ParseUUID) customerId: string,
    @GetUser() user: ApiReqUser,
  ): Promise<GetSingleCustomerResponseDto> {
    return this.customerService.getSingleCustomer(customerId, user);
  }

  @Permissions('customer:update')
  @Patch('/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a single customer profile' })
  @ApiSuccessResponseData(GenericRespDto, {
    status: HttpStatus.OK,
    description: 'Customer profile updated successfully',
  })
  updateCustomerProfile(
    @Param('id', ParseUUID) customerId: string,
    @GetUser() user: ApiReqUser,
    @Body() dto: UpdateCustomerDto,
  ): Promise<GenericRespDto> {
    return this.customerService.updateCustomer({ customerId, user, dto });
  }

  @Permissions('customer:update')
  @Post('/:id/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate a customer profile' })
  @ApiSuccessResponseData(GenericRespDto, {
    status: HttpStatus.OK,
    description: 'Customer retrieved successfully',
  })
  activateCustomerProfile(
    @Param('id', ParseUUID) customerId: string,
    @GetUser() user: ApiReqUser,
  ): Promise<GenericRespDto> {
    return this.customerService.activateCustomer(customerId, user);
  }

  @Permissions('customer:update')
  @Post('/:id/tier/upgrade')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Upgrade a customer tier' })
  @ApiSuccessResponseData(GenericRespDto, {
    status: HttpStatus.OK,
    description: 'Customer upgraded to tier 1',
  })
  upgradeCustomer(
    @Param('id', ParseUUID) customerId: string,
    @Body() dto: ChangeCustomerTierDto,
    @GetUser() user: ApiReqUser,
  ): Promise<GenericRespDto> {
    return this.customerService.upgradeCustomerTier({ customerId, dto, user });
  }

  @Permissions('customer:update')
  @Post('/:id/tier/upgrade')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Downgrade a customer tier' })
  @ApiSuccessResponseData(GenericRespDto, {
    status: HttpStatus.OK,
    description: 'Customer downgraded to tier 1',
  })
  downgradeCustomer(
    @Param('id', ParseUUID) customerId: string,
    @Body() dto: ChangeCustomerTierDto,
    @GetUser() user: ApiReqUser,
  ): Promise<GenericRespDto> {
    return this.customerService.downgradeCustomerTier({
      customerId,
      dto,
      user,
    });
  }
}
