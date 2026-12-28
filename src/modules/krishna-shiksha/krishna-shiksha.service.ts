import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Model, Types } from 'mongoose';
import * as crypto from 'crypto';
import {
  KrishnaShikshaAdmin,
  KrishnaShikshaAdminDocument,
} from './schemas/krishna-shiksha-admin.schema';
import {
  KrishnaShikshaOtp,
  KrishnaShikshaOtpDocument,
} from './schemas/krishna-shiksha-otp.schema';
import {
  KrishnaShikshaInquiry,
  KrishnaShikshaInquiryDocument,
  KsInquiryStatus,
} from './schemas/krishna-shiksha-inquiry.schema';
import {
  CreateKsInquiryDto,
  SendKsEmailDto,
} from './dto/krishna-shiksha.dto';
import { KrishnaShikshaMailService } from './krishna-shiksha-mail.service';
import { DEFAULT_KRISHNA_SHIKSHA_ADMINS } from './authorized-admins';

export const KS_JWT_SCOPE = 'krishna-shiksha-admin';
const OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

export interface KsAdminIdentity {
  email: string;
  name: string;
}

@Injectable()
export class KrishnaShikshaService implements OnModuleInit {
  private readonly logger = new Logger(KrishnaShikshaService.name);
  private readonly jwtSecret: string;

  constructor(
    @InjectModel(KrishnaShikshaAdmin.name)
    private readonly adminModel: Model<KrishnaShikshaAdminDocument>,
    @InjectModel(KrishnaShikshaOtp.name)
    private readonly otpModel: Model<KrishnaShikshaOtpDocument>,
    @InjectModel(KrishnaShikshaInquiry.name)
    private readonly inquiryModel: Model<KrishnaShikshaInquiryDocument>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly mailService: KrishnaShikshaMailService,
  ) {
    this.jwtSecret =
      this.configService.get<string>('KRISHNA_SHIKSHA_JWT_SECRET')?.trim() ||
      this.configService.get<string>('JWT_SECRET')?.trim() ||
      'your-secret-key-change-in-production';
  }

  async onModuleInit(): Promise<void> {
    if (DEFAULT_KRISHNA_SHIKSHA_ADMINS.length === 0) return;

    try {
      for (const entry of DEFAULT_KRISHNA_SHIKSHA_ADMINS) {
        const email = this.normalizeEmail(entry.email);
        if (!email) continue;
        await this.adminModel.updateOne(
          { email },
          {
            $setOnInsert: {
              email,
              name: entry.name?.trim() || email.split('@')[0],
              isActive: true,
            },
          },
          { upsert: true },
        );
      }
      this.logger.log(
        `Seeded ${DEFAULT_KRISHNA_SHIKSHA_ADMINS.length} default Krishna Shiksha admin(s) (insert-only).`,
      );
    } catch (error: any) {
      this.logger.error(
        `Failed to seed default Krishna Shiksha admins: ${error?.message || error}`,
      );
    }
  }

  private normalizeEmail(email: string): string {
    return (email || '').trim().toLowerCase();
  }

  private hashOtp(email: string, otp: string): string {
    return crypto
      .createHash('sha256')
      .update(`${email}:${otp}:${this.jwtSecret}`)
      .digest('hex');
  }

  private safeEqualHex(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  }

  async resolveAuthorizedAdmin(rawEmail: string): Promise<KsAdminIdentity | null> {
    const email = this.normalizeEmail(rawEmail);
    if (!email) return null;

    const dbAdmin = await this.adminModel.findOne({ email, isActive: true }).lean().exec();
    if (!dbAdmin) return null;

    return {
      email,
      name: dbAdmin.name?.trim() || email.split('@')[0],
    };
  }

