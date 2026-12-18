const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

// Path to the local JSON file where both sales and expenses are persisted
const DATA_FILE = path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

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

// Middleware to parse JSON request bodies
app.use(express.json());

// ============================================================================
// Helper Functions: Safe Data Storage & Migration (data.json)
// Format: { "sales": [], "expenses": [] }
// ============================================================================

/**
 * Reads data.json safely and migrates legacy flat-array sales data automatically
 * into { sales: [...], expenses: [] } without losing any existing records.
 */
function readStoreData() {
  const emptyStore = { sales: [], expenses: [] };

  try {
    if (!fs.existsSync(DATA_FILE)) {
      writeStoreData(emptyStore);
      return emptyStore;
    }

    const raw = fs.readFileSync(DATA_FILE, 'utf8').trim();
    if (!raw) {
      writeStoreData(emptyStore);
      return emptyStore;
    }

    const parsed = JSON.parse(raw);

    // Safe migration: older versions stored an array of sales directly
    if (Array.isArray(parsed)) {
      const migrated = { sales: parsed, expenses: [] };
      writeStoreData(migrated);
      console.log(`Migrated ${parsed.length} existing sales record(s) to new data.json structure.`);
      return migrated;
    }

    // Modern object format: ensure both arrays always exist
    if (parsed && typeof parsed === 'object') {
      const store = {
        sales: Array.isArray(parsed.sales) ? parsed.sales : [],
        expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
      };
      if (!Array.isArray(parsed.sales) || !Array.isArray(parsed.expenses)) {
        writeStoreData(store);
      }
      return store;
    }

    return emptyStore;
  } catch (error) {
    console.error('Error reading data.json:', error);
    return emptyStore;
  }
}

/**
 * Persists { sales, expenses } to data.json with readable formatting.
 */
function writeStoreData(store) {
  const safeStore = {
    sales: Array.isArray(store.sales) ? store.sales : [],
    expenses: Array.isArray(store.expenses) ? store.expenses : [],
  };
  fs.writeFileSync(DATA_FILE, JSON.stringify(safeStore, null, 2), 'utf8');
}

// ============================================================================
// Helper Functions: Simple Session & Cookie Handling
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

function sortByDateDesc(records) {
  return [...records].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
}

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

// Serve static assets (CSS, JS, etc.) from public/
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

  return res.json({
    ok: true,
    username: OWNER_ACCOUNT.username,
    token,
  });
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
  return res.json({
    authenticated: true,
    username: req.user.username,
  });
});

// ============================================================================
// Protected Sales (Benta) REST API Endpoints (/api/sales)
// ============================================================================

app.get('/api/sales', requireApiAuth, (req, res) => {
  const store = readStoreData();
  return res.json(sortByDateDesc(store.sales));
});

app.post('/api/sales', requireApiAuth, (req, res) => {
  const { error, data } = validateSaleInput(req.body || {});
  if (error) {
    return res.status(400).json({ error });
  }

  const store = readStoreData();
  const now = new Date().toISOString();
  const newRecord = {
    id: crypto.randomUUID(),
    ...data,
    createdAt: now,
    updatedAt: now,
  };

  store.sales.push(newRecord);
  writeStoreData(store);

  return res.status(201).json(newRecord);
});

app.put('/api/sales/:id', requireApiAuth, (req, res) => {
  const { id } = req.params;
  const store = readStoreData();
  const index = store.sales.findIndex((item) => item.id === id);

  if (index === -1) {
    return res.status(404).json({ error: 'Sale record not found.' });
  }

  const mergedInput = {
    ...store.sales[index],
    ...(req.body || {}),
  };

  const { error, data } = validateSaleInput(mergedInput);
  if (error) {
    return res.status(400).json({ error });
  }

  const updatedRecord = {
    ...store.sales[index],
    ...data,
    updatedAt: new Date().toISOString(),
  };

  store.sales[index] = updatedRecord;
  writeStoreData(store);

  return res.json(updatedRecord);
});

app.delete('/api/sales/:id', requireApiAuth, (req, res) => {
  const { id } = req.params;
  const store = readStoreData();
  const index = store.sales.findIndex((item) => item.id === id);

  if (index === -1) {
    return res.status(404).json({ error: 'Sale record not found.' });
  }

  const [removed] = store.sales.splice(index, 1);
  writeStoreData(store);

  return res.json({ ok: true, id: removed.id });
});

// ============================================================================
// Protected Expenses (Gastos / Pamimili) REST API Endpoints (/api/expenses)
// ============================================================================

app.get('/api/expenses', requireApiAuth, (req, res) => {
  const store = readStoreData();
  return res.json(sortByDateDesc(store.expenses));
});

app.post('/api/expenses', requireApiAuth, (req, res) => {
  const { error, data } = validateExpenseInput(req.body || {});
  if (error) {
    return res.status(400).json({ error });
  }

  const store = readStoreData();
  const now = new Date().toISOString();
  const newExpense = {
    id: crypto.randomUUID(),
    ...data,
    createdAt: now,
    updatedAt: now,
  };

  store.expenses.push(newExpense);
  writeStoreData(store);

  return res.status(201).json(newExpense);
});

app.put('/api/expenses/:id', requireApiAuth, (req, res) => {
  const { id } = req.params;
  const store = readStoreData();
  const index = store.expenses.findIndex((item) => item.id === id);

  if (index === -1) {
    return res.status(404).json({ error: 'Expense record not found.' });
  }

  const mergedInput = {
    ...store.expenses[index],
    ...(req.body || {}),
  };

  const { error, data } = validateExpenseInput(mergedInput);
  if (error) {
    return res.status(400).json({ error });
  }

  const updatedExpense = {
    ...store.expenses[index],
    ...data,
    updatedAt: new Date().toISOString(),
  };

  store.expenses[index] = updatedExpense;
  writeStoreData(store);

  return res.json(updatedExpense);
});

app.delete('/api/expenses/:id', requireApiAuth, (req, res) => {
  const { id } = req.params;
  const store = readStoreData();
  const index = store.expenses.findIndex((item) => item.id === id);

  if (index === -1) {
    return res.status(404).json({ error: 'Expense record not found.' });
  }

  const [removed] = store.expenses.splice(index, 1);
  writeStoreData(store);

  return res.json({ ok: true, id: removed.id });
});

// Ensure data.json exists and migrate legacy format on startup
readStoreData();

app.listen(PORT, HOST, () => {
  console.log(`Sari-Sari Store Sales & Profit Log running at http://localhost:${PORT} (bound to ${HOST})`);
});
