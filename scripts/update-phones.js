const mongoose = require("mongoose");
const path = require("path");
const dotenv = require("dotenv");

// Load env
dotenv.config({ path: path.resolve(__dirname, "../.env") });

async function updatePhones() {
    try {
        const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/iskcon-ghaziabad';
        console.log("Connecting to", uri);
        
        await mongoose.connect(uri);
        console.log("Connected to MongoDB successfully");

        const db = mongoose.connection.db;
        const collections = await db.listCollections().toArray();
        const collectionName = collections.find(c => c.name.toLowerCase().includes("contactsetting"))?.name;

        if (collectionName) {
            console.log("Found collection:", collectionName);
            const result = await db.collection(collectionName).updateMany(
                {},
                {
                    $set: {
                        phone1: "+91 92176 40062",
                        phone2: ""
                    }
                }
            );
            console.log(`Modified ${result.modifiedCount} documents.`);
            
            // Just in case it's named something else
        } else {
            console.log("No contact settings collection found.");
        }
    } catch (e) {
        console.error("Error updating phones:", e);
    } finally {
        await mongoose.disconnect();
        console.log("Disconnected from MongoDB");
        process.exit(0);
    }
}

updatePhones();
