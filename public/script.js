/* ============================================================================
   Sari-Sari Store Sales & Profit Log — Frontend Logic
   Supports Login, Benta (Sales), Gastos / Pamimili (Expenses),
   Weekly & Monthly Profit Tracker, Dynamic 3-Bar Chart, and CSV Export.
   ============================================================================ */

const SALES_CATEGORIES = ['Snacks', 'Drinks', 'Groceries', 'Load/Bills', 'Others'];
const EXPENSE_CATEGORIES = [
  'Pamimili / Restock',
  'Pamasahe / Delivery',
  'Kuryente / Bills',
  'Others',
];

// Currency formatter for Philippine Peso (₱)
const pesoFormatter = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatPeso(amount, showPlus = false) {
  const num = Number(amount) || 0;
  const sign = num < 0 ? '-' : showPlus && num > 0 ? '+' : '';
  return `${sign}₱${pesoFormatter.format(Math.abs(num))}`;
}

function roundPeso(amount) {
  return Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
}

// ============================================================================
// Local Date, ISO Week & Month Helpers (Timezone-safe)
// ============================================================================

function toISODate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseISODate(isoStr) {
  const [y, m, d] = isoStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function getTodayISO() {
  return toISODate(new Date());
}

function getCurrentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Converts a local Date into an ISO 8601 week string (YYYY-Www), e.g. "2026-W51".
 */
function getISOWeekString(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dayNum = d.getDay() || 7; // Mon=1..Sun=7
  d.setDate(d.getDate() + 4 - dayNum); // Nearest Thursday decides the ISO year
  const yearStart = new Date(d.getFullYear(), 0, 1);
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Returns the Monday local Date for an ISO 8601 week string (YYYY-Www).
 */
function getMondayFromISOWeek(isoWeekStr) {
  const match = /^(\d{4})-W(\d{2})$/.exec(isoWeekStr || '');
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  const jan4 = new Date(year, 0, 4);
  const jan4Day = jan4.getDay() || 7;
  const week1Monday = new Date(year, 0, 4 - (jan4Day - 1));
  const targetMonday = new Date(week1Monday);
  targetMonday.setDate(week1Monday.getDate() + (week - 1) * 7);
  return targetMonday;
}

function formatShortRange(startDate, endDate) {
  const startMonth = startDate.toLocaleDateString('en-US', { month: 'short' });
  const endMonth = endDate.toLocaleDateString('en-US', { month: 'short' });
  const startDay = startDate.getDate();
  const endDay = endDate.getDate();
  const year = endDate.getFullYear();

  if (startMonth === endMonth) {
    return `${startMonth} ${startDay} – ${endDay}, ${year}`;
  }
  return `${startMonth} ${startDay} – ${endMonth} ${endDay}, ${year}`;
}

function formatDisplayDate(isoStr) {
  const d = parseISODate(isoStr);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text ?? '';
  return div.innerHTML;
}

/**
 * Builds complete period metadata, comparison range, and chart buckets
 * for either Weekly View (Mon–Sun) or Monthly View (Week 1–Week 5).
 */
function getPeriodInfo(mode, weekVal, monthVal) {
  const todayISO = getTodayISO();

  if (mode === 'weekly') {
    const monday = getMondayFromISOWeek(weekVal) || getMondayFromISOWeek(getISOWeekString(new Date()));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);

    const prevMonday = new Date(monday);
    prevMonday.setDate(monday.getDate() - 7);
    const prevSunday = new Date(monday);
    prevSunday.setDate(monday.getDate() - 1);

    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const buckets = dayNames.map((dayName, idx) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + idx);
      const iso = toISODate(d);
      const monthShort = d.toLocaleDateString('en-US', { month: 'short' });
      return {
        label: dayName,
        subLabel: String(d.getDate()),
        tooltipTitle: `${dayName}, ${monthShort} ${d.getDate()}`,
        startISO: iso,
        endISO: iso,
        isCurrent: iso === todayISO,
      };
    });

    const rangeText = formatShortRange(monday, sunday);
    return {
      mode: 'weekly',
      code: getISOWeekString(monday),
      label: `Week of ${rangeText}`,
      shortLabel: rangeText,
      startISO: toISODate(monday),
      endISO: toISODate(sunday),
      prevStartISO: toISODate(prevMonday),
      prevEndISO: toISODate(prevSunday),
      prevLabel: 'prev week',
      chartTitle: 'Daily Benta, Gastos & Tubo',
      chartSubtitle: `Monday – Sunday (${rangeText})`,
      buckets,
    };
  }

  // Monthly View
  const match = /^(\d{4})-(\d{2})$/.exec(monthVal || '');
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const monthIndex = match ? Number(match[2]) - 1 : now.getMonth();

  const startDate = new Date(year, monthIndex, 1);
  const endDate = new Date(year, monthIndex + 1, 0);
  const daysInMonth = endDate.getDate();

  const prevStartDate = new Date(year, monthIndex - 1, 1);
  const prevEndDate = new Date(year, monthIndex, 0);

  const monthName = startDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const monthShort = startDate.toLocaleDateString('en-US', { month: 'short' });

  // Divide month cleanly into Week 1 – Week 5
  const weekRanges = [
    [1, 7],
    [8, 14],
    [15, 21],
    [22, 28],
    [29, daysInMonth],
  ];

  const buckets = weekRanges.map(([startDay, endDay], idx) => {
    if (startDay > daysInMonth) {
      return {
        label: `Wk ${idx + 1}`,
        subLabel: '—',
        tooltipTitle: `Week ${idx + 1} (No days)`,
        startISO: '9999-12-31',
        endISO: '0000-01-01',
        isCurrent: false,
      };
    }

    const sISO = toISODate(new Date(year, monthIndex, startDay));
    const eISO = toISODate(new Date(year, monthIndex, endDay));
    const sub = startDay === endDay ? `${startDay}` : `${startDay}–${endDay}`;
    return {
      label: `Wk ${idx + 1}`,
      subLabel: sub,
      tooltipTitle: `Week ${idx + 1} (${monthShort} ${sub})`,
      startISO: sISO,
      endISO: eISO,
      isCurrent: todayISO >= sISO && todayISO <= eISO,
    };
  });

  return {
    mode: 'monthly',
    code: `${year}-${String(monthIndex + 1).padStart(2, '0')}`,
    label: monthName,
    shortLabel: monthName,
    startISO: toISODate(startDate),
    endISO: toISODate(endDate),
    prevStartISO: toISODate(prevStartDate),
    prevEndISO: toISODate(prevEndDate),
    prevLabel: 'prev month',
    chartTitle: 'Weekly Benta, Gastos & Tubo',
    chartSubtitle: `Week 1 – Week 5 (${monthName})`,
    buckets,
  };
}

