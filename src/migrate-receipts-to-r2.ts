import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from './app.module';
import { Donation, DonationDocument } from './modules/donation/schemas/donation.schema';
import { ReceiptService } from './modules/receipt/receipt.service';
import { StorageService } from './shared/storage/storage.service';

/**
 * Regenerates any donation receipts still pointing to Cloudinary (or missing a receiptUrl)
 * directly from MongoDB and uploads them to Cloudflare R2.
 *
 * Usage:
 *   cd backend
 *   npx ts-node src/migrate-receipts-to-r2.ts --dry-run
 *   npx ts-node src/migrate-receipts-to-r2.ts
 */
async function run() {
    const dryRun = process.argv.includes('--dry-run');
    const cloudinaryOnly = process.argv.includes('--cloudinary-only');
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });

    const donationModel = app.get<Model<DonationDocument>>(getModelToken(Donation.name));
    const receiptService = app.get(ReceiptService);
    const storageService = app.get(StorageService);

    if (!dryRun && !storageService.isConfigured()) {
        console.error('Cloudflare R2 is not configured. Check R2_* variables in backend/.env.');
        await app.close();
        process.exit(1);
    }

    const query: any = cloudinaryOnly
        ? { receiptUrl: { $regex: 'res\\.cloudinary\\.com', $options: 'i' } }
        : {
              status: 'completed',
              $or: [
                  { receiptUrl: { $regex: 'res\\.cloudinary\\.com', $options: 'i' } },
                  { receiptUrl: { $exists: false } },
                  { receiptUrl: null },
                  { receiptUrl: '' },
              ],
          };

    const donations = await donationModel
        .find(query)
        .select('_id receiptNumber receiptUrl donorName amount')
        .lean();

    console.log(`Found ${donations.length} completed donations needing R2 receipt migration/generation.`);

    if (dryRun) {
        donations.slice(0, 20).forEach((d, idx) => {
            console.log(`  [${idx + 1}] ${d._id} | receipt=${d.receiptNumber || 'NONE'} | url=${d.receiptUrl || 'NONE'}`);
        });
        if (donations.length > 20) {
            console.log(`  ...and ${donations.length - 20} more.`);
        }
        await app.close();
        return;
    }

    let success = 0;
    let failed = 0;

    for (let i = 0; i < donations.length; i++) {
        const donation = donations[i];
        try {
            const newUrl = await receiptService.generateReceiptPDFById(donation._id.toString());
            success++;
            console.log(`[${i + 1}/${donations.length}] Migrated receipt ${donation._id} -> ${newUrl}`);
        } catch (err: any) {
            failed++;
            console.error(`[${i + 1}/${donations.length}] Failed ${donation._id}: ${err.message}`);
        }
    }

    console.log(`\nReceipt migration complete. Success: ${success}, Failed: ${failed}`);
    await app.close();
}

run().catch((err) => {
    console.error('Fatal error during receipt migration:', err);
    process.exit(1);
});
