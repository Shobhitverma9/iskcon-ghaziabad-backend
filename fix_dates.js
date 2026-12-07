const mongoose = require('mongoose');
require('dotenv').config();

async function fixDates() {
    await mongoose.connect(process.env.MONGODB_URI);
    const db = mongoose.connection.db;
    
    await db.collection('festivals').updateOne(
        { slug: 'shri-krishna-janmashtami-2026' },
        { $set: { expirationDate: new Date('2026-09-15T00:00:00Z'), endDate: new Date('2026-09-05T06:00:00Z') } }
    );
    
    await db.collection('festivals').updateOne(
        { slug: 'sri-radha-ashtami-2026' },
        { $set: { expirationDate: new Date('2026-09-20T06:00:00Z') } }
    );
    
    console.log('Fixed dates');
    process.exit(0);
}

fixDates();
