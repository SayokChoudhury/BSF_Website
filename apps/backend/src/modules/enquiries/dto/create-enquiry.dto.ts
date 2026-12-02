import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import {
  ContactMethod,
  EnquiryCategory,
} from '../../../generated/prisma/client.js';

const PHONE_FORMAT_REGEX = /^\+?[0-9\s\-()]{7,25}$/;

function hasValidDigitCount(rawPhone: string): boolean {
  const digits = rawPhone.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

export const createEnquirySchema = z
  .object({
    enquirerName: z
      .string()
      .trim()
      .min(2, 'Enter the enquirer name (at least 2 characters).')
      .max(150, 'Enquirer name must not exceed 150 characters.'),
    relationship: z
      .string()
      .trim()
      .min(2, 'Specify your relationship (e.g., Self, Brother, Parent).')
      .max(80, 'Relationship must not exceed 80 characters.'),
    phone: z
      .string()
      .trim()
      .min(7, 'Enter a valid phone number.')
      .max(25, 'Enter a valid phone number.')
      .refine(
        (value) => PHONE_FORMAT_REGEX.test(value) && hasValidDigitCount(value),
        { message: 'Enter a valid phone number.' },
      ),
    email: z
      .union([
        z
          .email({ message: 'Enter a valid email address.' })
          .trim()
          .toLowerCase(),
        z.literal(''),
      ])
      .optional()
      .transform((value) => (value === '' ? undefined : value)),
    preferredContactMethod: z.enum(
      [ContactMethod.PHONE, ContactMethod.WHATSAPP, ContactMethod.EMAIL],
      {
        message: 'Select PHONE, WHATSAPP, or EMAIL as preferred contact method.',
      },
    ),
    category: z.enum(
      [
        EnquiryCategory.ADMISSION,
        EnquiryCategory.COUNSELLING,
        EnquiryCategory.GENERAL,
        EnquiryCategory.DONATION,
        EnquiryCategory.VOLUNTEER,
      ],
      {
        message:
          'Category must be ADMISSION, COUNSELLING, GENERAL, DONATION, or VOLUNTEER.',
      },
    ),
    message: z
      .string()
      .trim()
      .min(10, 'Please enter a message of at least 10 characters.')
      .max(4000, 'Message must not exceed 4000 characters.'),
    consentGiven: z.literal(true, {
      message:
        'Explicit privacy consent is required before submitting an enquiry.',
    }),
    sourcePage: z
      .string()
      .trim()
      .max(100, 'Source page must not exceed 100 characters.')
      .optional(),
    website: z.string().max(255).optional().default(''),
  })
  .refine(
    (data) =>
      data.preferredContactMethod !== ContactMethod.EMAIL || Boolean(data.email),
    {
      message: 'Email address is required when preferred contact method is EMAIL.',
      path: ['email'],
    },
  );

export type CreateEnquiryDto = z.infer<typeof createEnquirySchema>;

export interface PublicEnquiryReceipt {
  referenceCode: string;
  submittedAt: string;
  message: string;
}

export class CreateEnquirySwaggerDto {
  @ApiProperty({ example: 'Anirban Sen' })
  enquirerName!: string;

  @ApiProperty({ example: 'Brother' })
  relationship!: string;

  @ApiProperty({ example: '+919876543210' })
  phone!: string;

  @ApiPropertyOptional({ example: 'anirban@example.com' })
  email?: string;

  @ApiProperty({ enum: ContactMethod, example: ContactMethod.PHONE })
  preferredContactMethod!: ContactMethod;

  @ApiProperty({ enum: EnquiryCategory, example: EnquiryCategory.ADMISSION })
  category!: EnquiryCategory;

  @ApiProperty({
    example:
      'Looking for information on admission steps and family counselling sessions.',
  })
  message!: string;

  @ApiProperty({ example: true })
  consentGiven!: boolean;

  @ApiPropertyOptional({ example: '/enquire' })
  sourcePage?: string;

  @ApiPropertyOptional({
    description: 'Invisible spam honeypot field (must remain empty)',
    example: '',
  })
  website?: string;
}
