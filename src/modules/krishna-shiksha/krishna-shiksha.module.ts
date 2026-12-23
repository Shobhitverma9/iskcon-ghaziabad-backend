import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import {
  KrishnaShikshaAdmin,
  KrishnaShikshaAdminSchema,
} from './schemas/krishna-shiksha-admin.schema';
import {
  KrishnaShikshaOtp,
  KrishnaShikshaOtpSchema,
} from './schemas/krishna-shiksha-otp.schema';
import {
  KrishnaShikshaInquiry,
  KrishnaShikshaInquirySchema,
} from './schemas/krishna-shiksha-inquiry.schema';
import { KrishnaShikshaController } from './krishna-shiksha.controller';
import { KrishnaShikshaService } from './krishna-shiksha.service';
import { KrishnaShikshaMailService } from './krishna-shiksha-mail.service';
import { KrishnaShikshaAuthGuard } from './krishna-shiksha-auth.guard';

@Module({
  imports: [
    ConfigModule,
    JwtModule.register({}),
    MongooseModule.forFeature([
      { name: KrishnaShikshaAdmin.name, schema: KrishnaShikshaAdminSchema },
      { name: KrishnaShikshaOtp.name, schema: KrishnaShikshaOtpSchema },
      { name: KrishnaShikshaInquiry.name, schema: KrishnaShikshaInquirySchema },
    ]),
  ],
  controllers: [KrishnaShikshaController],
  providers: [
    KrishnaShikshaService,
    KrishnaShikshaMailService,
    KrishnaShikshaAuthGuard,
  ],
  exports: [KrishnaShikshaService],
})
export class KrishnaShikshaModule {}
