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
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import {
  CreateKsInquiryDto,
  RequestKsOtpDto,
  SendKsEmailDto,
  UpdateKsInquiryStatusDto,
  VerifyKsOtpDto,
} from './dto/krishna-shiksha.dto';
import {
  KS_SESSION_COOKIE,
  KrishnaShikshaAuthGuard,
} from './krishna-shiksha-auth.guard';
import {
  KsAdminIdentity,
  KrishnaShikshaService,
} from './krishna-shiksha.service';

type AuthedRequest = Request & { ksAdmin: KsAdminIdentity };

@Controller('krishna-shiksha')
export class KrishnaShikshaController {
  constructor(private readonly ksService: KrishnaShikshaService) {}

  private setSessionCookie(res: Response, token: string) {
    res.cookie(KS_SESSION_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      path: '/',
    });
  }

  // ---- Auth (Email OTP, allowlist-only) ----

  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('auth/request-otp')
  @HttpCode(HttpStatus.OK)
  requestOtp(@Body() dto: RequestKsOtpDto) {
    return this.ksService.requestOtp(dto.email);
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('auth/verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(
    @Body() dto: VerifyKsOtpDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.ksService.verifyOtp(dto.email, dto.otp);
    this.setSessionCookie(res, result.token);
    return result;
  }

  @Post('auth/logout')
  @HttpCode(HttpStatus.OK)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(KS_SESSION_COOKIE, { path: '/' });
    return { message: 'Signed out successfully.' };
  }

  @UseGuards(KrishnaShikshaAuthGuard)
  @Get('auth/me')
  me(@Req() req: AuthedRequest) {
    return { admin: req.ksAdmin };
  }

  // ---- Public Inquiry Submission ----

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('inquiries')
  @HttpCode(HttpStatus.CREATED)
  createInquiry(@Body() dto: CreateKsInquiryDto) {
    return this.ksService.createInquiry(dto);
  }

  // ---- Protected Admin Inquiry Endpoints ----

  @UseGuards(KrishnaShikshaAuthGuard)
  @Get('inquiries')
  listInquiries(
    @Query('search') search?: string,
    @Query('status') status?: string,
  ) {
    return this.ksService.listInquiries({ search, status });
  }

  @UseGuards(KrishnaShikshaAuthGuard)
  @Get('inquiries/:id')
  getInquiry(@Param('id') id: string) {
    return this.ksService.getInquiryById(id);
  }

  @UseGuards(KrishnaShikshaAuthGuard)
  @Patch('inquiries/:id/status')
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateKsInquiryStatusDto,
  ) {
    return this.ksService.updateInquiryStatus(id, dto.status);
  }

  @UseGuards(KrishnaShikshaAuthGuard)
  @Post('inquiries/:id/email')
  @HttpCode(HttpStatus.OK)
  sendEmail(
    @Param('id') id: string,
    @Body() dto: SendKsEmailDto,
    @Req() req: AuthedRequest,
  ) {
    return this.ksService.sendEmailToInquiry(id, dto, req.ksAdmin);
  }
}
