import { v2 as cloudinary } from 'cloudinary';
import multer from 'multer';
import { config } from './config.js';
import { ApiError } from './errors.js';

let imageUploader = null;

export function setImageUploader(uploader) {
  imageUploader = uploader;
}

export function cloudinaryConfigured() {
  const { cloudName, apiKey, apiSecret } = config.cloudinary;
  return Boolean(cloudName && apiKey && apiSecret);
}

function configureCloudinary() {
  const { cloudName, apiKey, apiSecret } = config.cloudinary;
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });
}

export async function uploadImage(buffer, folder) {
  if (imageUploader) return imageUploader(buffer, folder);
  if (!cloudinaryConfigured()) {
    throw new ApiError(503, 'Image storage is not configured. Add Cloudinary credentials on the server.');
  }
  configureCloudinary();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: `${config.cloudinary.folder}/${folder}`, resource_type: 'image' },
      (error, result) => {
        if (error || !result?.secure_url) {
          reject(new ApiError(502, 'Image upload failed'));
          return;
        }
        resolve({ url: result.secure_url, publicId: result.public_id });
      },
    );
    stream.end(buffer);
  });
}

export async function deleteImage(publicId) {
  if (!publicId || imageUploader || !cloudinaryConfigured()) return;
  configureCloudinary();
  const result = await cloudinary.uploader.destroy(publicId);
  if (result.result !== 'ok' && result.result !== 'not found') {
    console.error(JSON.stringify({ level: 'error', msg: 'cloudinary_delete_failed', result: result.result }));
  }
}

const imageFilter = (_req, file, cb) => {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
    cb(new ApiError(400, 'Upload a JPEG, PNG, or WebP image'));
    return;
  }
  cb(null, true);
};

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: imageFilter,
});

export const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});
