const { MongoClient } = require('mongodb');

async function main() {
  const uri = 'mongodb+srv://developer_db_user:CqYldmk7iypD6JnO@cluster0.ykgeniw.mongodb.net/iskcon-ghaziabad?appName=Cluster0';
  const client = new MongoClient(uri);

  try {
    await client.connect();
    const db = client.db('iskcon-ghaziabad');
    const donations = db.collection('donations');
    
    const query = { donorEmail: 'amitrohillasbi@gmail.com' };
    const sort = { createdAt: -1 };
    
    const results = await donations.find(query).sort(sort).toArray();
    
    if (results.length === 0) {
      console.log('No donations found for Amit Kumar.');
    } else {
      console.log(`Found ${results.length} donations.`);
      console.log('Most recent donation:');
      console.log(JSON.stringify(results[0], null, 2));
    }
  } finally {
    await client.close();
  }
}

main().catch(console.error);
