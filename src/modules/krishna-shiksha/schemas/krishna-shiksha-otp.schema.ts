import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type KrishnaShikshaOtpDocument = KrishnaShikshaOtp & Document;

@Schema({ collection: 'krishna_shiksha_otps', timestamps: true })
export class KrishnaShikshaOtp {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true })
  otpHash: string;

  @Prop({ default: 0 })
  attempts: number;

  @Prop({ required: true })
  expiresAt: Date;

  @Prop({ required: true })
  lastSentAt: Date;
}

export const KrishnaShikshaOtpSchema = SchemaFactory.createForClass(KrishnaShikshaOtp);

// Automatically purge expired OTP documents
KrishnaShikshaOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
