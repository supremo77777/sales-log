const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

// Path to the local JSON file where all sales records are persisted
const DATA_FILE = path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Default store owner account (simple & beginner-friendly authentication)
const OWNER_ACCOUNT = {
  username: 'admin',
  password: 'password123',
};

// Allowed categories and payment statuses for basic validation
const VALID_CATEGORIES = ['Snacks', 'Drinks', 'Groceries', 'Load/Bills', 'Others'];
const VALID_STATUSES = ['Cash', 'GCash', 'Utang'];

// In-memory store for active session tokens (cleared when the server restarts or user logs out)
const activeSessions = new Map();
const SESSION_COOKIE_NAME = 'sari_session';

// Middleware to parse JSON request bodies
app.use(express.json());

// ============================================================================
// Helper Functions: Data Persistence (data.json)
// ============================================================================

/**
 * Ensures data.json exists and reads all sales records safely.
 */
function readSalesData() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify([], null, 2), 'utf8');
      return [];
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8').trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Error reading data.json:', error);
    return [];
  }
}

/**
 * Writes the updated array of sales records to data.json with readable formatting.
 */
function writeSalesData(sales) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(sales, null, 2), 'utf8');
}

// ============================================================================
// Helper Functions: Simple Session & Cookie Handling (No extra packages needed)
// ============================================================================

/**
 * Parses the Cookie header string into a key-value object.
 */
function parseCookies(req) {
  const cookieHeader = req.headers.cookie;
  const cookies = {};
  if (!cookieHeader) return cookies;

  cookieHeader.split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index > -1) {
      const key = part.slice(0, index).trim();
      const value = decodeURIComponent(part.slice(index + 1).trim());
      cookies[key] = value;
    }
  });
  return cookies;
}

/**
 * Extracts the session token from either the HttpOnly cookie or Authorization header.
 */
function getSessionToken(req) {
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }

  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  return null;
}

/**
 * Checks whether the current request has a valid active session.
 */
function getAuthenticatedSession(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  return activeSessions.get(token) || null;
}

/**
 * Middleware that protects API routes (/api/sales).
 */
function requireApiAuth(req, res, next) {
  const session = getAuthenticatedSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized. Please log in first.' });
  }
  req.user = session;
  next();
}

/**
 * Rounds currency values cleanly to 2 decimal places.
 */
function roundPeso(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Validates and builds a clean sale record from request body input.
 */
function validateSaleInput(body) {
  const date = typeof body.date === 'string' ? body.date.trim() : '';
  const itemName = typeof body.itemName === 'string' ? body.itemName.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : 'Others';
  const quantity = Number(body.quantity);
  const costPrice = Number(body.costPrice);
  const sellingPrice = Number(body.sellingPrice);
  const paymentStatus = typeof body.paymentStatus === 'string' ? body.paymentStatus.trim() : 'Cash';

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { error: 'Please provide a valid date (YYYY-MM-DD).' };
  }
  if (!itemName) {
    return { error: 'Item Name is required.' };
  }
  if (!VALID_CATEGORIES.includes(category)) {
    return { error: 'Please select a valid category.' };
  }
  if (!Number.isInteger(quantity) || quantity < 1) {
    return { error: 'Quantity must be a whole number of at least 1.' };
  }
  if (!Number.isFinite(costPrice) || costPrice < 0) {
    return { error: 'Cost Price (Puhunan) must be 0 or greater.' };
  }
  if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
    return { error: 'Selling Price (Benta) must be 0 or greater.' };
  }
  if (!VALID_STATUSES.includes(paymentStatus)) {
    return { error: 'Payment Status must be Cash, GCash, or Utang.' };
  }

  const cleanCost = roundPeso(costPrice);
  const cleanSell = roundPeso(sellingPrice);
  const totalCost = roundPeso(quantity * cleanCost);
  const totalSales = roundPeso(quantity * cleanSell);
  const profit = roundPeso(totalSales - totalCost);

  return {
    data: {
      date,
      itemName,
      category,
      quantity,
      costPrice: cleanCost,
      sellingPrice: cleanSell,
      totalCost,
      totalSales,
      profit,
      paymentStatus,
    },
  };
}