// ============================================================================
// Page Router: Initialize Login Page OR Dashboard Page
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  if (document.getElementById('loginForm')) {
    initLoginPage();
  } else if (document.getElementById('salesForm')) {
    initDashboardPage();
  }
});

// ============================================================================
// LOGIN PAGE LOGIC
// ============================================================================

function initLoginPage() {
  const form = document.getElementById('loginForm');
  const usernameInput = document.getElementById('username');
  const passwordInput = document.getElementById('password');
  const togglePasswordBtn = document.getElementById('togglePasswordBtn');
  const loginError = document.getElementById('loginError');
  const loginErrorText = document.getElementById('loginErrorText');
  const submitBtn = document.getElementById('loginSubmitBtn');

  togglePasswordBtn.addEventListener('click', () => {
    const isHidden = passwordInput.type === 'password';
    passwordInput.type = isHidden ? 'text' : 'password';
    togglePasswordBtn.textContent = isHidden ? 'Hide' : 'Show';
    togglePasswordBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
    togglePasswordBtn.setAttribute('aria-pressed', String(isHidden));
  });

  function showError(message) {
    loginErrorText.textContent = message;
    loginError.classList.remove('hidden');
  }

  function hideError() {
    loginError.classList.add('hidden');
  }

  usernameInput.addEventListener('input', hideError);
  passwordInput.addEventListener('input', hideError);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideError();

    const username = usernameInput.value.trim();
    const password = passwordInput.value;

    if (!username || !password) {
      showError('Please enter both username and password.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in...';

    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });

      const result = await response.json();

      if (!response.ok) {
        showError(result.error || 'Invalid username or password.');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign In to Dashboard';
        return;
      }

      window.location.href = '/';
    } catch (err) {
      showError('Cannot reach the server. Make sure the backend is running.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In to Dashboard';
    }
  });
}

// ============================================================================
// DASHBOARD PAGE LOGIC
// ============================================================================

