const express = require('express');
const mongoose = require('mongoose');
const Inquiry = require('../../model/schema/inquiry');
const auth = require('../../middelwares/auth');
const { requireRole, optionalAuth } = require('../../middelwares/auth');

const router = express.Router();

// Light in-memory throttle for the public form: 5 submissions per IP per 10 minutes.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const hits = new Map();
function throttled(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return list.length > MAX_PER_WINDOW;
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// POST /api/v1/inquiries — public contact form
router.post('/', optionalAuth, async (req, res) => {
  try {
    const b = req.body || {};
    // honeypot field: real visitors never fill it
    if (str(b.website, 200)) return res.status(201).json({ success: true, message: 'Received' });

    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip;
    if (throttled(ip)) {
      return res.status(429).json({ success: false, message: 'Too many requests. Please try again in a few minutes or message us on WhatsApp.' });
    }

    const data = {
      name: str(b.name, 120),
      phone: str(b.phone, 30),
      email: str(b.email, 160).toLowerCase() || undefined,
      topic: str(b.topic, 80) || 'general',
      service: str(b.service, 200) || undefined,
      message: str(b.message, 3000),
      preferredContact: ['whatsapp', 'call', 'email'].includes(b.preferredContact) ? b.preferredContact : 'whatsapp',
      language: b.language === 'en' ? 'en' : 'ar',
      userId: req.user?._id && mongoose.isValidObjectId(req.user._id) ? req.user._id : undefined,
      ip,
      userAgent: str(req.headers['user-agent'], 300),
    };

    const errors = {};
    if (data.name.length < 2) errors.name = 'Please enter your name';
    if (!/^\+?[0-9 ()-]{7,20}$/.test(data.phone)) errors.phone = 'Please enter a valid phone number';
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) errors.email = 'Please enter a valid email';
    if (data.message.length < 5) errors.message = 'Please tell us a little more';
    if (Object.keys(errors).length) return res.status(400).json({ success: false, message: 'Please check the highlighted fields', errors });

    const inquiry = await Inquiry.create(data);
    return res.status(201).json({ success: true, message: 'Received', data: { id: inquiry._id, reference: String(inquiry._id).slice(-6).toUpperCase() } });
  } catch (err) {
    console.error('Inquiry create error:', err);
    return res.status(500).json({ success: false, message: 'Could not send your inquiry right now. Please message us on WhatsApp.' });
  }
});

// GET /api/v1/inquiries — staff list (?status=new&limit=50&page=1)
router.get('/', auth, requireRole('admin', 'amer'), async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const q = {};
    if (['new', 'in_progress', 'resolved'].includes(req.query.status)) q.status = req.query.status;
    const [items, total, counts] = await Promise.all([
      Inquiry.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select('-ip -userAgent').lean(),
      Inquiry.countDocuments(q),
      Inquiry.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    ]);
    return res.json({ success: true, data: { items, total, page, limit, counts: Object.fromEntries(counts.map((c) => [c._id, c.n])) } });
  } catch (err) {
    console.error('Inquiry list error:', err);
    return res.status(500).json({ success: false, message: 'Could not load inquiries' });
  }
});

// PATCH /api/v1/inquiries/:id — staff update status / notes
router.patch('/:id', auth, requireRole('admin', 'amer'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid id' });
    const set = {};
    if (['new', 'in_progress', 'resolved'].includes(req.body?.status)) set.status = req.body.status;
    if (typeof req.body?.notes === 'string') set.notes = req.body.notes.slice(0, 3000);
    if (req.user?._id && mongoose.isValidObjectId(req.user._id)) set.handledBy = req.user._id;
    const item = await Inquiry.findByIdAndUpdate(req.params.id, { $set: set }, { new: true }).select('-ip -userAgent');
    if (!item) return res.status(404).json({ success: false, message: 'Not found' });
    return res.json({ success: true, data: item });
  } catch (err) {
    console.error('Inquiry update error:', err);
    return res.status(500).json({ success: false, message: 'Could not update inquiry' });
  }
});

module.exports = router;