// ============================================================================
// Page Routes (Redirect unauthenticated users to login.html)
// ============================================================================

app.get(['/', '/index.html'], (req, res) => {
  if (!getAuthenticatedSession(req)) {
    return res.redirect('/login.html');
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/login.html', (req, res) => {
  if (getAuthenticatedSession(req)) {
    return res.redirect('/');
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

// Serve static assets (CSS, JS, etc.) from public/
app.use(express.static(PUBLIC_DIR));

// ============================================================================
// Authentication API Endpoints
// ============================================================================

// POST /api/login — Verify owner credentials and start a session
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};

  if (
    typeof username !== 'string' ||
    typeof password !== 'string' ||
    username.trim() !== OWNER_ACCOUNT.username ||
    password !== OWNER_ACCOUNT.password
  ) {
    return res.status(401).json({
      error: 'Invalid username or password. Please try again.',
    });
  }

  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, {
    username: OWNER_ACCOUNT.username,
    loggedInAt: new Date().toISOString(),
  });

  // Set HttpOnly cookie for seamless browser authentication
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400`
  );

  return res.json({
    ok: true,
    username: OWNER_ACCOUNT.username,
    token,
  });
});

// POST /api/logout — End active session and clear cookie
app.post('/api/logout', (req, res) => {
  const token = getSessionToken(req);
  if (token) {
    activeSessions.delete(token);
  }

  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
  );

  return res.json({ ok: true, message: 'Logged out successfully.' });
});

// GET /api/auth/me — Check current session status
app.get('/api/auth/me', requireApiAuth, (req, res) => {
  return res.json({
    authenticated: true,
    username: req.user.username,
  });
});

// ============================================================================
// Protected Sales REST API Endpoints (/api/sales)
// ============================================================================

// GET /api/sales — Return all saved sales records (newest first)
app.get('/api/sales', requireApiAuth, (req, res) => {
  const sales = readSalesData();
  sales.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
  return res.json(sales);
});

// POST /api/sales — Create a new sales record and persist to data.json
app.post('/api/sales', requireApiAuth, (req, res) => {
  const { error, data } = validateSaleInput(req.body || {});
  if (error) {
    return res.status(400).json({ error });
  }

  const sales = readSalesData();
  const now = new Date().toISOString();
  const newRecord = {
    id: crypto.randomUUID(),
    ...data,
    createdAt: now,
    updatedAt: now,
  };

  sales.push(newRecord);
  writeSalesData(sales);

  return res.status(201).json(newRecord);
});

// PUT /api/sales/:id — Update an existing record (full edit or Mark as Paid)
app.put('/api/sales/:id', requireApiAuth, (req, res) => {
  const { id } = req.params;
  const sales = readSalesData();
  const index = sales.findIndex((item) => item.id === id);

  if (index === -1) {
    return res.status(404).json({ error: 'Sale record not found.' });
  }

  // Merge existing values so partial updates (like Mark as Paid) work effortlessly
  const mergedInput = {
    ...sales[index],
    ...(req.body || {}),
  };

  const { error, data } = validateSaleInput(mergedInput);
  if (error) {
    return res.status(400).json({ error });
  }

  const updatedRecord = {
    ...sales[index],
    ...data,
    updatedAt: new Date().toISOString(),
  };

  sales[index] = updatedRecord;
  writeSalesData(sales);

  return res.json(updatedRecord);
});

// DELETE /api/sales/:id — Delete a sales record from data.json
app.delete('/api/sales/:id', requireApiAuth, (req, res) => {
  const { id } = req.params;
  const sales = readSalesData();
  const index = sales.findIndex((item) => item.id === id);

  if (index === -1) {
    return res.status(404).json({ error: 'Sale record not found.' });
  }

  const [removed] = sales.splice(index, 1);
  writeSalesData(sales);

  return res.json({ ok: true, id: removed.id });
});

// Ensure data.json exists at startup
readSalesData();

app.listen(PORT, () => {
  console.log(`Sari-Sari Store Sales & Profit Log running at http://localhost:${PORT}`);
});
