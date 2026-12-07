/**
 * Migrate all Cloudinary URLs stored in MongoDB to Cloudflare R2.
 *
 * Uses:
 *  - IPv4-first DNS (prevents Windows IPv6 stall on res.cloudinary.com)
 *  - ListObjectsV2 upfront to skip keys already in R2 in O(1)
 *  - Cloudinary Admin API upfront to index existing resources (avoids slow 404 retries)
 *  - Signed private_download_url for PDFs (bypasses Cloudinary Free-plan public PDF 401)
 *
 * Usage:
 *   cd backend
 *   node scripts/migrate-cloudinary-to-r2.js --dry-run   # Preview only
 *   node scripts/migrate-cloudinary-to-r2.js             # Migrate assets + update MongoDB
 *   node scripts/migrate-cloudinary-to-r2.js --skip-db   # Upload to R2 only, save mapping file
 */

require('dns').setDefaultResultOrder('ipv4first');

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { MongoClient, ObjectId } = require('mongodb');
const { S3Client, PutObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const cloudinary = require('cloudinary').v2;

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const SKIP_DB = args.has('--skip-db');

function loadEnv() {
    const envPath = path.resolve(__dirname, '..', '.env');
    if (!fs.existsSync(envPath)) return;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        if (!process.env[key]) {
            process.env[key] = val;
        }
    }
}

loadEnv();

