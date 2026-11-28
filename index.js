const express = require("express");
const db = require("./db/config");
const route = require("./controllers/route");
const bodyParser = require("body-parser");
const cors = require("cors");
const port = Number(process.env.PORT) || 5001; // production (api.tmmt.ae → nginx) runs on 5002
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const app = express();
app.set("trust proxy", 1); // behind nginx: real client IPs for rate limiting

const paymentsController = require('./controllers/payments/paymentsController');
app.post(
	'/api/v1/services/payments/webhook',
	express.raw({ type: 'application/json' }),
	paymentsController.webhookHandler
);
//Setup Express App
// Middleware
app.use(bodyParser.json());

// Set up CORS
// Extra origins can be supplied as a comma-separated CORS_ORIGINS env var.
const allowedOrigins = [
	"http://localhost:5173",
	"http://localhost:5174",
	"https://zephrex.com",
	"https://tmmt.ae",
	"https://www.tmmt.ae",
	"https://tammat.ae",
	"https://www.tammat.ae",
	"https://tmmat.ae",
	"https://www.tmmat.ae",
	...(process.env.CORS_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean),
];

const corsOptions = {
	origin: function (origin, callback) {
		// Allow requests with no origin (like mobile apps or curl requests)
		if (!origin) return callback(null, true);

		if (allowedOrigins.includes(origin)) {
			callback(null, true); // Allow the request if the origin is in the allowed list
		} else {
			// Don't throw (that produced an HTML 500); just omit CORS headers so the browser blocks it.
			console.warn(`[CORS] blocked origin: ${origin}`);
			callback(null, false);
		}
	},
	credentials: true, // Optional: Set to true if you need to send cookies or auth headers with the request
};

app.use(cors(corsOptions));

// Serve static files from the "uploads" directory
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

//API Routes
app.use(
	"/api",
	function hello(req, res, next) {
		console.log("Hello Api");
		return next();
	},
	route
);



