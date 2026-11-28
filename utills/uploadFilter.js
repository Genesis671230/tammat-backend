const path = require('path');
const AppError = require('./appError');

// One place that decides which uploads are accepted (images + PDF).
// Browsers sometimes report an empty or generic MIME type (iPhone HEIC photos arrive as
// "application/octet-stream"), so the file extension is accepted as a fallback.
const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.pdf']);

const isAllowedUpload = (file) => {
  const mime = String(file.mimetype || '').toLowerCase();
  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  if (mime.startsWith('image/') || mime === 'application/pdf') return true;
  if ((!mime || mime === 'application/octet-stream') && ALLOWED_EXT.has(ext)) return true;
  return false;
};

const imageOrPdfFilter = (req, file, cb) => {
  if (isAllowedUpload(file)) return cb(null, true);
  const err = new AppError(
    `"${file.originalname}" is not supported (${file.mimetype || 'unknown type'}). Please upload a JPG, PNG, HEIC or PDF.`,
    400
  );
  err.code = 'UNSUPPORTED_FILE_TYPE';
  return cb(err, false);
};

module.exports = { imageOrPdfFilter, isAllowedUpload, ALLOWED_EXT };
