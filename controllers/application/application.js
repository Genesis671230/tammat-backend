// routes/applications.js
const express = require('express');
const Stripe = require('stripe');
const Application = require('../../model/schema/application.js');
const auth = require('../../middelwares/auth.js');
const { requireRole } = require('../../middelwares/auth.js');
const stripeSecret = process.env.STRIPE_SECRET_KEY || '';
const stripe = stripeSecret ? new Stripe(stripeSecret) : null;

const router = express.Router();

const PRICING = {
  overstay_fine: { standard: 20, fastTrack: 50 },
  travel_ban: { standard: 20, fastTrack: 50 },
  inside_outside: { standard: 20, fastTrack: 50 },
  absconding: { standard: 20, fastTrack: 50 },
  application_status: { standard: 20, fastTrack: 50 },  
  nawakas: { standard: 20, fastTrack: 50 },
  establishment_card_ban: { standard: 20, fastTrack: 50 },
  expiry_check: { standard: 20, fastTrack: 50 },
};

// Create application + Stripe Checkout Session
router.post('/create', auth, async (req, res) => {
  try {
    const { type, inputData, isFastTrack = false } = req.body;
    if (!PRICING[type]) return res.status(400).json({ error: 'Invalid check type' });

    const priceAed = isFastTrack ? PRICING[type].fastTrack : PRICING[type].standard;

    const application = await Application.create({
      userId: req.user._id,
      type,
      inputData,
      priceAed,
      isFastTrack,
      status: 'pending_payment',
    });

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'aed',
          product_data: {
            name: typeToTitle(type),
            description: isFastTrack ? '24-hour fast-track' : 'Standard 24-48 hours',
          },
          unit_amount: priceAed * 100, // fils
        },
        quantity: 1,
      }],
      success_url: `${process.env.APP_URL}/applications/${application._id}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.APP_URL}/applications/${application._id}/cancel`,
      metadata: {
        applicationId: application._id.toString(),
        userId: req.user._id.toString(),
      },
    });

    application.stripePaymentIntentId = session.payment_intent;
    await application.save();

    res.json({ checkoutUrl: session.url, applicationId: application._id });
  } catch (err) {
    console.error('Application create failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Stripe webhook — mark as paid
router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const applicationId = session.metadata.applicationId;
    await Application.findByIdAndUpdate(applicationId, {
      status: 'paid',
      paidAt: new Date(),
      stripeChargeId: session.payment_intent,
    });
    // TODO: trigger admin notification + customer email
  }

  res.json({ received: true });
});

// User dashboard — list applications
// ── Bank-transfer receipt upload ────────────────────────────────────────────
// PaymentStep posted here, but the route never existed (404) — receipts silently failed.
// Saves the receipt as an application document + a pending bank-transfer payment for officers to confirm.
{
  const multer = require('multer');
  const path = require('path');
  const fs = require('fs');
  const VisaApplication = require('../../model/schema/visaApplication');
  const { imageOrPdfFilter } = require('../../utills/uploadFilter');

  const receiptUpload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        const id = String(req.body.applicationId || req.query.applicationId || '').replace(/[^a-f0-9]/gi, '');
        if (!id) return cb(Object.assign(new Error('applicationId is required'), { statusCode: 400 }));
        const dir = path.join(__dirname, '../../uploads/applications', id);
        try { fs.mkdirSync(dir, { recursive: true }); cb(null, dir); } catch (e) { cb(e); }
      },
      filename: (req, file, cb) =>
        cb(null, `payment_receipt-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`),
    }),
    fileFilter: imageOrPdfFilter,
    limits: { fileSize: 10 * 1024 * 1024 },
  });

  router.post('/upload-receipt', auth, receiptUpload.single('receipt'), async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ success: false, message: 'No receipt file received. Please choose a JPG, PNG or PDF.' });
      const applicationId = req.body.applicationId;
      const application = await VisaApplication.findById(applicationId);
      if (!application) {
        fs.unlink(req.file.path, () => {});
        return res.status(404).json({ success: false, message: 'Application not found — please restart the application.' });
      }
      const userId = String(req.user?._id || req.user?.userId || '');
      const isOwner = String(application.sponsor?.userId || '') === userId;
      if (!isOwner && !['admin', 'amer'].includes(req.user?.role)) {
        fs.unlink(req.file.path, () => {});
        return res.status(403).json({ success: false, message: 'You can only upload receipts for your own application.' });
      }

      application.attachments.push({
        type: 'payment_receipt',
        label: 'Bank transfer receipt',
        path: req.file.filename,
        originalName: req.file.originalname,
        fileSize: req.file.size,
        mimeType: req.file.mimetype,
        status: 'pending',
      });
      const att = application.attachments[application.attachments.length - 1];
      const amount = Number(req.body.amount);
      application.payments.push({
        type: 'application_fee',
        amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
        currency: 'AED',
        description: 'Bank transfer — receipt uploaded by customer, awaiting verification',
        status: 'pending',
        paymentMethod: 'bank_transfer',
        receiptUrl: `/api/v1/visa/${application._id}/attachments/${att._id}/download`,
        paidBy: req.user?._id,
      });
      application.history.push({ action: 'payment_receipt_uploaded', by: userId, note: 'Bank transfer receipt uploaded' });
      await application.save();

      try { req.app.get('wsServer')?.broadcast?.('amer', 'payment_receipt_uploaded', { applicationId: application._id }); } catch (_) { /* non-blocking */ }

      res.status(200).json({ success: true, status: 'success', data: { attachmentId: att._id, receiptUrl: application.payments[application.payments.length - 1].receiptUrl } });
    } catch (err) {
      next(err);
    }
  });
}

router.get('/mine', auth, async (req, res) => {
  const applications = await Application.find({ userId: req.user._id })
    .sort({ createdAt: -1 })
    .limit(50);
  res.json({ applications });
});

// Single application detail
router.get('/:id', auth, async (req, res) => {
  const app = await Application.findOne({ _id: req.params.id, userId: req.user._id });
  if (!app) return res.status(404).json({ error: 'Not found' });
  res.json({ application: app });
});

function typeToTitle(type) {
  return type.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

module.exports = router;