// New TAMMAT Visa Service routes
const visaRoutes = require('./controllers/visa/_routes');
const authRoutes = require('./controllers/auth/_routes');
const chatRoutes = require('./controllers/chat/_routes');
const servicesRoutes = require('./controllers/services/_routes');
const notificationsRoutes = require('./controllers/notifications/_routes');
const dependentsRoutes = require('./controllers/dependents/_routes');
const paymentsRoutes = require('./controllers/payments/_routes');
const adminRoutes = require('./controllers/admin/_routes');
const applicationsRoutes = require('./controllers/application/application');
const userRoutes = require('./controllers/user/_routes');
const checksRoutes = require('./controllers/checks/_routes');
const packagesRoutes = require('./controllers/packages/_routes');
const inquiriesRoutes = require('./controllers/inquiries/_routes');
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/visa', visaRoutes);
app.use('/api/v1/checks', checksRoutes);
app.use('/api/v1/chat', chatRoutes);
app.use('/api/v1/applications', applicationsRoutes);
app.use('/api/v1/notifications', notificationsRoutes);
app.use('/api/v1/dependents', dependentsRoutes);
app.use('/api/v1/services/payments', paymentsRoutes);
app.use('/api/v1/services', servicesRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/user', userRoutes);
app.use('/api/v1/inquiries', inquiriesRoutes);
app.use('/api/v1/templates', (req, res) => {
	res.send("Templates");
	res.json({
		message: "Templates",
		description: "Templates for the application",
		version: "2.0.0"
	});
});
app.use('/api/v1/package-applications',packagesRoutes);


// Chat WebSocket routes
const { router: chatWebSocketRoutes, setupWebSocket } = require('./routes/chat');
app.use('/api/chat', chatWebSocketRoutes);

// WhatsApp messaging endpoint (disable in tests)
if (process.env.NODE_ENV !== 'test') {
	app.use("/api/sendWhatsappMessage", (req, res) => {
		const { sendWhatsappMessage } = require("./utills/whatsAppMessage");
		sendWhatsappMessage(req.body);
		res.send("Message is sent");
	});
}

// Public: active site announcements (the banner used to call the admin-only route, so customers got 401/403)
app.get("/api/v1/announcements", async (req, res, next) => {
	try {
		const Announcement = require('./model/schema/announcement');
		const now = new Date();
		const list = await Announcement.find({
			active: true,
			$and: [
				{ $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
				{ $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
			],
		}).select('title message level locale startsAt endsAt').sort({ createdAt: -1 }).limit(5);
		res.json({ status: 'success', data: { announcements: list } });
	} catch (e) { next(e); }
});

// AI status — frontend uses this to show/hide AI features
app.get("/api/v1/ai/status", (req, res) => {
	const st = require('./services/openaiService').getUsageStats();
	res.json({
		success: true,
		data: { enabled: !!st.isEnabled && st.verified !== false, provider: st.provider, model: st.model, features: st.features },
	});
});

// Health check endpoint
app.get("/health", (req, res) => {
	res.status(200).json({
		success: true,
		message: "Mobius Securitization Platform API is healthy",
		version: "2.0.0",
		timestamp: new Date().toISOString(),
	});
});

// Routes
app.get("/", async (req, res) => {
	res.json({
		message: "Welcome to Mobius Securitization Platform",
		description: "Enterprise-grade tokenization platform powered by ERC-3643 with comprehensive compliance for UAE, Singapore, and Switzerland jurisdictions",
		version: "2.0.0"
	});
});

// 404 for unknown API routes (JSON instead of Express' HTML page)
app.use("/api", (req, res) => {
	res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
});

// Global error handler — turns multer/upload and other errors into JSON the frontend can show.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
	let status = err.statusCode || err.status || 500;
	let message = err.message || "Something went wrong";

	if (err.name === "MulterError") {
		status = 400;
		const multerMessages = {
			LIMIT_FILE_SIZE: "File is too large. Maximum size is 10 MB per file.",
			LIMIT_FILE_COUNT: "Too many files. Please upload fewer files at once.",
			LIMIT_UNEXPECTED_FILE: `Unexpected upload field "${err.field}".`,
		};
		message = multerMessages[err.code] || message;
	} else if (err.name === "CastError") {
		status = 400;
		message = `Invalid ${err.path || "id"}: "${err.value}"`;
	} else if (err.name === "ValidationError") {
		status = 400;
		message = Object.values(err.errors || {}).map((e) => e.message).join("; ") || message;
	} else if (err.name === "MongoServerSelectionError" || err.name === "MongooseServerSelectionError" || /buffering timed out/i.test(message)) {
		status = 503;
		message = "Database is unreachable. Please try again shortly.";
	} else if (err.type === "entity.too.large") {
		status = 413;
		message = "Request is too large.";
	} else if (/only images|not an image/i.test(message)) {
		status = 400;
	} else if (err.code === "ENOSPC") {
		status = 507;
		message = "Server storage is full. Please contact support.";
	}

	// Every error gets a short reference id that appears both in the response and the server log,
	// so a user's screenshot of the error can be matched to the exact log line.
	const errorId = Math.random().toString(36).slice(2, 10).toUpperCase();
	const who = req.user?.userId || req.user?._id || "guest";
	if (status >= 500) console.error(`[ERROR ${errorId}]`, req.method, req.originalUrl, `user=${who}`, err);
	else console.warn(`[WARN ${errorId}] ${status} ${req.method} ${req.originalUrl} user=${who} — ${message}`);
	if (res.headersSent) return;
	res.status(status).json({
		success: false,
		status: status < 500 ? "fail" : "error",
		message,
		code: err.code || err.name || undefined,
		errorId,
	});
});

// Export app for testing
module.exports = app;

// Start server only when running directly
if (require.main === module) {
	const http = require('http');
	const WebSocketServer = require('./websocket-server');

	const server = http.createServer(app);

	// Initialize WebSocket server
	const wsServer = new WebSocketServer(server);

	// Setup chat WebSocket functionality using our chat controller
	const { handleWebSocket } = require('./controllers/chat/chatController');
	handleWebSocket(wsServer.io);

	// Make WebSocket server available in app context
	app.set('wsServer', wsServer);

	server.listen(port, () => {
		const protocol =
			process.env.HTTPS === "true" || process.env.NODE_ENV === "production"
				? "https"
				: "http";
		const { address, port } = server.address();
		const host = address === "::" ? "127.0.0.1" : address;
		console.log(`🚀 TAMMAT Visa Services Platform listening at ${protocol}://${host}:${port}`);
		console.log(`🔌 WebSocket server available at ws://${host}:${port}`);
		const ai = require('./services/openaiService');
		ai.verify().then((ok) => {
			const st = ai.getUsageStats();
			console.log(ok
				? `🤖 AI Features: Enabled (${st.provider}, ${st.model})`
				: `🤖 AI Features: NOT WORKING (${st.provider}) — ${st.lastError || 'no API key configured'}`);
		});
		console.log(`📋 Services Catalog: ${require('./services/catalogLoader').getStats().totalServices} services available`);
	});

	// Connect to MongoDB
	const DATABASE_URL = process.env.DB_URL || "mongodb://127.0.0.1" + ":27017";
	const DATABASE = process.env.DB || "tammat";

	db(DATABASE_URL, DATABASE);
}
