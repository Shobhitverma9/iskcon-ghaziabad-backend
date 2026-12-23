import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as postmark from 'postmark';

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMessageHtml(message: string): string {
  return escapeHtml(message).replace(/\r?\n/g, '<br />');
}

@Injectable()
export class KrishnaShikshaMailService {
  private readonly logger = new Logger(KrishnaShikshaMailService.name);
  private readonly client: postmark.ServerClient | null = null;
  private readonly fromEmail: string;
  private readonly defaultNotifyEmail: string;

  constructor(private readonly configService: ConfigService) {
    const token =
      this.configService.get<string>('KRISHNA_SHIKSHA_POSTMARK_TOKEN')?.trim() ||
      this.configService.get<string>('POSTMARK_API_TOKEN')?.trim();

    if (token) {
      this.client = new postmark.ServerClient(token);
    } else {
      this.logger.warn('No Postmark API token found for Krishna Shiksha mail service.');
    }

    this.fromEmail =
      this.configService.get<string>('KRISHNA_SHIKSHA_FROM_EMAIL')?.trim() ||
      this.configService.get<string>('POSTMARK_FROM_EMAIL')?.trim() ||
      this.configService.get<string>('POSTMARK_FROM')?.trim() ||
      'info@iskconghaziabad.com';

    this.defaultNotifyEmail =
      this.configService.get<string>('KRISHNA_SHIKSHA_NOTIFY_EMAIL')?.trim() ||
      this.fromEmail;
  }

  private ensureClient(): postmark.ServerClient {
    if (!this.client) {
      throw new ServiceUnavailableException(
        'Email service is not configured. Please set POSTMARK_API_TOKEN or KRISHNA_SHIKSHA_POSTMARK_TOKEN.',
      );
    }
    return this.client;
  }

  async sendLoginOtp(to: string, otp: string): Promise<void> {
    const client = this.ensureClient();
    const subject = 'Krishna Shiksha Admin Login Code';
    const htmlBody = `
      <div style="font-family: Arial, sans-serif; color: #1f2937; max-width: 520px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
        <div style="background: linear-gradient(135deg, #7c1833, #a62646); padding: 24px; text-align: center;">
          <div style="color: #fde68a; font-size: 11px; letter-spacing: 0.22em; text-transform: uppercase; font-weight: 700;">ISKCON Ghaziabad</div>
          <h1 style="color: #ffffff; margin: 6px 0 0; font-size: 22px;">Krishna Shiksha Admin</h1>
        </div>
        <div style="padding: 28px 24px; line-height: 1.6; background: #ffffff;">
          <p style="margin-top: 0;">Hare Krishna,</p>
          <p>Use the verification code below to sign in to the Krishna Shiksha Admin Panel:</p>
          <div style="margin: 24px 0; padding: 18px; text-align: center; background: #fff7ed; border: 1px dashed #f59e0b; border-radius: 10px;">
            <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #7c1833;">${escapeHtml(otp)}</span>
          </div>
          <p style="font-size: 13px; color: #6b7280;">This code expires in <strong>10 minutes</strong>. Do not share it with anyone. If you did not request this login, you can safely ignore this email.</p>
        </div>
      </div>
    `;

    await client.sendEmail({
      From: this.fromEmail,
      To: to,
      Subject: subject,
      HtmlBody: htmlBody,
      TextBody: `Hare Krishna,\n\nYour Krishna Shiksha Admin login code is: ${otp}\n\nThis code expires in 10 minutes.`,
    });
  }

