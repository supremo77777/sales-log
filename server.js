const path = require('path');
// Load environment variables from .env (MONGODB_URI, PORT, etc.)
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const mongoose = require('mongoose');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const MONGODB_URI = process.env.MONGODB_URI;

const PUBLIC_DIR = path.join(__dirname, 'public');
// Old JSON storage file — only used once to import existing records into MongoDB
const LEGACY_DATA_FILE = path.join(__dirname, 'data.json');

// Default store owner account (simple & beginner-friendly authentication)
const OWNER_ACCOUNT = {
  username: 'admin',
  password: 'password123',
};

// Allowed categories and payment statuses for validation
const VALID_SALES_CATEGORIES = ['Snacks', 'Drinks', 'Groceries', 'Load/Bills', 'Others'];
const VALID_PAYMENT_STATUSES = ['Cash', 'GCash', 'Utang'];
const VALID_EXPENSE_CATEGORIES = [
  'Pamimili / Restock',
  'Pamasahe / Delivery',
  'Kuryente / Bills',
  'Others',
];

// In-memory store for active session tokens
const activeSessions = new Map();
const SESSION_COOKIE_NAME = 'sari_session';

app.use(express.json());

// ============================================================================
// MongoDB Models (Mongoose Schemas)
// ============================================================================

/**
 * Converts MongoDB's `_id` into a plain string `id` when sending JSON,
 * so public/script.js keeps working exactly as before.
 */
const toJSONOptions = {
  virtuals: true,
  versionKey: false,
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    return ret;
  },
};

const saleSchema = new mongoose.Schema(
  {
    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    itemName: { type: String, required: true, trim: true },
    category: { type: String, enum: VALID_SALES_CATEGORIES, default: 'Others' },
    quantity: { type: Number, required: true, min: 1 },
    costPrice: { type: Number, required: true, min: 0 },
    sellingPrice: { type: Number, required: true, min: 0 },
    totalCost: { type: Number, required: true },
    totalSales: { type: Number, required: true },
    profit: { type: Number, required: true },
    paymentStatus: { type: String, enum: VALID_PAYMENT_STATUSES, default: 'Cash' },
    legacyId: { type: String }, // original UUID from data.json (if imported)
  },
  { timestamps: true, toJSON: toJSONOptions }
);

const expenseSchema = new mongoose.Schema(
  {
    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    description: { type: String, required: true, trim: true },
    category: { type: String, enum: VALID_EXPENSE_CATEGORIES, default: 'Pamimili / Restock' },
    quantityUnit: { type: String, default: '1 item' },
    totalCost: { type: Number, required: true, min: 0 },
    notes: { type: String, default: '' },
    legacyId: { type: String },
  },
  { timestamps: true, toJSON: toJSONOptions }
);

const Sale = mongoose.model('Sale', saleSchema);
const Expense = mongoose.model('Expense', expenseSchema);

// ============================================================================
// Helper Functions: Session & Cookie Handling
// ============================================================================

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

function getAuthenticatedSession(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  return activeSessions.get(token) || null;
}

function requireApiAuth(req, res, next) {
  const session = getAuthenticatedSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized. Please log in first.' });
  }
  req.user = session;
  next();
}

function roundPeso(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Checks if a URL :id is a valid MongoDB ObjectId (prevents CastError crashes).
 */
function isValidId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

/**
 * Wraps async route handlers so database errors return a clean 500 response.
 */
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error('Database error:', err);
    res.status(500).json({ error: 'Database error. Please try again.' });
  });
};

