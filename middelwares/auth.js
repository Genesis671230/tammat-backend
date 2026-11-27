const jwt = require("jsonwebtoken");

const auth = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.split(" ")[1] : authHeader;

    if (!token) {
      return res.status(401).json({ 
        success: false,
        message: "Authentication failed, Token missing" 
      });
    }

    const secret = process.env.JWT_SECRET || "your-secret-key-change-in-production";
    const decoded = jwt.verify(token, secret);
    req.user = decoded;
    req.user._id = decoded.userId;
    next();
  } catch (err) {
    console.log(err,"here is error");
    return res.status(401).json({ 
      success: false,
      message: "Authentication failed. Invalid token." 
    });
  }
};

const requireRole = (...roles) => (req, res, next) => {
  const role = req.user?.role || req.auth?.role;
  if (!role || !roles.includes(role)) {
    return res.status(403).json({ 
      success: false,
      message: "Forbidden: insufficient role" 
    });
  }
  next();
};

// Attaches req.user when a valid token is present, but never rejects the request.
const optionalAuth = (req, res, next) => {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.split(" ")[1] : authHeader;
  if (!token) return next();
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || "your-secret-key-change-in-production");
    req.user = decoded;
    req.user._id = decoded.userId;
  } catch (_) {
    // invalid/expired token on a public route: continue anonymously
  }
  next();
};

module.exports = auth;
module.exports.requireRole = requireRole;
module.exports.optionalAuth = optionalAuth;
module.exports.protect = auth;