  async requestOtp(rawEmail: string): Promise<{ message: string; expiresInSeconds: number }> {
    const email = this.normalizeEmail(rawEmail);
    const admin = await this.resolveAuthorizedAdmin(email);
    if (!admin) {
      throw new ForbiddenException(
        'This email does not have access to the Krishna Shiksha Admin Panel.',
      );
    }

    const existing = await this.otpModel.findOne({ email }).lean().exec();
    if (existing && Date.now() - new Date(existing.lastSentAt).getTime() < OTP_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil(
        (OTP_RESEND_COOLDOWN_MS - (Date.now() - new Date(existing.lastSentAt).getTime())) / 1000,
      );
      throw new HttpException(
        `Please wait ${waitSeconds} seconds before requesting another code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = this.hashOtp(email, otp);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + OTP_EXPIRY_MS);

    await this.otpModel.findOneAndUpdate(
      { email },
      { email, otpHash, attempts: 0, expiresAt, lastSentAt: now },
      { upsert: true, new: true },
    );

    try {
      await this.mailService.sendLoginOtp(email, otp);
    } catch (error) {
      await this.otpModel.deleteOne({ email }).exec();
      throw error;
    }

    if (process.env.NODE_ENV !== 'production') {
      this.logger.debug(`OTP dispatched for authorized Krishna Shiksha admin: ${email}`);
    }

    return {
      message: 'A 6-digit login code has been sent to your email.',
      expiresInSeconds: OTP_EXPIRY_MS / 1000,
    };
  }

  async verifyOtp(rawEmail: string, otp: string): Promise<{ token: string; admin: KsAdminIdentity }> {
    const email = this.normalizeEmail(rawEmail);
    const admin = await this.resolveAuthorizedAdmin(email);
    if (!admin) {
      throw new ForbiddenException(
        'This email does not have access to the Krishna Shiksha Admin Panel.',
      );
    }

    const record = await this.otpModel.findOne({ email }).exec();
    if (!record) {
      throw new UnauthorizedException('Invalid or expired login code. Please request a new one.');
    }

    if (new Date(record.expiresAt).getTime() < Date.now()) {
      await this.otpModel.deleteOne({ _id: record._id }).exec();
      throw new UnauthorizedException('Login code has expired. Please request a new one.');
    }

    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      await this.otpModel.deleteOne({ _id: record._id }).exec();
      throw new UnauthorizedException('Too many failed attempts. Please request a new code.');
    }

    const expectedHash = this.hashOtp(email, otp.trim());
    if (!this.safeEqualHex(record.otpHash, expectedHash)) {
      record.attempts += 1;
      await record.save();
      const remaining = Math.max(0, OTP_MAX_ATTEMPTS - record.attempts);
      throw new UnauthorizedException(
        remaining > 0
          ? `Incorrect login code. ${remaining} attempt(s) remaining.`
          : 'Too many failed attempts. Please request a new code.',
      );
    }

    await this.otpModel.deleteOne({ _id: record._id }).exec();

    // Update lastLoginAt if admin is stored in DB (don't fail if env-only)
    await this.adminModel.updateOne({ email }, { $set: { lastLoginAt: new Date() } }).exec();

    const token = await this.jwtService.signAsync(
      {
        scope: KS_JWT_SCOPE,
        email: admin.email,
        name: admin.name,
      },
      {
        secret: this.jwtSecret,
        expiresIn: '7d',
      },
    );

    return { token, admin };
  }

  async verifyAccessToken(token: string): Promise<KsAdminIdentity | null> {
    try {
      const payload = await this.jwtService.verifyAsync(token, {
        secret: this.jwtSecret,
      });
      if (payload?.scope !== KS_JWT_SCOPE || !payload?.email) {
        return null;
      }
      return this.resolveAuthorizedAdmin(payload.email);
    } catch {
      return null;
    }
  }

  async createInquiry(dto: CreateKsInquiryDto): Promise<KrishnaShikshaInquiry> {
    const doc = new this.inquiryModel({
      name: dto.name.trim(),
      email: this.normalizeEmail(dto.email),
      phone: (dto.phone || '').trim(),
      courseId: (dto.courseId || '').trim(),
      courseTitle: dto.courseTitle.trim(),
      preferredMode: (dto.preferredMode || 'Online').trim(),
      notes: (dto.notes || '').trim(),
      status: 'new',
      emailLogs: [],
    });

    const saved = await doc.save();

    // Fire-and-forget admin alert email
    void this.mailService.sendNewInquiryAlert({
      name: saved.name,
      email: saved.email,
      phone: saved.phone,
      courseTitle: saved.courseTitle,
      preferredMode: saved.preferredMode,
      notes: saved.notes || '',
    });

    return saved;
  }

  async listInquiries(params: { search?: string; status?: string }) {
    const filter: Record<string, any> = {};

    if (params.status && params.status !== 'all') {
      filter.status = params.status;
    }

    if (params.search?.trim()) {
      const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [
        { name: regex },
        { email: regex },
        { phone: regex },
        { courseTitle: regex },
        { notes: regex },
      ];
    }

    const [items, totalAll, totalNew, totalContacted, emailAgg] = await Promise.all([
      this.inquiryModel.find(filter).sort({ createdAt: -1 }).lean().exec(),
      this.inquiryModel.countDocuments({}).exec(),
      this.inquiryModel.countDocuments({ status: 'new' }).exec(),
      this.inquiryModel.countDocuments({ status: 'contacted' }).exec(),
      this.inquiryModel
        .aggregate([
          { $unwind: '$emailLogs' },
          { $match: { 'emailLogs.status': 'sent' } },
          { $count: 'count' },
        ])
        .exec(),
    ]);

    return {
      inquiries: items,
      stats: {
        total: totalAll,
        newCount: totalNew,
        contactedCount: totalContacted,
        emailsSent: emailAgg[0]?.count || 0,
      },
    };
  }

  async getInquiryById(id: string): Promise<KrishnaShikshaInquiry> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid inquiry ID.');
    }
    const inquiry = await this.inquiryModel.findById(id).lean().exec();
    if (!inquiry) {
      throw new NotFoundException('Inquiry not found.');
    }
    return inquiry;
  }

  async updateInquiryStatus(id: string, status: KsInquiryStatus): Promise<KrishnaShikshaInquiry> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid inquiry ID.');
    }
    const updated = await this.inquiryModel
      .findByIdAndUpdate(id, { status }, { new: true })
      .lean()
      .exec();
    if (!updated) {
      throw new NotFoundException('Inquiry not found.');
    }
    return updated;
  }

  async sendEmailToInquiry(
    id: string,
    dto: SendKsEmailDto,
    admin: KsAdminIdentity,
  ): Promise<KrishnaShikshaInquiry> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid inquiry ID.');
    }

    const inquiry = await this.inquiryModel.findById(id).exec();
    if (!inquiry) {
      throw new NotFoundException('Inquiry not found.');
    }

    const defaultReplyTo =
      this.configService.get<string>('KRISHNA_SHIKSHA_REPLY_TO')?.trim() || admin.email;
    const replyTo = dto.replyTo?.trim() || defaultReplyTo;
    const subject = dto.subject.trim();
    const message = dto.message.trim();

    try {
      await this.mailService.sendInquiryReply({
        to: inquiry.email,
        recipientName: inquiry.name,
        courseTitle: inquiry.courseTitle,
        subject,
        message,
        replyTo,
      });

      inquiry.emailLogs.push({
        to: inquiry.email,
        subject,
        message,
        sentBy: admin.email,
        sentAt: new Date(),
        status: 'sent',
      });

      if (inquiry.status === 'new') {
        inquiry.status = 'contacted';
      }

      await inquiry.save();
      return inquiry.toObject();
    } catch (error: any) {
      inquiry.emailLogs.push({
        to: inquiry.email,
        subject,
        message,
        sentBy: admin.email,
        sentAt: new Date(),
        status: 'failed',
        errorMessage: error?.message || 'Failed to send email',
      });
      await inquiry.save();
      throw error;
    }
  }
}
