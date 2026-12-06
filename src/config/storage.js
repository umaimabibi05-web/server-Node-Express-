// One place that knows WHERE uploaded files live. Controllers only call save / stream / remove.
//   - Cloudinary env vars set  -> files go to Cloudinary as PRIVATE ("authenticated") assets
//   - otherwise                -> files go to backend/uploads/ on disk (never served publicly)
// Either way a file can only be opened through our protected API route (owner or admin).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const LOCAL_DIR = path.join(__dirname, '../../uploads/provider-docs');

const useCloudinary = () =>
  Boolean(
    process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET
  );

// Loaded only when needed, so the app still runs without the package in local-disk mode
function cloudinary() {
  const { v2 } = require('cloudinary');
  v2.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return v2;
}

// Returns the fields we keep on the document record
async function save(buffer, { ext }) {
  if (useCloudinary()) {
    const result = await new Promise((resolve, reject) => {
      cloudinary()
        .uploader.upload_stream(
          { folder: 'sahulat/provider-docs', resource_type: 'auto', type: 'authenticated' },
          (err, res) => (err ? reject(err) : resolve(res))
        )
        .end(buffer);
    });
    return {
      storage: 'cloudinary',
      storageKey: result.public_id,
      cloudResourceType: result.resource_type,
      cloudFormat: result.format,
    };
  }

  await fs.promises.mkdir(LOCAL_DIR, { recursive: true });
  const fileName = `${crypto.randomUUID()}${ext}`; // name is made by us, never by the user
  await fs.promises.writeFile(path.join(LOCAL_DIR, fileName), buffer);
  return { storage: 'local', storageKey: fileName };
}

async function remove(doc) {
  try {
    if (doc.storage === 'cloudinary') {
      await cloudinary().uploader.destroy(doc.storageKey, {
        resource_type: doc.cloudResourceType || 'image',
        type: 'authenticated',
      });
    } else {
      await fs.promises.unlink(path.join(LOCAL_DIR, path.basename(doc.storageKey)));
    }
  } catch (err) {
    // The database record is what matters; a missing file should not break the request
    console.warn('Could not delete stored file:', err.message);
  }
}

// Sends the file bytes to the HTTP response
async function stream(doc, res) {
  res.setHeader('Content-Type', doc.mimeType);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.originalName)}"`);
  res.setHeader('Cache-Control', 'private, no-store');

  if (doc.storage === 'cloudinary') {
    const url = cloudinary().utils.private_download_url(doc.storageKey, doc.cloudFormat, {
      resource_type: doc.cloudResourceType || 'image',
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + 60, // link only lives for 60 seconds
    });
    const upstream = await fetch(url);
    if (!upstream.ok) throw Object.assign(new Error('Stored file not found'), { status: 404 });
    await pipeline(Readable.fromWeb(upstream.body), res);
    return;
  }

  const filePath = path.join(LOCAL_DIR, path.basename(doc.storageKey));
  if (!fs.existsSync(filePath)) throw Object.assign(new Error('Stored file not found'), { status: 404 });
  await pipeline(fs.createReadStream(filePath), res);
}

module.exports = { save, remove, stream, useCloudinary };
