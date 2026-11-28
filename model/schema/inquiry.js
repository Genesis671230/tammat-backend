const mongoose = require('mongoose');

// Contact-page inquiries from visitors (no account needed).
const inquirySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, trim: true, maxlength: 30 },
    email: { type: String, trim: true, lowercase: true, maxlength: 160 },
    topic: { type: String, trim: true, maxlength: 80, default: 'general' },
    service: { type: String, trim: true, maxlength: 200 },
    message: { type: String, required: true, trim: true, maxlength: 3000 },
    preferredContact: { type: String, enum: ['whatsapp', 'call', 'email'], default: 'whatsapp' },
    language: { type: String, enum: ['ar', 'en'], default: 'ar' },
    status: { type: String, enum: ['new', 'in_progress', 'resolved'], default: 'new', index: true },
    notes: { type: String, maxlength: 3000 },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    ip: String,
    userAgent: String,
  },
  { timestamps: true },
);

module.exports = mongoose.models.Inquiry || mongoose.model('Inquiry', inquirySchema);
