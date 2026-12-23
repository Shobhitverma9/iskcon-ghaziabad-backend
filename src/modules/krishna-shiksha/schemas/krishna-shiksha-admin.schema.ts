import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type KrishnaShikshaAdminDocument = KrishnaShikshaAdmin & Document;

@Schema({ collection: 'krishna_shiksha_admins', timestamps: true })
export class KrishnaShikshaAdmin {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ trim: true, default: '' })
  name?: string;

  @Prop({ default: true })
  isActive: boolean;

  @Prop()
  lastLoginAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const KrishnaShikshaAdminSchema = SchemaFactory.createForClass(KrishnaShikshaAdmin);
