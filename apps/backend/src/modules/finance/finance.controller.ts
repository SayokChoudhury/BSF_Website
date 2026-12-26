import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { AuthGuard } from '../../common/guards/auth.guard.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { RbacPermissionsGuard } from '../../common/guards/rbac.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { extractRequestClientInfo } from '../../common/utils/request-client.util.js';
import { patientNameParamSchema } from '../admissions/dto/admissions.dto.js';
import type { AuthenticatedUserView } from '../auth/auth.schemas.js';
import {
  type CreateFinanceTransactionInput,
  createFinanceTransactionSchema,
  type EmailFinanceOverviewInput,
  emailFinanceOverviewSchema,
  type ExportFinanceQuery,
  exportFinanceQuerySchema,
  financeIdParamSchema,
  type ListFinanceQuery,
  listFinanceQuerySchema,
  type UpdateFinanceTransactionInput,
  updateFinanceTransactionSchema,
} from './dto/finance.dto.js';
import { FinanceService } from './finance.service.js';

@ApiTags('Admin Patient Finance (Step 42B)')
@ApiCookieAuth('bsf_session')
@Controller('api/v1/admin')
@UseGuards(AuthGuard, CsrfGuard, RbacPermissionsGuard)
export class FinanceController {
  constructor(private readonly financeService: FinanceService) {}

  @Get('finance/overview')
  @RequirePermissions('finance:read')
  @ApiOperation({
    summary:
      'Fetch all active patient financial balances (dues/advance/settled) and discharged patients with pending settlements',
  })
  async getPatientsOverview() {
    return this.financeService.getPatientsFinanceOverview();
  }

  @Post('finance/overview/email-super-admin')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('finance:read')
  @ApiOperation({
    summary:
      'Email tabular patient finance & outstanding dues summary to all active SUPER_ADMIN addresses',
  })
  async emailSuperAdminOverview(
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
    @Body(new ZodValidationPipe(emailFinanceOverviewSchema))
    body?: EmailFinanceOverviewInput,
  ) {
    return this.financeService.emailSuperAdminFinanceOverview(
      actor,
      extractRequestClientInfo(request),
      { duesOnly: body?.duesOnly ?? false },
    );
  }

  @Get('finance')
  @RequirePermissions('finance:read')
  @ApiOperation({
    summary:
      'List and filter patient INR financial transactions with summary totals',
  })
  async listTransactions(
    @Query(new ZodValidationPipe(listFinanceQuerySchema)) query: ListFinanceQuery,
  ) {
    return this.financeService.listTransactions(query);
  }

  @Post('finance')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('finance:write')
  @ApiOperation({
    summary:
      'Record a new INR financial transaction linked to a patient account (PATIENT_NAME)',
  })
  async createTransaction(
    @Body(new ZodValidationPipe(createFinanceTransactionSchema))
    body: CreateFinanceTransactionInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeService.createTransaction(
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Patch('finance/:id')
  @RequirePermissions('finance:write')
  @ApiOperation({
    summary:
      'Update a financial transaction, toggle pending/completed check state, or mark cancelled/refunded',
  })
  async updateTransaction(
    @Param('id', new ZodValidationPipe(financeIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateFinanceTransactionSchema))
    body: UpdateFinanceTransactionInput,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeService.updateTransaction(
      id,
      body,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Delete('finance/:id')
  @RequirePermissions('finance:write')
  @ApiOperation({
    summary: 'Delete a mistaken financial transaction entry by ID',
  })
  async deleteTransaction(
    @Param('id', new ZodValidationPipe(financeIdParamSchema)) id: string,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeService.deleteTransaction(
      id,
      actor,
      extractRequestClientInfo(request),
    );
  }

  @Get('admissions/:patientName/finance/export')
  @RequirePermissions('finance:export')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate, private')
  @Header('Pragma', 'no-cache')
  @Header('Expires', '0')
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  @ApiOperation({
    summary:
      'Export full or current-episode INR financial history of a patient as a formatted Excel (.xlsx) workbook',
  })
  async exportPatientFinance(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Query(new ZodValidationPipe(exportFinanceQuerySchema))
    query: ExportFinanceQuery,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ): Promise<StreamableFile> {
    const { filename, workbookBuffer } =
      await this.financeService.exportPatientFinanceWorkbook(
        patientName,
        actor,
        extractRequestClientInfo(request),
        { scope: query.scope },
      );

    return new StreamableFile(workbookBuffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get('admissions/:patientName/finance')
  @RequirePermissions('finance:read')
  @ApiOperation({
    summary:
      'Get per-patient INR financial dashboard summary and full transaction history',
  })
  async getPatientFinance(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
  ) {
    return this.financeService.getPatientFinanceDashboard(patientName);
  }

  @Post('admissions/:patientName/finance')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('finance:write')
  @ApiOperation({
    summary:
      'Create a new INR transaction directly under a patient account dashboard',
  })
  async createPatientFinanceTransaction(
    @Param('patientName', new ZodValidationPipe(patientNameParamSchema))
    patientName: string,
    @Body(
      new ZodValidationPipe(
        createFinanceTransactionSchema.omit({ patientName: true }),
      ),
    )
    body: Omit<CreateFinanceTransactionInput, 'patientName'>,
    @CurrentUser() actor: AuthenticatedUserView,
    @Req() request: Request,
  ) {
    return this.financeService.createTransaction(
      { ...body, patientName },
      actor,
      extractRequestClientInfo(request),
    );
  }
}