function initDashboardPage() {
  // Application State
  let allSales = [];
  let allExpenses = [];
  let periodMode = 'weekly'; // 'weekly' | 'monthly'
  let selectedWeekValue = getISOWeekString(new Date());
  let selectedMonthValue = getCurrentMonthValue();
  let activeEntryTab = 'sales'; // 'sales' | 'expenses'
  let activeHistoryTab = 'sales'; // 'sales' | 'expenses'
  let pendingDelete = null; // { type: 'sale' | 'expense', id: string }
  let toastTimer = null;

  // Header DOM
  const todayDateLabel = document.getElementById('todayDateLabel');
  const ownerNameEl = document.getElementById('ownerName');
  const logoutBtn = document.getElementById('logoutBtn');

  // Period Control Bar DOM
  const viewWeeklyBtn = document.getElementById('viewWeeklyBtn');
  const viewMonthlyBtn = document.getElementById('viewMonthlyBtn');
  const periodReadableLabel = document.getElementById('periodReadableLabel');
  const prevPeriodBtn = document.getElementById('prevPeriodBtn');
  const nextPeriodBtn = document.getElementById('nextPeriodBtn');
  const weekPickerInput = document.getElementById('weekPickerInput');
  const monthPickerInput = document.getElementById('monthPickerInput');
  const currentPeriodBtn = document.getElementById('currentPeriodBtn');

  // KPI DOM
  const kpiTotalSales = document.getElementById('kpiTotalSales');
  const kpiSalesDiffBadge = document.getElementById('kpiSalesDiffBadge');
  const kpiPrevPeriodSales = document.getElementById('kpiPrevPeriodSales');
  const kpiTotalExpenses = document.getElementById('kpiTotalExpenses');
  const kpiExpensesCount = document.getElementById('kpiExpensesCount');
  const kpiItemProfit = document.getElementById('kpiItemProfit');
  const kpiItemCost = document.getElementById('kpiItemCost');
  const kpiProfitMargin = document.getElementById('kpiProfitMargin');
  const kpiNetCashFlow = document.getElementById('kpiNetCashFlow');
  const kpiNetCashFlowNote = document.getElementById('kpiNetCashFlowNote');
  const kpiUnpaidUtang = document.getElementById('kpiUnpaidUtang');
  const kpiUnpaidCount = document.getElementById('kpiUnpaidCount');

  // Chart & Highlights DOM
  const chartTitle = document.getElementById('chartTitle');
  const chartSubtitle = document.getElementById('chartSubtitle');
  const chartGridlines = document.getElementById('chartGridlines');
  const periodBarChart = document.getElementById('periodBarChart');
  const topSellingLabel = document.getElementById('topSellingLabel');
  const topSellingItem = document.getElementById('topSellingItem');
  const topSellingMeta = document.getElementById('topSellingMeta');
  const mostProfitableLabel = document.getElementById('mostProfitableLabel');
  const mostProfitableItem = document.getElementById('mostProfitableItem');
  const mostProfitableMeta = document.getElementById('mostProfitableMeta');

  // Entry Tabs & Panels
  const entryTabSales = document.getElementById('entryTabSales');
  const entryTabExpenses = document.getElementById('entryTabExpenses');
  const salesFormPanel = document.getElementById('salesFormPanel');
  const expensesFormPanel = document.getElementById('expensesFormPanel');

  // Benta (Sales) Form DOM
  const salesForm = document.getElementById('salesForm');
  const salesFormTitle = document.getElementById('salesFormTitle');
  const salesEditBanner = document.getElementById('salesEditBanner');
  const cancelSalesEditBannerBtn = document.getElementById('cancelSalesEditBannerBtn');
  const salesFormError = document.getElementById('salesFormError');
  const salesFormErrorText = document.getElementById('salesFormErrorText');
  const editSaleId = document.getElementById('editSaleId');
  const saleDateInput = document.getElementById('saleDate');
  const saleCategoryInput = document.getElementById('saleCategory');
  const itemNameInput = document.getElementById('itemName');
  const quantityInput = document.getElementById('quantity');
  const paymentStatusInput = document.getElementById('paymentStatus');
  const costPriceInput = document.getElementById('costPrice');
  const sellingPriceInput = document.getElementById('sellingPrice');
  const previewCost = document.getElementById('previewCost');
  const previewSales = document.getElementById('previewSales');
  const previewProfit = document.getElementById('previewProfit');
  const submitSaleBtn = document.getElementById('submitSaleBtn');
  const cancelSalesEditBtn = document.getElementById('cancelSalesEditBtn');

  // Gastos / Pamimili (Expenses) Form DOM
  const expensesForm = document.getElementById('expensesForm');
  const expenseFormTitle = document.getElementById('expenseFormTitle');
  const expenseEditBanner = document.getElementById('expenseEditBanner');
  const cancelExpenseEditBannerBtn = document.getElementById('cancelExpenseEditBannerBtn');
  const expenseFormError = document.getElementById('expenseFormError');
  const expenseFormErrorText = document.getElementById('expenseFormErrorText');
  const editExpenseId = document.getElementById('editExpenseId');
  const expenseDateInput = document.getElementById('expenseDate');
  const expenseCategoryInput = document.getElementById('expenseCategory');
  const expenseDescriptionInput = document.getElementById('expenseDescription');
  const expenseQtyUnitInput = document.getElementById('expenseQtyUnit');
  const expenseTotalCostInput = document.getElementById('expenseTotalCost');
  const expenseNotesInput = document.getElementById('expenseNotes');
  const submitExpenseBtn = document.getElementById('submitExpenseBtn');
  const cancelExpenseEditBtn = document.getElementById('cancelExpenseEditBtn');

  // History Tabs, Filters & Tables DOM
  const historyTabSales = document.getElementById('historyTabSales');
  const historyTabExpenses = document.getElementById('historyTabExpenses');
  const salesCountPill = document.getElementById('salesCountPill');
  const expensesCountPill = document.getElementById('expensesCountPill');
  const exportCsvBtn = document.getElementById('exportCsvBtn');
  const exportCsvLabel = document.getElementById('exportCsvLabel');
  const searchInput = document.getElementById('searchInput');
  const scopeFilter = document.getElementById('scopeFilter');
  const categoryFilter = document.getElementById('categoryFilter');
  const statusFilter = document.getElementById('statusFilter');
  const salesTableWrap = document.getElementById('salesTableWrap');
  const expensesTableWrap = document.getElementById('expensesTableWrap');
  const salesTableBody = document.getElementById('salesTableBody');
  const expensesTableBody = document.getElementById('expensesTableBody');

  // Delete Modal & Toast DOM
  const deleteModal = document.getElementById('deleteModal');
  const deleteModalTitle = document.getElementById('deleteModalTitle');
  const deleteModalMessage = document.getElementById('deleteModalMessage');
  const cancelDeleteBtn = document.getElementById('cancelDeleteBtn');
  const confirmDeleteBtn = document.getElementById('confirmDeleteBtn');
  const toastEl = document.getElementById('toast');

  // Initialize Dates & Period Pickers
  todayDateLabel.textContent = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  saleDateInput.value = getTodayISO();
  expenseDateInput.value = getTodayISO();
  weekPickerInput.value = selectedWeekValue;
  monthPickerInput.value = selectedMonthValue;

  // --------------------------------------------------------------------------
  // Toast & Authenticated Fetch Helper
  // --------------------------------------------------------------------------

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 2800);
  }

  async function apiRequest(url, options = {}) {
    const response = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });

    if (response.status === 401) {
      window.location.href = '/login.html';
      throw new Error('Session expired');
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'Something went wrong.');
    }
    return data;
  }

  // --------------------------------------------------------------------------
  // Entry Form Tabs (Benta vs. Gastos / Pamimili)
  // --------------------------------------------------------------------------

  function setEntryTab(tab) {
    activeEntryTab = tab;
    const isSales = tab === 'sales';

    entryTabSales.classList.toggle('active', isSales);
    entryTabSales.setAttribute('aria-selected', String(isSales));
    entryTabExpenses.classList.toggle('active', !isSales);
    entryTabExpenses.setAttribute('aria-selected', String(!isSales));

    salesFormPanel.classList.toggle('hidden', !isSales);
    expensesFormPanel.classList.toggle('hidden', isSales);
  }

  entryTabSales.addEventListener('click', () => setEntryTab('sales'));
  entryTabExpenses.addEventListener('click', () => setEntryTab('expenses'));

  // --------------------------------------------------------------------------
  // Period Control Bar (Weekly | Monthly, Pickers, Prev/Next, Current)
  // --------------------------------------------------------------------------

  function setPeriodMode(mode) {
    periodMode = mode;
    const isWeekly = mode === 'weekly';

    viewWeeklyBtn.classList.toggle('active', isWeekly);
    viewWeeklyBtn.setAttribute('aria-selected', String(isWeekly));
    viewMonthlyBtn.classList.toggle('active', !isWeekly);
    viewMonthlyBtn.setAttribute('aria-selected', String(!isWeekly));

    weekPickerInput.classList.toggle('hidden', !isWeekly);
    monthPickerInput.classList.toggle('hidden', isWeekly);
    currentPeriodBtn.textContent = isWeekly ? 'This Week' : 'This Month';

    renderDashboard();
  }

  viewWeeklyBtn.addEventListener('click', () => setPeriodMode('weekly'));
  viewMonthlyBtn.addEventListener('click', () => setPeriodMode('monthly'));

  weekPickerInput.addEventListener('change', () => {
    if (weekPickerInput.value) {
      selectedWeekValue = weekPickerInput.value;
      renderDashboard();
    }
  });

  monthPickerInput.addEventListener('change', () => {
    if (monthPickerInput.value) {
      selectedMonthValue = monthPickerInput.value;
      renderDashboard();
    }
  });

  function shiftPeriod(delta) {
    if (periodMode === 'weekly') {
      const currentMonday =
        getMondayFromISOWeek(selectedWeekValue) || getMondayFromISOWeek(getISOWeekString(new Date()));
      const shifted = new Date(currentMonday);
      shifted.setDate(currentMonday.getDate() + delta * 7);
      selectedWeekValue = getISOWeekString(shifted);
      weekPickerInput.value = selectedWeekValue;
    } else {
      const [y, m] = selectedMonthValue.split('-').map(Number);
      const shifted = new Date(y, m - 1 + delta, 1);
      selectedMonthValue = `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}`;
      monthPickerInput.value = selectedMonthValue;
    }
    renderDashboard();
  }

  prevPeriodBtn.addEventListener('click', () => shiftPeriod(-1));
  nextPeriodBtn.addEventListener('click', () => shiftPeriod(1));

  currentPeriodBtn.addEventListener('click', () => {
    if (periodMode === 'weekly') {
      selectedWeekValue = getISOWeekString(new Date());
      weekPickerInput.value = selectedWeekValue;
    } else {
      selectedMonthValue = getCurrentMonthValue();
      monthPickerInput.value = selectedMonthValue;
    }
    renderDashboard();
  });

  // --------------------------------------------------------------------------
  // Benta (Sales) Form Logic
  // --------------------------------------------------------------------------

  function updateLivePreview() {
    const qty = Math.max(0, Number(quantityInput.value) || 0);
    const cost = Math.max(0, Number(costPriceInput.value) || 0);
    const sell = Math.max(0, Number(sellingPriceInput.value) || 0);

    const totalCost = roundPeso(qty * cost);
    const totalSales = roundPeso(qty * sell);
    const profit = roundPeso(totalSales - totalCost);

    previewCost.textContent = formatPeso(totalCost);
    previewSales.textContent = formatPeso(totalSales);
    previewProfit.textContent = formatPeso(profit);

    previewProfit.classList.toggle('profit-positive', profit >= 0);
    previewProfit.classList.toggle('profit-negative', profit < 0);
  }

  [quantityInput, costPriceInput, sellingPriceInput].forEach((input) => {
    input.addEventListener('input', updateLivePreview);
  });

  function showSalesFormError(msg) {
    salesFormErrorText.textContent = msg;
    salesFormError.classList.remove('hidden');
  }

  function hideSalesFormError() {
    salesFormError.classList.add('hidden');
  }

  function resetSalesForm() {
    editSaleId.value = '';
    salesFormTitle.textContent = 'Log Customer Sale (Benta)';
    submitSaleBtn.textContent = 'Add Sale (Benta)';
    salesEditBanner.classList.add('hidden');
    cancelSalesEditBtn.classList.add('hidden');
    hideSalesFormError();

    salesForm.reset();
    saleDateInput.value = getTodayISO();
    quantityInput.value = '1';
    saleCategoryInput.value = 'Snacks';
    paymentStatusInput.value = 'Cash';
    updateLivePreview();
  }

  function startEditSale(sale) {
    setEntryTab('sales');
    editSaleId.value = sale.id;
    saleDateInput.value = sale.date;
    saleCategoryInput.value = sale.category;
    itemNameInput.value = sale.itemName;
    quantityInput.value = String(sale.quantity);
    costPriceInput.value = String(sale.costPrice);
    sellingPriceInput.value = String(sale.sellingPrice);
    paymentStatusInput.value = sale.paymentStatus;

    salesFormTitle.textContent = 'Edit Customer Sale (Benta)';
    submitSaleBtn.textContent = 'Update Sale';
    salesEditBanner.classList.remove('hidden');
    cancelSalesEditBtn.classList.remove('hidden');
    hideSalesFormError();
    updateLivePreview();

    salesFormPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    itemNameInput.focus();
  }

  cancelSalesEditBtn.addEventListener('click', resetSalesForm);
  cancelSalesEditBannerBtn.addEventListener('click', resetSalesForm);

  salesForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideSalesFormError();

    const payload = {
      date: saleDateInput.value,
      itemName: itemNameInput.value.trim(),
      category: saleCategoryInput.value,
      quantity: Number(quantityInput.value),
      costPrice: Number(costPriceInput.value),
      sellingPrice: Number(sellingPriceInput.value),
      paymentStatus: paymentStatusInput.value,
    };

    if (!payload.date) {
      showSalesFormError('Please select a valid date.');
      return;
    }
    if (!payload.itemName) {
      showSalesFormError('Please enter an Item Name.');
      return;
    }
    if (!Number.isInteger(payload.quantity) || payload.quantity < 1) {
      showSalesFormError('Quantity must be a whole number of at least 1.');
      return;
    }
    if (costPriceInput.value === '' || !Number.isFinite(payload.costPrice) || payload.costPrice < 0) {
      showSalesFormError('Please enter a valid Puhunan (cost price) per unit.');
      return;
    }
    if (sellingPriceInput.value === '' || !Number.isFinite(payload.sellingPrice) || payload.sellingPrice < 0) {
      showSalesFormError('Please enter a valid Benta (selling price) per unit.');
      return;
    }

    const isEditing = Boolean(editSaleId.value);
    submitSaleBtn.disabled = true;
    submitSaleBtn.textContent = isEditing ? 'Updating...' : 'Saving...';

    try {
      if (isEditing) {
        await apiRequest(`/api/sales/${editSaleId.value}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('Sale record updated!');
      } else {
        await apiRequest('/api/sales', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('New sale (Benta) logged!');
      }

      resetSalesForm();
      await loadAllData();
    } catch (err) {
      showSalesFormError(err.message);
    } finally {
      submitSaleBtn.disabled = false;
      submitSaleBtn.textContent = editSaleId.value ? 'Update Sale' : 'Add Sale (Benta)';
    }
  });

  // --------------------------------------------------------------------------
  // Gastos / Pamimili (Expenses) Form Logic
  // --------------------------------------------------------------------------

  function showExpenseFormError(msg) {
    expenseFormErrorText.textContent = msg;
    expenseFormError.classList.remove('hidden');
  }

  function hideExpenseFormError() {
    expenseFormError.classList.add('hidden');
  }

  function resetExpenseForm() {
    editExpenseId.value = '';
    expenseFormTitle.textContent = 'Log Store Expense (Gastos)';
    submitExpenseBtn.textContent = 'Add Expense (Gastos)';
    expenseEditBanner.classList.add('hidden');
    cancelExpenseEditBtn.classList.add('hidden');
    hideExpenseFormError();

    expensesForm.reset();
    expenseDateInput.value = getTodayISO();
    expenseCategoryInput.value = 'Pamimili / Restock';
  }

  function startEditExpense(expense) {
    setEntryTab('expenses');
    editExpenseId.value = expense.id;
    expenseDateInput.value = expense.date;
    expenseCategoryInput.value = expense.category;
    expenseDescriptionInput.value = expense.description;
    expenseQtyUnitInput.value = expense.quantityUnit || '';
    expenseTotalCostInput.value = String(expense.totalCost);
    expenseNotesInput.value = expense.notes || '';

    expenseFormTitle.textContent = 'Edit Store Expense (Gastos)';
    submitExpenseBtn.textContent = 'Update Expense';
    expenseEditBanner.classList.remove('hidden');
    cancelExpenseEditBtn.classList.remove('hidden');
    hideExpenseFormError();

    expensesFormPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    expenseDescriptionInput.focus();
  }

  cancelExpenseEditBtn.addEventListener('click', resetExpenseForm);
  cancelExpenseEditBannerBtn.addEventListener('click', resetExpenseForm);

  expensesForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideExpenseFormError();

    const payload = {
      date: expenseDateInput.value,
      description: expenseDescriptionInput.value.trim(),
      category: expenseCategoryInput.value,
      quantityUnit: expenseQtyUnitInput.value.trim(),
      totalCost: Number(expenseTotalCostInput.value),
      notes: expenseNotesInput.value.trim(),
    };

    if (!payload.date) {
      showExpenseFormError('Please select a valid date.');
      return;
    }
    if (!payload.description) {
      showExpenseFormError('Please enter an Item / Description.');
      return;
    }
    if (
      expenseTotalCostInput.value === '' ||
      !Number.isFinite(payload.totalCost) ||
      payload.totalCost < 0
    ) {
      showExpenseFormError('Please enter a valid Total Cost (₱).');
      return;
    }

    const isEditing = Boolean(editExpenseId.value);
    submitExpenseBtn.disabled = true;
    submitExpenseBtn.textContent = isEditing ? 'Updating...' : 'Saving...';

    try {
      if (isEditing) {
        await apiRequest(`/api/expenses/${editExpenseId.value}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('Expense record updated!');
      } else {
        await apiRequest('/api/expenses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('New expense (Gastos) logged!');
      }

      resetExpenseForm();
      await loadAllData();
    } catch (err) {
      showExpenseFormError(err.message);
    } finally {
      submitExpenseBtn.disabled = false;
      submitExpenseBtn.textContent = editExpenseId.value ? 'Update Expense' : 'Add Expense (Gastos)';
    }
  });

  // --------------------------------------------------------------------------
  // Metric Aggregations
  // --------------------------------------------------------------------------

  function filterByRange(records, startISO, endISO) {
    return records.filter((r) => r.date >= startISO && r.date <= endISO);
  }

  function sumSalesMetrics(records) {
    return records.reduce(
      (acc, rec) => {
        const totalCost = roundPeso(rec.quantity * rec.costPrice);
        const totalSales = roundPeso(rec.quantity * rec.sellingPrice);
        const profit = roundPeso(totalSales - totalCost);
        acc.cost = roundPeso(acc.cost + totalCost);
        acc.sales = roundPeso(acc.sales + totalSales);
        acc.profit = roundPeso(acc.profit + profit);
        return acc;
      },
      { cost: 0, sales: 0, profit: 0 }
    );
  }

  function sumExpenses(records) {
    return records.reduce((sum, rec) => roundPeso(sum + (Number(rec.totalCost) || 0)), 0);
  }

  // --------------------------------------------------------------------------
  // Main Dashboard Renderer (KPIs, Dynamic Bar Chart, Highlights, Tables)
  // --------------------------------------------------------------------------

  function renderDashboard() {
    const period = getPeriodInfo(periodMode, selectedWeekValue, selectedMonthValue);

    periodReadableLabel.textContent = period.label;
    chartTitle.textContent = period.chartTitle;
    chartSubtitle.textContent = period.chartSubtitle;

    const periodSales = filterByRange(allSales, period.startISO, period.endISO);
    const prevPeriodSales = filterByRange(allSales, period.prevStartISO, period.prevEndISO);
    const periodExpenses = filterByRange(allExpenses, period.startISO, period.endISO);

    const salesTotals = sumSalesMetrics(periodSales);
    const prevSalesTotals = sumSalesMetrics(prevPeriodSales);
    const expensesTotal = sumExpenses(periodExpenses);
    const netCashFlow = roundPeso(salesTotals.sales - expensesTotal);

    // 1. Total Benta (Sales) + comparison vs previous week/month
    kpiTotalSales.textContent = formatPeso(salesTotals.sales);
    kpiPrevPeriodSales.textContent = `vs. ${formatPeso(prevSalesTotals.sales)} ${period.prevLabel}`;

    const diff = roundPeso(salesTotals.sales - prevSalesTotals.sales);
    let pctText = '0.0%';
    if (prevSalesTotals.sales > 0) {
      const pct = (diff / prevSalesTotals.sales) * 100;
      pctText = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
    } else if (salesTotals.sales > 0) {
      pctText = '+100.0%';
    }

    kpiSalesDiffBadge.textContent = `${formatPeso(diff, true)} (${pctText})`;
    kpiSalesDiffBadge.className = 'delta-pill';
    kpiSalesDiffBadge.classList.add(diff > 0 ? 'delta-up' : diff < 0 ? 'delta-down' : 'delta-flat');

    // 2. Total Gastos / Pamimili
    kpiTotalExpenses.textContent = formatPeso(expensesTotal);
    kpiExpensesCount.textContent = `${periodExpenses.length} ${
      periodExpenses.length === 1 ? 'expense entry' : 'expense entries'
    }`;

    // 3. Tinubo sa Benta (Item Profit) + profit margin %
    kpiItemProfit.textContent = formatPeso(salesTotals.profit);
    kpiItemCost.textContent = formatPeso(salesTotals.cost);
    const margin = salesTotals.sales > 0 ? (salesTotals.profit / salesTotals.sales) * 100 : 0;
    kpiProfitMargin.textContent = `${margin.toFixed(1)}% margin`;
    kpiProfitMargin.className = 'delta-pill';
    kpiProfitMargin.classList.add(margin > 0 ? 'delta-up' : margin < 0 ? 'delta-down' : 'delta-flat');

    // 4. Net Cash Flow (Benta - Gastos)
    kpiNetCashFlow.textContent = formatPeso(netCashFlow, netCashFlow > 0);
    kpiNetCashFlow.className = 'kpi-value tabular-nums';
    if (netCashFlow > 0) {
      kpiNetCashFlow.classList.add('kpi-value-emerald');
      kpiNetCashFlowNote.textContent = 'Benta − Gastos • Sales cover restock';
    } else if (netCashFlow < 0) {
      kpiNetCashFlow.classList.add('kpi-value-rose');
      kpiNetCashFlowNote.textContent = 'Benta − Gastos • Restock exceeds sales';
    } else {
      kpiNetCashFlowNote.textContent = 'Benta − Gastos • Break-even';
    }

    // 5. Total Unpaid Utang (Store-wide)
    const unpaidRecords = allSales.filter((s) => s.paymentStatus === 'Utang');
    const unpaidTotals = sumSalesMetrics(unpaidRecords);
    kpiUnpaidUtang.textContent = formatPeso(unpaidTotals.sales);
    kpiUnpaidCount.textContent =
      unpaidRecords.length === 0
        ? 'All utang settled!'
        : `${unpaidRecords.length} unpaid ${unpaidRecords.length === 1 ? 'entry' : 'entries'}`;

    // Render Chart, Highlights, and History Tables
    renderBarChart(period, periodSales, periodExpenses);
    renderPeriodHighlights(period, periodSales);
    renderHistoryTables(period);
  }

  // --------------------------------------------------------------------------
  // Dynamic 3-Bar Chart (Benta, Gastos, Tubo) — Weekly (Mon–Sun) & Monthly (Wk 1–Wk 5)
  // --------------------------------------------------------------------------

  function renderBarChart(period, periodSales, periodExpenses) {
    periodBarChart.classList.toggle('monthly-mode', period.mode === 'monthly');

    const bucketStats = period.buckets.map((bucket) => {
      const bSales = filterByRange(periodSales, bucket.startISO, bucket.endISO);
      const bExpenses = filterByRange(periodExpenses, bucket.startISO, bucket.endISO);
      const salesMetrics = sumSalesMetrics(bSales);
      const expensesTotal = sumExpenses(bExpenses);
      return {
        ...bucket,
        sales: salesMetrics.sales,
        expenses: expensesTotal,
        profit: salesMetrics.profit,
      };
    });

    const highestVal = Math.max(
      ...bucketStats.map((b) => Math.max(b.sales, b.expenses, Math.max(0, b.profit))),
      0
    );

    const step = highestVal > 1000 ? 200 : 50;
    const yMax = highestVal > 0 ? Math.ceil(highestVal / step) * step : 100;

    const ticks = [yMax, Math.round(yMax / 2), 0];
    chartGridlines.innerHTML = ticks
      .map(
        (val) => `
          <div class="chart-gridline">
            <span>₱${val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}</span>
          </div>
        `
      )
      .join('');

    periodBarChart.innerHTML = bucketStats
      .map((b) => {
        const salesHeight = b.sales > 0 ? Math.max(4, Math.round((b.sales / yMax) * 100)) : 0;
        const expenseHeight =
          b.expenses > 0 ? Math.max(4, Math.round((b.expenses / yMax) * 100)) : 0;
        const profitHeight = b.profit > 0 ? Math.max(4, Math.round((b.profit / yMax) * 100)) : 0;

        return `
          <div class="bar-day ${b.isCurrent ? 'is-today' : ''}">
            <div class="bar-pair-area">
              <div class="bar-tooltip tabular-nums">
                <div><strong>${escapeHtml(b.tooltipTitle)}</strong></div>
                <div>Benta: ${formatPeso(b.sales)}</div>
                <div>Gastos: ${formatPeso(b.expenses)}</div>
                <div>Tubo: ${formatPeso(b.profit)}</div>
              </div>
              <div
                class="bar-col bar-sales ${b.sales <= 0 ? 'is-zero' : ''}"
                style="height: ${salesHeight}%;"
                title="${b.label} Benta: ${formatPeso(b.sales)}"
              ></div>
              <div
                class="bar-col bar-expense ${b.expenses <= 0 ? 'is-zero' : ''}"
                style="height: ${expenseHeight}%;"
                title="${b.label} Gastos: ${formatPeso(b.expenses)}"
              ></div>
              <div
                class="bar-col bar-profit ${b.profit <= 0 ? 'is-zero' : ''}"
                style="height: ${profitHeight}%;"
                title="${b.label} Tubo: ${formatPeso(b.profit)}"
              ></div>
            </div>
            <div class="bar-day-label">
              <span class="bar-day-name">${escapeHtml(b.label)}</span>
              <span class="bar-day-date">${escapeHtml(b.subLabel)}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // --------------------------------------------------------------------------
  // Top-Selling & Most Profitable Item Indicators (Selected Week or Month)
  // --------------------------------------------------------------------------

  function renderPeriodHighlights(period, periodSales) {
    const scopeWord = period.mode === 'weekly' ? 'Week' : 'Month';
    topSellingLabel.textContent = `Top-Selling Item (${scopeWord})`;
    mostProfitableLabel.textContent = `Most Profitable Item (${scopeWord})`;

    if (periodSales.length === 0) {
      topSellingItem.textContent = '—';
      topSellingMeta.textContent = `No sales in this ${scopeWord.toLowerCase()}`;
      mostProfitableItem.textContent = '—';
      mostProfitableMeta.textContent = `No sales in this ${scopeWord.toLowerCase()}`;
      return;
    }

    const grouped = new Map();
    periodSales.forEach((rec) => {
      const key = rec.itemName.trim().toLowerCase();
      const totalSales = roundPeso(rec.quantity * rec.sellingPrice);
      const totalProfit = roundPeso(totalSales - rec.quantity * rec.costPrice);

      if (!grouped.has(key)) {
        grouped.set(key, { name: rec.itemName.trim(), qty: 0, sales: 0, profit: 0 });
      }
      const entry = grouped.get(key);
      entry.qty += rec.quantity;
      entry.sales = roundPeso(entry.sales + totalSales);
      entry.profit = roundPeso(entry.profit + totalProfit);
    });

    const items = Array.from(grouped.values());

    const topSelling = [...items].sort((a, b) => b.qty - a.qty || b.sales - a.sales)[0];
    topSellingItem.textContent = topSelling.name;
    topSellingMeta.textContent = `${topSelling.qty} sold • ${formatPeso(topSelling.sales)} total sales`;

    const mostProfitable = [...items].sort((a, b) => b.profit - a.profit || b.sales - a.sales)[0];
    mostProfitableItem.textContent = mostProfitable.name;
    mostProfitableMeta.textContent = `${formatPeso(mostProfitable.profit)} total tubo (${mostProfitable.qty} sold)`;
  }

  // --------------------------------------------------------------------------
  // History Tabs (Listahan ng Benta | Listahan ng Gastos), Filters & Tables
  // --------------------------------------------------------------------------

  function populateCategoryFilter() {
    const categories = activeHistoryTab === 'sales' ? SALES_CATEGORIES : EXPENSE_CATEGORIES;
    const prevValue = categoryFilter.value;
    categoryFilter.innerHTML =
      '<option value="all">All Categories</option>' +
      categories.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join('');
    if (categories.includes(prevValue)) {
      categoryFilter.value = prevValue;
    } else {
      categoryFilter.value = 'all';
    }
  }

  function setHistoryTab(tab) {
    activeHistoryTab = tab;
    const isSales = tab === 'sales';

    historyTabSales.classList.toggle('active', isSales);
    historyTabSales.setAttribute('aria-selected', String(isSales));
    historyTabExpenses.classList.toggle('active', !isSales);
    historyTabExpenses.setAttribute('aria-selected', String(!isSales));

    salesTableWrap.classList.toggle('hidden', !isSales);
    expensesTableWrap.classList.toggle('hidden', isSales);
    statusFilter.classList.toggle('hidden', !isSales);

    searchInput.placeholder = isSales ? 'Search item name...' : 'Search expense or notes...';
    exportCsvLabel.textContent = isSales ? 'Export Benta CSV' : 'Export Gastos CSV';

    populateCategoryFilter();
    renderHistoryTables(getPeriodInfo(periodMode, selectedWeekValue, selectedMonthValue));
  }

  historyTabSales.addEventListener('click', () => setHistoryTab('sales'));
  historyTabExpenses.addEventListener('click', () => setHistoryTab('expenses'));

  function getFilteredSales(period) {
    const scope = scopeFilter.value;
    const query = activeHistoryTab === 'sales' ? searchInput.value.trim().toLowerCase() : '';
    const cat = activeHistoryTab === 'sales' ? categoryFilter.value : 'all';
    const status = activeHistoryTab === 'sales' ? statusFilter.value : 'all';

    return allSales.filter((sale) => {
      if (scope === 'selected' && (sale.date < period.startISO || sale.date > period.endISO)) {
        return false;
      }
      if (query && !sale.itemName.toLowerCase().includes(query)) return false;
      if (cat !== 'all' && sale.category !== cat) return false;
      if (status !== 'all' && sale.paymentStatus !== status) return false;
      return true;
    });
  }

  function getFilteredExpenses(period) {
    const scope = scopeFilter.value;
    const query = activeHistoryTab === 'expenses' ? searchInput.value.trim().toLowerCase() : '';
    const cat = activeHistoryTab === 'expenses' ? categoryFilter.value : 'all';

    return allExpenses.filter((exp) => {
      if (scope === 'selected' && (exp.date < period.startISO || exp.date > period.endISO)) {
        return false;
      }
      if (query) {
        const haystack = `${exp.description} ${exp.quantityUnit || ''} ${exp.notes || ''}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      if (cat !== 'all' && exp.category !== cat) return false;
      return true;
    });
  }

  function renderStatusBadge(status) {
    if (status === 'Cash') return '<span class="status-badge status-cash">Cash</span>';
    if (status === 'GCash') return '<span class="status-badge status-gcash">GCash</span>';
    return '<span class="status-badge status-utang">Utang</span>';
  }

  function renderHistoryTables(period) {
    // Update scope dropdown label so user sees exactly which period is synced
    const selectedOption = scopeFilter.querySelector('option[value="selected"]');
    if (selectedOption) {
      selectedOption.textContent = `Selected Period (${period.shortLabel})`;
    }

    const filteredSales = getFilteredSales(period);
    const filteredExpenses = getFilteredExpenses(period);

    salesCountPill.textContent = String(filteredSales.length);
    expensesCountPill.textContent = String(filteredExpenses.length);

    // Render Benta Table
    if (filteredSales.length === 0) {
      salesTableBody.innerHTML = `
        <tr>
          <td colspan="8">
            <div class="empty-state">
              <strong>No sales (Benta) records found</strong>
              <span>Log a sale above, switch to another week/month, or choose "All Time".</span>
            </div>
          </td>
        </tr>
      `;
    } else {
      salesTableBody.innerHTML = filteredSales
        .map((sale) => {
          const totalCost = roundPeso(sale.quantity * sale.costPrice);
          const totalSales = roundPeso(sale.quantity * sale.sellingPrice);
          const profit = roundPeso(totalSales - totalCost);

          const markPaidBtn =
            sale.paymentStatus === 'Utang'
              ? `<button type="button" class="btn btn-sm btn-paid" data-action="mark-paid" data-id="${sale.id}">Mark as Paid</button>`
              : '';

          return `
            <tr>
              <td class="tabular-nums" style="white-space: nowrap;">${formatDisplayDate(sale.date)}</td>
              <td>
                <div class="item-cell-name">${escapeHtml(sale.itemName)}</div>
                <span class="item-cell-cat">${escapeHtml(sale.category)}</span>
              </td>
              <td class="num tabular-nums">${sale.quantity}</td>
              <td class="num tabular-nums">
                ${formatPeso(totalCost)}
                <span class="unit-hint">${formatPeso(sale.costPrice)}/pc</span>
              </td>
              <td class="num tabular-nums">
                ${formatPeso(totalSales)}
                <span class="unit-hint">${formatPeso(sale.sellingPrice)}/pc</span>
              </td>
              <td class="num tabular-nums profit-cell ${profit < 0 ? 'negative' : ''}">
                ${formatPeso(profit)}
              </td>
              <td>${renderStatusBadge(sale.paymentStatus)}</td>
              <td class="num">
                <div class="row-actions">
                  ${markPaidBtn}
                  <button type="button" class="btn btn-secondary btn-sm" data-action="edit-sale" data-id="${sale.id}">Edit</button>
                  <button type="button" class="btn btn-sm btn-delete-row" data-action="delete-sale" data-id="${sale.id}">Delete</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');
    }

    // Render Gastos Table
    if (filteredExpenses.length === 0) {
      expensesTableBody.innerHTML = `
        <tr>
          <td colspan="7">
            <div class="empty-state">
              <strong>No expenses (Gastos / Pamimili) found</strong>
              <span>Switch to the "Gastos / Pamimili" tab above to record restocking or bills.</span>
            </div>
          </td>
        </tr>
      `;
    } else {
      expensesTableBody.innerHTML = filteredExpenses
        .map((exp) => {
          return `
            <tr>
              <td class="tabular-nums" style="white-space: nowrap;">${formatDisplayDate(exp.date)}</td>
              <td>
                <div class="item-cell-name">${escapeHtml(exp.description)}</div>
              </td>
              <td><span class="status-badge status-expense">${escapeHtml(exp.category)}</span></td>
              <td>${escapeHtml(exp.quantityUnit || '—')}</td>
              <td class="num tabular-nums expense-cost-cell">${formatPeso(exp.totalCost)}</td>
              <td class="notes-cell">${exp.notes ? escapeHtml(exp.notes) : '<span style="color:#CBD5E1;">—</span>'}</td>
              <td class="num">
                <div class="row-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-action="edit-expense" data-id="${exp.id}">Edit</button>
                  <button type="button" class="btn btn-sm btn-delete-row" data-action="delete-expense" data-id="${exp.id}">Delete</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');
    }
  }

  // Filter Event Listeners
  [searchInput, scopeFilter, categoryFilter, statusFilter].forEach((el) => {
    el.addEventListener('input', () =>
      renderHistoryTables(getPeriodInfo(periodMode, selectedWeekValue, selectedMonthValue))
    );
    el.addEventListener('change', () =>
      renderHistoryTables(getPeriodInfo(periodMode, selectedWeekValue, selectedMonthValue))
    );
  });

  // --------------------------------------------------------------------------
  // Table Actions (Sales & Expenses) + Shared Delete Modal
  // --------------------------------------------------------------------------

  salesTableBody.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    const action = button.dataset.action;
    const id = button.dataset.id;
    const sale = allSales.find((item) => item.id === id);
    if (!sale) return;

    if (action === 'edit-sale') {
      startEditSale(sale);
      return;
    }

    if (action === 'mark-paid') {
      button.disabled = true;
      button.textContent = 'Updating...';
      try {
        await apiRequest(`/api/sales/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ paymentStatus: 'Cash' }),
        });
        showToast(`"${sale.itemName}" marked as Paid (Cash)!`);
        await loadAllData();
      } catch (err) {
        showToast(err.message);
        button.disabled = false;
        button.textContent = 'Mark as Paid';
      }
      return;
    }

    if (action === 'delete-sale') {
      pendingDelete = { type: 'sale', id };
      deleteModalTitle.textContent = 'Delete Sale Record?';
      deleteModalMessage.textContent = `Delete "${sale.itemName}" (${formatDisplayDate(sale.date)})? This cannot be undone.`;
      deleteModal.classList.remove('hidden');
    }
  });

  expensesTableBody.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    const action = button.dataset.action;
    const id = button.dataset.id;
    const expense = allExpenses.find((item) => item.id === id);
    if (!expense) return;

    if (action === 'edit-expense') {
      startEditExpense(expense);
      return;
    }

    if (action === 'delete-expense') {
      pendingDelete = { type: 'expense', id };
      deleteModalTitle.textContent = 'Delete Expense Record?';
      deleteModalMessage.textContent = `Delete "${expense.description}" (${formatDisplayDate(expense.date)})? This cannot be undone.`;
      deleteModal.classList.remove('hidden');
    }
  });

  function closeDeleteModal() {
    pendingDelete = null;
    deleteModal.classList.add('hidden');
  }

  cancelDeleteBtn.addEventListener('click', closeDeleteModal);
  deleteModal.addEventListener('click', (event) => {
    if (event.target === deleteModal) closeDeleteModal();
  });

  confirmDeleteBtn.addEventListener('click', async () => {
    if (!pendingDelete) return;
    const { type, id } = pendingDelete;
    confirmDeleteBtn.disabled = true;
    confirmDeleteBtn.textContent = 'Deleting...';

    try {
      if (type === 'sale') {
        await apiRequest(`/api/sales/${id}`, { method: 'DELETE' });
        if (editSaleId.value === id) resetSalesForm();
        showToast('Sale record deleted.');
      } else {
        await apiRequest(`/api/expenses/${id}`, { method: 'DELETE' });
        if (editExpenseId.value === id) resetExpenseForm();
        showToast('Expense record deleted.');
      }
      closeDeleteModal();
      await loadAllData();
    } catch (err) {
      showToast(err.message);
    } finally {
      confirmDeleteBtn.disabled = false;
      confirmDeleteBtn.textContent = 'Delete';
    }
  });

  // --------------------------------------------------------------------------
  // Export to CSV (Benta OR Gastos for the Selected Period / All Time)
  // --------------------------------------------------------------------------

  exportCsvBtn.addEventListener('click', () => {
    const period = getPeriodInfo(periodMode, selectedWeekValue, selectedMonthValue);
    const scopeSlug = scopeFilter.value === 'all' ? 'all-time' : period.code;

    const escapeCsv = (val) => {
      const str = String(val ?? '');
      if (/[",\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    let headers = [];
    let csvRows = [];
    let filename = '';

    if (activeHistoryTab === 'sales') {
      const rows = getFilteredSales(period);
      if (rows.length === 0) {
        showToast('No sales records to export for this filter.');
        return;
      }

      headers = [
        'Date',
        'Item Name',
        'Category',
        'Quantity',
        'Puhunan per Unit (PHP)',
        'Benta per Unit (PHP)',
        'Total Puhunan (PHP)',
        'Total Sales (PHP)',
        'Tinubo / Profit (PHP)',
        'Payment Status',
      ];

      csvRows = rows.map((sale) => {
        const totalCost = roundPeso(sale.quantity * sale.costPrice);
        const totalSales = roundPeso(sale.quantity * sale.sellingPrice);
        const profit = roundPeso(totalSales - totalCost);
        return [
          sale.date,
          sale.itemName,
          sale.category,
          sale.quantity,
          sale.costPrice.toFixed(2),
          sale.sellingPrice.toFixed(2),
          totalCost.toFixed(2),
          totalSales.toFixed(2),
          profit.toFixed(2),
          sale.paymentStatus,
        ];
      });
      filename = `benta-${scopeSlug}.csv`;
    } else {
      const rows = getFilteredExpenses(period);
      if (rows.length === 0) {
        showToast('No expense records to export for this filter.');
        return;
      }

      headers = [
        'Date',
        'Item / Description',
        'Category',
        'Quantity / Unit',
        'Total Cost (PHP)',
        'Notes',
      ];

      csvRows = rows.map((exp) => [
        exp.date,
        exp.description,
        exp.category,
        exp.quantityUnit || '',
        Number(exp.totalCost).toFixed(2),
        exp.notes || '',
      ]);
      filename = `gastos-${scopeSlug}.csv`;
    }

    const csvLines = [headers.join(','), ...csvRows.map((r) => r.map(escapeCsv).join(','))];
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`Exported ${csvRows.length} record(s) to ${filename}!`);
  });

  // --------------------------------------------------------------------------
  // Logout & Initial Data Boot
  // --------------------------------------------------------------------------

  logoutBtn.addEventListener('click', async () => {
    logoutBtn.disabled = true;
    try {
      await fetch('/api/logout', { method: 'POST' });
    } finally {
      window.location.href = '/login.html';
    }
  });

  async function loadAllData() {
    const [salesData, expensesData] = await Promise.all([
      apiRequest('/api/sales'),
      apiRequest('/api/expenses'),
    ]);
    allSales = Array.isArray(salesData) ? salesData : [];
    allExpenses = Array.isArray(expensesData) ? expensesData : [];
    renderDashboard();
  }

  async function boot() {
    try {
      const auth = await apiRequest('/api/auth/me');
      ownerNameEl.textContent = auth.username || 'admin';
      populateCategoryFilter();
      updateLivePreview();
      await loadAllData();
    } catch (err) {
      // Redirect handled on 401 inside apiRequest
    }
  }

  boot();
}
