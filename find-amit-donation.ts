import { NestFactory } from '@nestjs/core';
import { AppModule } from './src/app.module';
import { getModelToken } from '@nestjs/mongoose';
import { Donation } from './src/modules/donation/schemas/donation.schema';
import { Model } from 'mongoose';
import { ReceiptService } from './src/modules/receipt/receipt.service';

async function bootstrap() {
    const app = await NestFactory.createApplicationContext(AppModule);
    
    try {
        const donationModel = app.get<Model<any>>(getModelToken(Donation.name));
        const receiptService = app.get(ReceiptService);

        const email = 'amitrohillasbi@gmail.com';
        console.log(`Searching for donations with email: ${email}`);
        
        const donations = await donationModel.find({ donorEmail: email }).sort({ createdAt: -1 });
        
        if (donations.length === 0) {
            console.log('No donations found for this email.');
        } else {
            console.log(`Found ${donations.length} donations.`);
            const latest = donations[0];
            console.log('Most recent donation:');
            console.log(JSON.stringify(latest, null, 2));
            
            // Uncomment the below if we just want to re-trigger it
            // console.log(`Triggering resendReceipt for ID: ${latest._id}`);
            // await receiptService.resendReceipt(latest._id.toString());
            // console.log('Receipt sent.');
        }
    } catch (error) {
        console.error('Error:', error);
    } finally {
        await app.close();
        process.exit(0);
    }
}

bootstrap();
