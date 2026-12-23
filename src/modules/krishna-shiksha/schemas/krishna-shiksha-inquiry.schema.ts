import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type KrishnaShikshaInquiryDocument = KrishnaShikshaInquiry & Document;

export const KS_INQUIRY_STATUSES = ['new', 'contacted', 'closed'] as const;
export type KsInquiryStatus = (typeof KS_INQUIRY_STATUSES)[number];

@Schema({ _id: false })
export class KrishnaShikshaEmailLog {
  @Prop({ required: true })
  to: string;

  @Prop({ required: true })
  subject: string;

  @Prop({ required: true })
  message: string;

  @Prop({ required: true })
  sentBy: string;

  @Prop({ required: true, default: () => new Date() })
  sentAt: Date;

  @Prop({ required: true, enum: ['sent', 'failed'], default: 'sent' })
  status: 'sent' | 'failed';

  @Prop()
  errorMessage?: string;
}

export const KrishnaShikshaEmailLogSchema = SchemaFactory.createForClass(KrishnaShikshaEmailLog);

@Schema({ collection: 'krishna_shiksha_inquiries', timestamps: true })
export class KrishnaShikshaInquiry {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ trim: true, default: '' })
  phone: string;

  @Prop({ trim: true, default: '' })
  courseId?: string;

  @Prop({ required: true, trim: true })
  courseTitle: string;

  @Prop({ trim: true, default: 'Online' })
  preferredMode: string;

  @Prop({ trim: true, default: '' })
  notes?: string;

  @Prop({ required: true, enum: KS_INQUIRY_STATUSES, default: 'new' })
  status: KsInquiryStatus;

  @Prop({ type: [KrishnaShikshaEmailLogSchema], default: [] })
  emailLogs: KrishnaShikshaEmailLog[];

  createdAt?: Date;
  updatedAt?: Date;
}

export const KrishnaShikshaInquirySchema = SchemaFactory.createForClass(KrishnaShikshaInquiry);

KrishnaShikshaInquirySchema.index({ createdAt: -1 });
KrishnaShikshaInquirySchema.index({ status: 1, createdAt: -1 });
