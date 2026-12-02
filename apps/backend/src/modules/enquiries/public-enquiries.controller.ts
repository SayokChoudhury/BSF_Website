import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import {
  type CreateEnquiryDto,
  createEnquirySchema,
  CreateEnquirySwaggerDto,
  type PublicEnquiryReceipt,
} from './dto/create-enquiry.dto.js';
import { EnquiriesService } from './enquiries.service.js';

@ApiTags('Enquiries')
@Controller('api/v1/enquiries')
export class PublicEnquiriesController {
  constructor(private readonly enquiriesService: EnquiriesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @ApiOperation({
    summary:
      'Submit a confidential visitor enquiry (admission, counselling, general, donation, or volunteer)',
  })
  @ApiBody({ type: CreateEnquirySwaggerDto })
  @ApiResponse({
    status: 201,
    description: 'Enquiry saved and reference code returned',
  })
  @ApiResponse({ status: 400, description: 'Spam honeypot triggered' })
  @ApiResponse({
    status: 422,
    description: 'Validation failed or consentGiven is not true',
  })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded (5 req / 10m)' })
  async submitEnquiry(
    @Body(new ZodValidationPipe(createEnquirySchema)) body: CreateEnquiryDto,
  ): Promise<PublicEnquiryReceipt> {
    return this.enquiriesService.submitPublicEnquiry(body);
  }
}
