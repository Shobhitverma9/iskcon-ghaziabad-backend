
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

@Injectable()
export class StorageService {
    private readonly logger = new Logger(StorageService.name);
    private readonly client: S3Client | null = null;
    private readonly bucketName: string;
    private readonly publicUrl: string;

    constructor(private configService: ConfigService) {
        const accountId = this.configService.get<string>('R2_ACCOUNT_ID')?.trim() || '';
        const customEndpoint = this.configService.get<string>('R2_ENDPOINT')?.trim() || '';
        const accessKeyId = this.configService.get<string>('R2_ACCESS_KEY_ID')?.trim() || '';
        const secretAccessKey = this.configService.get<string>('R2_SECRET_ACCESS_KEY')?.trim() || '';
        this.bucketName = this.configService.get<string>('R2_BUCKET_NAME')?.trim() || '';
        this.publicUrl = (this.configService.get<string>('R2_PUBLIC_URL')?.trim() || '').replace(/\/+$/, '');

        const endpoint = customEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');

        if (endpoint && accessKeyId && secretAccessKey && this.bucketName && this.publicUrl) {
            this.client = new S3Client({
                region: 'auto',
                endpoint,
                credentials: {
                    accessKeyId,
                    secretAccessKey,
                },
            });
            this.logger.log(`Cloudflare R2 storage initialized (bucket: ${this.bucketName})`);
        } else {
            this.logger.warn(
                'Cloudflare R2 is not fully configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, and R2_PUBLIC_URL.',
            );
        }
    }

    isConfigured(): boolean {
        return this.client !== null;
    }

    async uploadFile(
        file: Buffer,
        filename: string,
        contentType: string = 'image/webp',
        _resourceType: 'auto' | 'image' | 'video' | 'raw' = 'auto',
    ): Promise<string> {
        if (!this.client) {
            throw new Error(
                'Cloudflare R2 storage is not configured. Missing R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, or R2_PUBLIC_URL.',
            );
        }

        let key = filename.replace(/^\/+/, '');
        if (contentType === 'application/pdf' && !key.toLowerCase().endsWith('.pdf')) {
            key = `${key}.pdf`;
        }

        this.logger.log(`Uploading to Cloudflare R2: ${key} (${contentType}, ${file.length} bytes)`);

        try {
            await this.client.send(
                new PutObjectCommand({
                    Bucket: this.bucketName,
                    Key: key,
                    Body: file,
                    ContentType: contentType,
                    CacheControl: 'public, max-age=31536000, immutable',
                }),
            );

            const url = `${this.publicUrl}/${key}`;
            this.logger.log(`Cloudflare R2 upload successful: ${url}`);
            return url;
        } catch (error) {
            this.logger.error(`Failed to upload file to R2: ${key}`, error);
            throw error;
        }
    }

    async deleteFile(fileUrlOrKey: string): Promise<void> {
        if (!this.client || !fileUrlOrKey) {
            return;
        }

        const key = this.extractKey(fileUrlOrKey);
        if (!key) {
            this.logger.log(`Skipping R2 delete for external URL: ${fileUrlOrKey}`);
            return;
        }

        try {
            await this.client.send(
                new DeleteObjectCommand({
                    Bucket: this.bucketName,
                    Key: key,
                }),
            );
            this.logger.log(`Deleted from Cloudflare R2: ${key}`);
        } catch (error) {
            this.logger.error(`Failed to delete file from R2: ${key}`, error);
        }
    }

    private extractKey(fileUrlOrKey: string): string | null {
        const trimmed = fileUrlOrKey.trim();
        if (!trimmed) return null;

        if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
            return trimmed.replace(/^\/+/, '');
        }

        if (this.publicUrl && trimmed.startsWith(`${this.publicUrl}/`)) {
            return trimmed.slice(this.publicUrl.length + 1);
        }

        try {
            const parsed = new URL(trimmed);
            if (parsed.hostname.endsWith('.r2.dev') || parsed.hostname.endsWith('.r2.cloudflarestorage.com')) {
                return parsed.pathname.replace(/^\/+/, '');
            }
        } catch {
            return null;
        }

        return null;
    }
}