// ============================================================================
// Input Validators for Sales (Benta) & Expenses (Gastos / Pamimili)
// ============================================================================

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
  if (!VALID_SALES_CATEGORIES.includes(category)) {
    return { error: 'Please select a valid sales category.' };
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
  if (!VALID_PAYMENT_STATUSES.includes(paymentStatus)) {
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

function validateExpenseInput(body) {
  const date = typeof body.date === 'string' ? body.date.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : 'Pamimili / Restock';
  const quantityUnit = typeof body.quantityUnit === 'string' ? body.quantityUnit.trim() : '';
  const totalCost = Number(body.totalCost);
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { error: 'Please provide a valid date (YYYY-MM-DD).' };
  }
  if (!description) {
    return { error: 'Item / Description is required.' };
  }
  if (!VALID_EXPENSE_CATEGORIES.includes(category)) {
    return { error: 'Please select a valid expense category.' };
  }
  if (!Number.isFinite(totalCost) || totalCost < 0) {
    return { error: 'Total Cost must be 0 or greater.' };
  }

  return {
    data: {
      date,
      description,
      category,
      quantityUnit: quantityUnit || '1 item',
      totalCost: roundPeso(totalCost),
      notes,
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

app.use(express.static(PUBLIC_DIR));

// ============================================================================
// Authentication API Endpoints
// ============================================================================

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

  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400`
  );

  return res.json({ ok: true, username: OWNER_ACCOUNT.username, token });
});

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

app.get('/api/auth/me', requireApiAuth, (req, res) => {
  return res.json({ authenticated: true, username: req.user.username });
});

// ============================================================================
// Protected Sales (Benta) REST API Endpoints (/api/sales)
// ============================================================================

app.get(
  '/api/sales',
  requireApiAuth,
  asyncHandler(async (req, res) => {
    const sales = await Sale.find().sort({ date: -1, createdAt: -1 });
    res.json(sales); // toJSON transform adds `id`
  })
);

app.post(
  '/api/sales',
  requireApiAuth,
  asyncHandler(async (req, res) => {
    const { error, data } = validateSaleInput(req.body || {});
    if (error) return res.status(400).json({ error });

    const newSale = await Sale.create(data);
    res.status(201).json(newSale);
  })
);

app.put(
  '/api/sales/:id',
  requireApiAuth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(404).json({ error: 'Sale record not found.' });

    const existing = await Sale.findById(id);
    if (!existing) return res.status(404).json({ error: 'Sale record not found.' });

    // Merge existing values so partial updates (like Mark as Paid) work
    const { error, data } = validateSaleInput({ ...existing.toObject(), ...(req.body || {}) });
    if (error) return res.status(400).json({ error });

    existing.set(data);
    await existing.save();
    res.json(existing);
  })
);

app.delete(
  '/api/sales/:id',
  requireApiAuth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(404).json({ error: 'Sale record not found.' });

    const removed = await Sale.findByIdAndDelete(id);
    if (!removed) return res.status(404).json({ error: 'Sale record not found.' });

    res.json({ ok: true, id });
  })
);

// ============================================================================
// Protected Expenses (Gastos / Pamimili) REST API Endpoints (/api/expenses)
// ============================================================================

app.get(
  '/api/expenses',
  requireApiAuth,
  asyncHandler(async (req, res) => {
    const expenses = await Expense.find().sort({ date: -1, createdAt: -1 });
    res.json(expenses);
  })
);

app.post(
  '/api/expenses',
  requireApiAuth,
  asyncHandler(async (req, res) => {
    const { error, data } = validateExpenseInput(req.body || {});
    if (error) return res.status(400).json({ error });

    const newExpense = await Expense.create(data);
    res.status(201).json(newExpense);
  })
);

app.put(
  '/api/expenses/:id',
  requireApiAuth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(404).json({ error: 'Expense record not found.' });

    const existing = await Expense.findById(id);
    if (!existing) return res.status(404).json({ error: 'Expense record not found.' });

    const { error, data } = validateExpenseInput({ ...existing.toObject(), ...(req.body || {}) });
    if (error) return res.status(400).json({ error });

    existing.set(data);
    await existing.save();
    res.json(existing);
  })
);

app.delete(
  '/api/expenses/:id',
  requireApiAuth,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(404).json({ error: 'Expense record not found.' });

    const removed = await Expense.findByIdAndDelete(id);
    if (!removed) return res.status(404).json({ error: 'Expense record not found.' });

    res.json({ ok: true, id });
  })
);

// ============================================================================
// One-Time Import: Copy existing data.json records into MongoDB
// Runs only when both MongoDB collections are still empty, so it never duplicates.
// ============================================================================

async function importLegacyDataIfNeeded() {
  if (!fs.existsSync(LEGACY_DATA_FILE)) return;

  const [salesCount, expensesCount] = await Promise.all([
    Sale.estimatedDocumentCount(),
    Expense.estimatedDocumentCount(),
  ]);
  if (salesCount > 0 || expensesCount > 0) return;

  let parsed;
  try {
    const raw = fs.readFileSync(LEGACY_DATA_FILE, 'utf8').trim();
    if (!raw) return;
    parsed = JSON.parse(raw);
  } catch (err) {
    console.warn('Skipping data.json import (could not parse file):', err.message);
    return;
  }

  // Supports both old formats: [ ...sales ] or { sales: [], expenses: [] }
  const legacySales = Array.isArray(parsed) ? parsed : parsed.sales || [];
  const legacyExpenses = Array.isArray(parsed) ? [] : parsed.expenses || [];

  const toTimestamps = (rec) => ({
    legacyId: rec.id,
    createdAt: rec.createdAt ? new Date(rec.createdAt) : undefined,
    updatedAt: rec.updatedAt ? new Date(rec.updatedAt) : undefined,
  });

  const salesDocs = legacySales
    .map((rec) => {
      const { data } = validateSaleInput(rec);
      return data ? { ...data, ...toTimestamps(rec) } : null;
    })
    .filter(Boolean);

  const expenseDocs = legacyExpenses
    .map((rec) => {
      const { data } = validateExpenseInput(rec);
      return data ? { ...data, ...toTimestamps(rec) } : null;
    })
    .filter(Boolean);

  if (salesDocs.length) await Sale.insertMany(salesDocs);
  if (expenseDocs.length) await Expense.insertMany(expenseDocs);

  if (salesDocs.length || expenseDocs.length) {
    console.log(
      `Imported ${salesDocs.length} sale(s) and ${expenseDocs.length} expense(s) from data.json into MongoDB.`
    );
  }
}

// ============================================================================
// Startup: Connect to MongoDB first, then start the Express server
// ============================================================================

async function startServer() {
  if (!MONGODB_URI) {
    console.error('Missing MONGODB_URI. Add it to your .env file (local) or Render Environment settings.');
    process.exit(1);
  }

  try {
    await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    console.log('Connected to MongoDB');

    await importLegacyDataIfNeeded();

    app.listen(PORT, HOST, () => {
      console.log(`Sari-Sari Store Sales & Profit Log running at http://localhost:${PORT} (bound to ${HOST})`);
    });
  } catch (err) {
    console.error('Failed to connect to MongoDB:', err.message);
    process.exit(1);
  }
}

startServer();
