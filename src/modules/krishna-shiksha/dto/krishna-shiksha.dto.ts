import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { KS_INQUIRY_STATUSES, KsInquiryStatus } from '../schemas/krishna-shiksha-inquiry.schema';

export class RequestKsOtpDto {
  @IsEmail({}, { message: 'Please enter a valid email address.' })
  @IsNotEmpty()
  email: string;
}

export class VerifyKsOtpDto {
  @IsEmail({}, { message: 'Please enter a valid email address.' })
  @IsNotEmpty()
  email: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'OTP must be a 6-digit code.' })
  otp: string;
}

export class CreateKsInquiryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsEmail({}, { message: 'Please provide a valid email address.' })
  @IsNotEmpty()
  email: string;

  @IsString()
  @IsOptional()
  @MaxLength(30)
  phone?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  courseId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  courseTitle: string;

  @IsString()
  @IsOptional()
  @MaxLength(60)
  preferredMode?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  notes?: string;
}

export class UpdateKsInquiryStatusDto {
  @IsIn(KS_INQUIRY_STATUSES, { message: 'Invalid status value.' })
  status: KsInquiryStatus;
}

export class SendKsEmailDto {
  @IsString()
  @IsNotEmpty({ message: 'Email subject is required.' })
  @MaxLength(200)
  subject: string;

  @IsString()
  @IsNotEmpty({ message: 'Email message is required.' })
  @MaxLength(10000)
  message: string;

  @IsEmail({}, { message: 'Reply-To must be a valid email address.' })
  @IsOptional()
  replyTo?: string;
}