  async sendInquiryReply(params: {
    to: string;
    recipientName: string;
    courseTitle: string;
    subject: string;
    message: string;
    replyTo?: string;
  }): Promise<void> {
    const client = this.ensureClient();
    const { to, recipientName, courseTitle, subject, message, replyTo } = params;

    const htmlBody = `
      <div style="font-family: Arial, sans-serif; color: #1f2937; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
        <div style="background: linear-gradient(135deg, #7c1833, #a62646); padding: 24px; text-align: center;">
          <div style="color: #fde68a; font-size: 11px; letter-spacing: 0.22em; text-transform: uppercase; font-weight: 700;">ISKCON Ghaziabad</div>
          <h1 style="color: #ffffff; margin: 6px 0 0; font-size: 22px;">Krishna Shiksha</h1>
        </div>
        <div style="padding: 28px 24px; line-height: 1.7; background: #ffffff;">
          <p style="margin-top: 0; font-size: 15px;">Hare Krishna <strong>${escapeHtml(recipientName)}</strong>,</p>
          <div style="margin: 18px 0; font-size: 15px; color: #1f2937;">${formatMessageHtml(message)}</div>
          ${
            courseTitle
              ? `<div style="margin-top: 24px; padding: 12px 16px; background: #fff7ed; border-left: 3px solid #f59e0b; border-radius: 4px; font-size: 13px; color: #78350f;">Regarding: <strong>${escapeHtml(courseTitle)}</strong></div>`
              : ''
          }
          <hr style="border: none; border-top: 1px solid #f3f4f6; margin: 24px 0;" />
          <p style="margin: 0; font-size: 14px; color: #4b5563;">Your servants,<br /><strong>Krishna Shiksha Team · ISKCON Ghaziabad</strong></p>
        </div>
        <div style="background: #f9fafb; padding: 14px; text-align: center; font-size: 12px; color: #6b7280;">
          © ${new Date().getFullYear()} ISKCON Ghaziabad · Krishna Shiksha
        </div>
      </div>
    `;

    await client.sendEmail({
      From: this.fromEmail,
      To: to,
      ReplyTo: replyTo || undefined,
      Subject: subject,
      HtmlBody: htmlBody,
      TextBody: `Hare Krishna ${recipientName},\n\n${message}\n\nYour servants,\nKrishna Shiksha Team · ISKCON Ghaziabad`,
    });
  }

  async sendNewInquiryAlert(params: {
    name: string;
    email: string;
    phone: string;
    courseTitle: string;
    preferredMode: string;
    notes: string;
  }): Promise<void> {
    if (!this.client) return;

    try {
      const { name, email, phone, courseTitle, preferredMode, notes } = params;
      const htmlBody = `
        <div style="font-family: Arial, sans-serif; color: #1f2937; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden;">
          <div style="background-color: #7c1833; padding: 18px 24px; text-align: center;">
            <h1 style="color: #ffffff; margin: 0; font-size: 20px;">New Krishna Shiksha Inquiry</h1>
          </div>
          <div style="padding: 22px 24px; line-height: 1.6;">
            <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
              <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: bold; width: 130px;">Name:</td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${escapeHtml(name)}</td></tr>
              <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: bold;">Email:</td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${escapeHtml(email)}</td></tr>
              <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: bold;">Phone:</td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${escapeHtml(phone || 'Not provided')}</td></tr>
              <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: bold;">Course:</td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${escapeHtml(courseTitle)}</td></tr>
              <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: bold;">Preferred Mode:</td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${escapeHtml(preferredMode || 'Online')}</td></tr>
              <tr><td style="padding: 8px 0; font-weight: bold; vertical-align: top;">Notes:</td><td style="padding: 8px 0;">${formatMessageHtml(notes || '—')}</td></tr>
            </table>
          </div>
        </div>
      `;

      await this.client.sendEmail({
        From: this.fromEmail,
        To: this.defaultNotifyEmail,
        Subject: `New Krishna Shiksha Inquiry: ${courseTitle} - ${name}`,
        HtmlBody: htmlBody,
        TextBody: `New Krishna Shiksha Inquiry\nName: ${name}\nEmail: ${email}\nPhone: ${phone || 'Not provided'}\nCourse: ${courseTitle}\nMode: ${preferredMode}\nNotes: ${notes || '-'}`,
      });
    } catch (error: any) {
      this.logger.error(`Failed to send Krishna Shiksha inquiry alert: ${error?.message || error}`);
    }
  }
}
