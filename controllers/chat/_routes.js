const express = require('express');
const router = express.Router();
const chatController = require('./chatController');
const auth = require('../../middelwares/auth');

// Process chat messages through OpenAI
router.post('/process', auth, chatController.processMessage);
router.post('/stream', auth, chatController.streamMessage);

// Public AI chat for visitors without an account (used by TammatSupervisor).
// Rate limited per anonymous id / IP so the AI bill can't be run up.
const rateLimit = require('express-rate-limit');
const anonLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.headers['x-anon-id'] || '').slice(0, 64) || req.ip,
  message: { success: false, message: 'You have reached today\'s limit for guest AI chat. Sign in to keep chatting.' },
});
router.post('/anonymous/stream', anonLimiter, auth.optionalAuth, chatController.streamMessage);
router.post('/anonymous/process', anonLimiter, auth.optionalAuth, chatController.processMessage);
router.post('/message', auth, chatController.processMessage); // Alias for live chat widget
router.post('/upload', auth, chatController.chatUploadMiddleware, chatController.uploadChatFile);

module.exports = router;