const MONGODB_URI = process.env.MONGODB_URI;
const R2_ACCOUNT_ID = (process.env.R2_ACCOUNT_ID || '').trim();
const R2_ENDPOINT = (process.env.R2_ENDPOINT || (R2_ACCOUNT_ID ? `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : '')).trim();
const R2_ACCESS_KEY_ID = (process.env.R2_ACCESS_KEY_ID || '').trim();
const R2_SECRET_ACCESS_KEY = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
const R2_BUCKET_NAME = (process.env.R2_BUCKET_NAME || '').trim();
const R2_PUBLIC_URL = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');

const CLOUDINARY_CLOUD_NAME = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
const CLOUDINARY_API_KEY = (process.env.CLOUDINARY_API_KEY || '').trim();
const CLOUDINARY_API_SECRET = (process.env.CLOUDINARY_API_SECRET || '').trim();

if (!MONGODB_URI) {
    console.error('Missing MONGODB_URI in backend/.env or environment.');
    process.exit(1);
}

if (!DRY_RUN && (!R2_ENDPOINT || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME || !R2_PUBLIC_URL)) {
    console.error('Missing R2 credentials. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, and R2_PUBLIC_URL in backend/.env.');
    process.exit(1);
}

if (R2_PUBLIC_URL.includes('.r2.cloudflarestorage.com')) {
    console.error('ERROR: R2_PUBLIC_URL is set to the private S3 API endpoint (*.r2.cloudflarestorage.com).');
    console.error('Set R2_PUBLIC_URL to your public R2.dev URL (https://pub-xxxx.r2.dev) or custom domain.');
    process.exit(1);
}

const hasCloudinaryAdmin = Boolean(CLOUDINARY_CLOUD_NAME && CLOUDINARY_API_KEY && CLOUDINARY_API_SECRET);
if (hasCloudinaryAdmin) {
    cloudinary.config({
        cloud_name: CLOUDINARY_CLOUD_NAME,
        api_key: CLOUDINARY_API_KEY,
        api_secret: CLOUDINARY_API_SECRET,
    });
}

const s3 = DRY_RUN
    ? null
    : new S3Client({
          region: 'auto',
          endpoint: R2_ENDPOINT,
          credentials: {
              accessKeyId: R2_ACCESS_KEY_ID,
              secretAccessKey: R2_SECRET_ACCESS_KEY,
          },
      });

const CLOUDINARY_URL_REGEX = /https?:\/\/res\.cloudinary\.com\/[^\s"'<>\\)]+/g;

function extractCloudinaryUrlsFromValue(val, urlSet) {
    if (typeof val === 'string') {
        if (val.includes('res.cloudinary.com')) {
            const matches = val.match(CLOUDINARY_URL_REGEX);
            if (matches) matches.forEach((u) => urlSet.add(u));
        }
    } else if (Array.isArray(val)) {
        val.forEach((item) => extractCloudinaryUrlsFromValue(item, urlSet));
    } else if (val && typeof val === 'object' && !(val instanceof ObjectId) && !(val instanceof Date)) {
        for (const v of Object.values(val)) {
            extractCloudinaryUrlsFromValue(v, urlSet);
        }
    }
}

function parseCloudinaryUrl(url) {
    const cleanUrl = url.split('?')[0];
    const match = cleanUrl.match(/^https?:\/\/res\.cloudinary\.com\/([^/]+)\/(image|video|raw)\/upload\/(.+)$/);
    if (!match) return null;

    const [, cloudName, resourceType, rest] = match;
    const segments = rest.split('/');

    while (segments.length > 1 && (segments[0].includes(',') || /^[a-z]{1,4}_[^/]+$/.test(segments[0]))) {
        segments.shift();
    }
    if (segments.length > 1 && /^v\d+$/.test(segments[0])) {
        segments.shift();
    }

    const key = segments.join('/');
    if (!key) return null;

    const ext = path.extname(key);
    const publicIdWithoutExt = ext ? key.slice(0, -ext.length) : key;
    const format = ext ? ext.slice(1).toLowerCase() : '';
    const originalDownloadUrl = `https://res.cloudinary.com/${cloudName}/${resourceType}/upload/${key}`;

    return { cloudName, key, publicIdWithoutExt, format, resourceType, originalDownloadUrl };
}

function guessContentType(key, headerContentType) {
    const ext = path.extname(key).toLowerCase();
    const map = {
        '.webp': 'image/webp',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.pdf': 'application/pdf',
        '.mp4': 'video/mp4',
        '.webm': 'video/webm',
    };
    return map[ext] || headerContentType || 'application/octet-stream';
}

async function listExistingR2Keys() {
    const keys = new Set();
    let continuationToken;
    do {
        const res = await s3.send(
            new ListObjectsV2Command({
                Bucket: R2_BUCKET_NAME,
                ContinuationToken: continuationToken,
            }),
        );
        for (const obj of res.Contents || []) {
            if (obj.Key) keys.add(obj.Key);
        }
        continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);
    return keys;
}

async function indexCloudinaryResources() {
    const byKey = new Map();
    const byPublicId = new Map();

    for (const resourceType of ['image', 'raw', 'video']) {
        let nextCursor;
        do {
            const res = await cloudinary.api.resources({
                resource_type: resourceType,
                type: 'upload',
                max_results: 500,
                next_cursor: nextCursor,
            });
            for (const item of res.resources || []) {
                const entry = {
                    publicId: item.public_id,
                    format: item.format || '',
                    resourceType: item.resource_type,
                    secureUrl: item.secure_url,
                };
                const fullKey = item.format && !item.public_id.endsWith(`.${item.format}`)
                    ? `${item.public_id}.${item.format}`
                    : item.public_id;
                byKey.set(fullKey, entry);
                byPublicId.set(`${resourceType}:${item.public_id}`, entry);
            }
            nextCursor = res.next_cursor;
        } while (nextCursor);
    }

    return { byKey, byPublicId };
}

function replaceUrlsRecursively(obj, urlMapping) {
    let hasChanges = false;

    if (typeof obj === 'string') {
        if (!obj.includes('res.cloudinary.com')) return { modified: obj, hasChanges: false };
        const next = obj.replace(CLOUDINARY_URL_REGEX, (match) => {
            if (urlMapping[match]) {
                hasChanges = true;
                return urlMapping[match];
            }
            return match;
        });
        return { modified: next, hasChanges };
    }

    if (obj === null || typeof obj !== 'object' || obj instanceof ObjectId || obj instanceof Date) {
        return { modified: obj, hasChanges: false };
    }

    if (Array.isArray(obj)) {
        const nextArr = obj.map((item) => {
            const res = replaceUrlsRecursively(item, urlMapping);
            if (res.hasChanges) hasChanges = true;
            return res.modified;
        });
        return { modified: nextArr, hasChanges };
    }

    const nextObj = {};
    for (const [k, v] of Object.entries(obj)) {
        const res = replaceUrlsRecursively(v, urlMapping);
        nextObj[k] = res.modified;
        if (res.hasChanges) hasChanges = true;
    }
    return { modified: nextObj, hasChanges };
}

async function downloadFromCloudinary(parsed, cldEntry) {
    const isPdf = parsed.format === 'pdf' || parsed.key.toLowerCase().endsWith('.pdf');

    // PDFs on Cloudinary Free plan return 401 on public res.cloudinary.com URLs; use signed download first
    if (isPdf && hasCloudinaryAdmin && parsed.cloudName === CLOUDINARY_CLOUD_NAME) {
        const rt = cldEntry ? cldEntry.resourceType : parsed.resourceType;
        const pid = cldEntry ? cldEntry.publicId : (rt === 'raw' ? parsed.key : parsed.publicIdWithoutExt);
        const fmt = cldEntry ? cldEntry.format : (rt === 'raw' ? '' : parsed.format);
        const signedUrl = cloudinary.utils.private_download_url(pid, fmt, {
            resource_type: rt,
            type: 'upload',
        });
        const resp = await axios.get(signedUrl, { responseType: 'arraybuffer', timeout: 30000 });
        return resp;
    }

    const candidates = [
        cldEntry?.secureUrl,
        parsed.originalDownloadUrl,
    ].filter(Boolean);

    let lastErr;
    for (const candidate of candidates) {
        try {
            return await axios.get(candidate, { responseType: 'arraybuffer', timeout: 30000 });
        } catch (err) {
            lastErr = err;
        }
    }

    // Fallback to signed download URL if public fetch got 401/403
    if (hasCloudinaryAdmin && parsed.cloudName === CLOUDINARY_CLOUD_NAME) {
        const rt = cldEntry ? cldEntry.resourceType : parsed.resourceType;
        const pid = cldEntry ? cldEntry.publicId : (rt === 'raw' ? parsed.key : parsed.publicIdWithoutExt);
        const fmt = cldEntry ? cldEntry.format : (rt === 'raw' ? '' : parsed.format);
        const signedUrl = cloudinary.utils.private_download_url(pid, fmt, {
            resource_type: rt,
            type: 'upload',
        });
        return await axios.get(signedUrl, { responseType: 'arraybuffer', timeout: 30000 });
    }

    throw lastErr;
}

async function run() {
    const client = new MongoClient(MONGODB_URI);
    await client.connect();
    const db = client.db();

    console.log(`Connected to MongoDB database: ${db.databaseName}`);
    console.log(`Mode: ${DRY_RUN ? 'DRY RUN' : SKIP_DB ? 'UPLOAD ONLY (NO DB UPDATE)' : 'FULL MIGRATION'}`);
    console.log(`Target R2 Public URL: ${R2_PUBLIC_URL}`);

    const collections = await db.listCollections().toArray();
    const urlSet = new Set();

    for (const col of collections) {
        if (col.name.startsWith('system.')) continue;
        const docs = await db.collection(col.name).find({}).toArray();
        for (const doc of docs) {
            extractCloudinaryUrlsFromValue(doc, urlSet);
        }
    }

    const urls = Array.from(urlSet).sort();
    console.log(`Found ${urls.length} unique Cloudinary URLs across MongoDB.`);

    let existingR2Keys = new Set();
    let cldIndex = null;

    if (!DRY_RUN) {
        existingR2Keys = await listExistingR2Keys();
        console.log(`Existing objects in R2 bucket: ${existingR2Keys.size}`);

        if (hasCloudinaryAdmin) {
            try {
                cldIndex = await indexCloudinaryResources();
                console.log(`Indexed ${cldIndex.byKey.size} existing resources in Cloudinary (${CLOUDINARY_CLOUD_NAME}).\n`);
            } catch (err) {
                console.warn(`Could not index Cloudinary Admin API (${err.message}); falling back to direct downloads.\n`);
            }
        }
    }

    const urlMapping = {};
    const failed = [];
    let uploadedCount = 0;
    let skippedExisting = 0;
    let skippedNotInCloudinary = 0;
    let processed = 0;

    async function processOne(oldUrl) {
        const parsed = parseCloudinaryUrl(oldUrl);
        if (!parsed) {
            failed.push({ url: oldUrl, reason: 'unparseable' });
            processed++;
            return;
        }

        const { key } = parsed;
        const targetPublicUrl = `${R2_PUBLIC_URL}/${key}`;

        if (DRY_RUN) {
            urlMapping[oldUrl] = targetPublicUrl;
            processed++;
            return;
        }

        if (existingR2Keys.has(key)) {
            urlMapping[oldUrl] = targetPublicUrl;
            skippedExisting++;
            processed++;
            if (processed % 250 === 0 || processed === urls.length) {
                console.log(`Progress: ${processed}/${urls.length} (uploaded=${uploadedCount}, inR2=${skippedExisting}, missingInCld=${skippedNotInCloudinary}, failed=${failed.length})`);
            }
            return;
        }

        let cldEntry = null;
        if (cldIndex && parsed.cloudName === CLOUDINARY_CLOUD_NAME) {
            cldEntry =
                cldIndex.byKey.get(key) ||
                cldIndex.byPublicId.get(`${parsed.resourceType}:${parsed.publicIdWithoutExt}`) ||
                cldIndex.byPublicId.get(`raw:${key}`) ||
                cldIndex.byPublicId.get(`image:${parsed.publicIdWithoutExt}`);

            if (!cldEntry) {
                skippedNotInCloudinary++;
                failed.push({ url: oldUrl, key, reason: 'not_found_in_cloudinary' });
                processed++;
                if (processed % 250 === 0 || processed === urls.length) {
                    console.log(`Progress: ${processed}/${urls.length} (uploaded=${uploadedCount}, inR2=${skippedExisting}, missingInCld=${skippedNotInCloudinary}, failed=${failed.length})`);
                }
                return;
            }
        }

        try {
            const response = await downloadFromCloudinary(parsed, cldEntry);
            const buffer = Buffer.from(response.data);
            const contentType = guessContentType(key, response.headers['content-type']);

            await s3.send(
                new PutObjectCommand({
                    Bucket: R2_BUCKET_NAME,
                    Key: key,
                    Body: buffer,
                    ContentType: contentType,
                    CacheControl: 'public, max-age=31536000, immutable',
                }),
            );

            urlMapping[oldUrl] = targetPublicUrl;
            uploadedCount++;
            processed++;
            if (processed % 100 === 0 || processed === urls.length) {
                console.log(`Progress: ${processed}/${urls.length} (uploaded=${uploadedCount}, inR2=${skippedExisting}, missingInCld=${skippedNotInCloudinary}, failed=${failed.length})`);
            }
        } catch (err) {
            const status = err.response?.status;
            const reason = status ? `HTTP ${status}` : err.message;
            failed.push({ url: oldUrl, key, reason });
            processed++;
            console.error(`FAILED ${key}: ${reason}`);
        }
    }

    const CONCURRENCY = DRY_RUN ? 1 : 16;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(CONCURRENCY, urls.length) }, async () => {
        while (cursor < urls.length) {
            const url = urls[cursor++];
            await processOne(url);
        }
    });
    await Promise.all(workers);

    fs.writeFileSync(path.join(__dirname, 'r2-url-mapping.json'), JSON.stringify(urlMapping, null, 2));
    fs.writeFileSync(path.join(__dirname, 'r2-failed-urls.json'), JSON.stringify(failed, null, 2));

    console.log(`\nSummary: uploaded=${uploadedCount}, alreadyInR2=${skippedExisting}, missingInCld=${skippedNotInCloudinary}, failedOther=${failed.length - skippedNotInCloudinary}`);

    if (!DRY_RUN && !SKIP_DB && Object.keys(urlMapping).length > 0) {
        let updatedDocs = 0;
        for (const col of collections) {
            if (col.name.startsWith('system.')) continue;
            const collection = db.collection(col.name);
            const docs = await collection.find({}).toArray();
            for (const doc of docs) {
                const { modified, hasChanges } = replaceUrlsRecursively(doc, urlMapping);
                if (hasChanges) {
                    await collection.replaceOne({ _id: doc._id }, modified);
                    updatedDocs++;
                }
            }
        }
        console.log(`Updated ${updatedDocs} MongoDB documents with R2 URLs.`);
    }

    await client.close();
}

run().catch((err) => {
    console.error('Migration crashed:', err);
    process.exit(1);
});
