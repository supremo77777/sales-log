/* ============================================================================
   Sari-Sari Store Sales & Profit Log — Frontend Logic
   Handles both login.html and index.html cleanly with zero external libraries.
   ============================================================================ */

// Currency formatter for Philippine Peso (₱)
const pesoFormatter = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatPeso(amount) {
  const num = Number(amount) || 0;
  const sign = num < 0 ? '-' : '';
  return `${sign}₱${pesoFormatter.format(Math.abs(num))}`;
}

function roundPeso(amount) {
  return Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
}

// ============================================================================
// Local Date & Monday–Sunday Week Helpers (Timezone-safe)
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

/**
 * Returns Monday (start) and Sunday (end) of the week containing `baseDate`,
 * shifted by `weekOffset` weeks (0 = current week, -1 = last week, etc.).
 */
function getWeekBounds(weekOffset = 0) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayOfWeek = today.getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const monday = new Date(today);
  monday.setDate(today.getDate() + diffToMonday + weekOffset * 7);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    days.push({
      iso: toISODate(d),
      dayName: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
      dayNumber: d.getDate(),
      monthShort: d.toLocaleDateString('en-US', { month: 'short' }),
    });
  }

  return {
    start: monday,
    end: sunday,
    startISO: toISODate(monday),
    endISO: toISODate(sunday),
    days,
  };
}

function formatWeekRange(bounds) {
  const startMonth = bounds.start.toLocaleDateString('en-US', { month: 'short' });
  const endMonth = bounds.end.toLocaleDateString('en-US', { month: 'short' });
  const startDay = bounds.start.getDate();
  const endDay = bounds.end.getDate();
  const year = bounds.end.getFullYear();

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
  div.textContent = text;
  return div.innerHTML;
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

  // Show / Hide Password toggle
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

      // Login succeeded — redirect to main dashboard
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
  let selectedWeekOffset = 0; // 0 = Current Week (Mon–Sun)
  let pendingDeleteId = null;
  let toastTimer = null;

  // DOM References
  const todayDateLabel = document.getElementById('todayDateLabel');
  const ownerNameEl = document.getElementById('ownerName');
  const logoutBtn = document.getElementById('logoutBtn');

  // Week navigation
  const prevWeekBtn = document.getElementById('prevWeekBtn');
  const nextWeekBtn = document.getElementById('nextWeekBtn');
  const thisWeekBtn = document.getElementById('thisWeekBtn');
  const selectedWeekLabel = document.getElementById('selectedWeekLabel');

  // KPI Elements
  const kpiTodaySales = document.getElementById('kpiTodaySales');
  const kpiTodayProfit = document.getElementById('kpiTodayProfit');
  const kpiTodayCount = document.getElementById('kpiTodayCount');
  const kpiWeekSalesHeading = document.getElementById('kpiWeekSalesHeading');
  const kpiWeekSales = document.getElementById('kpiWeekSales');
  const kpiWeekDiffBadge = document.getElementById('kpiWeekDiffBadge');
  const kpiLastWeekSales = document.getElementById('kpiLastWeekSales');
  const kpiWeekProfit = document.getElementById('kpiWeekProfit');
  const kpiWeekCost = document.getElementById('kpiWeekCost');
  const kpiProfitMargin = document.getElementById('kpiProfitMargin');
  const kpiUnpaidUtang = document.getElementById('kpiUnpaidUtang');
  const kpiUnpaidCount = document.getElementById('kpiUnpaidCount');

  // Chart & Highlights
  const chartWeekSubtitle = document.getElementById('chartWeekSubtitle');
  const chartGridlines = document.getElementById('chartGridlines');
  const weeklyBarChart = document.getElementById('weeklyBarChart');
  const topSellingItem = document.getElementById('topSellingItem');
  const topSellingMeta = document.getElementById('topSellingMeta');
  const mostProfitableItem = document.getElementById('mostProfitableItem');
  const mostProfitableMeta = document.getElementById('mostProfitableMeta');

  // Form Elements
  const salesForm = document.getElementById('salesForm');
  const formTitle = document.getElementById('formTitle');
  const editBanner = document.getElementById('editBanner');
  const cancelEditBannerBtn = document.getElementById('cancelEditBannerBtn');
  const formError = document.getElementById('formError');
  const formErrorText = document.getElementById('formErrorText');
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
  const cancelEditBtn = document.getElementById('cancelEditBtn');

  // Table & Filter Elements
  const searchInput = document.getElementById('searchInput');
  const weekFilter = document.getElementById('weekFilter');
  const categoryFilter = document.getElementById('categoryFilter');
  const statusFilter = document.getElementById('statusFilter');
  const salesTableBody = document.getElementById('salesTableBody');
  const recordsCountPill = document.getElementById('recordsCountPill');
  const exportCsvBtn = document.getElementById('exportCsvBtn');

  // Delete Modal & Toast
  const deleteModal = document.getElementById('deleteModal');
  const deleteModalMessage = document.getElementById('deleteModalMessage');
  const cancelDeleteBtn = document.getElementById('cancelDeleteBtn');
  const confirmDeleteBtn = document.getElementById('confirmDeleteBtn');
  const toastEl = document.getElementById('toast');

  // Initialize today's date in header and form
  const nowFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  todayDateLabel.textContent = nowFormatted;
  saleDateInput.value = getTodayISO();

  // --------------------------------------------------------------------------
  // Toast & API Helpers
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

    // If session expired or unauthenticated, redirect immediately to login.html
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
  // Live Auto-Computation in Entry Form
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

  // --------------------------------------------------------------------------
  // Form Reset, Edit Mode & Submission
  // --------------------------------------------------------------------------

  function showFormError(msg) {
    formErrorText.textContent = msg;
    formError.classList.remove('hidden');
  }

  function hideFormError() {
    formError.classList.add('hidden');
  }

  function resetFormToAddMode() {
    editSaleId.value = '';
    formTitle.textContent = 'Log New Sale';
    submitSaleBtn.textContent = 'Add Sale Record';
    editBanner.classList.add('hidden');
    cancelEditBtn.classList.add('hidden');
    hideFormError();

    salesForm.reset();
    saleDateInput.value = getTodayISO();
    quantityInput.value = '1';
    saleCategoryInput.value = 'Snacks';
    paymentStatusInput.value = 'Cash';
    updateLivePreview();
  }

  function startEditSale(sale) {
    editSaleId.value = sale.id;
    saleDateInput.value = sale.date;
    saleCategoryInput.value = sale.category;
    itemNameInput.value = sale.itemName;
    quantityInput.value = String(sale.quantity);
    costPriceInput.value = String(sale.costPrice);
    sellingPriceInput.value = String(sale.sellingPrice);
    paymentStatusInput.value = sale.paymentStatus;

    formTitle.textContent = 'Edit Sale Record';
    submitSaleBtn.textContent = 'Update Sale';
    editBanner.classList.remove('hidden');
    cancelEditBtn.classList.remove('hidden');
    hideFormError();
    updateLivePreview();

    salesForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
    itemNameInput.focus();
  }

  cancelEditBtn.addEventListener('click', resetFormToAddMode);
  cancelEditBannerBtn.addEventListener('click', resetFormToAddMode);

  salesForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideFormError();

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
      showFormError('Please select a valid date.');
      return;
    }
    if (!payload.itemName) {
      showFormError('Please enter an Item Name.');
      return;
    }
    if (!Number.isInteger(payload.quantity) || payload.quantity < 1) {
      showFormError('Quantity must be a whole number of at least 1.');
      return;
    }
    if (costPriceInput.value === '' || !Number.isFinite(payload.costPrice) || payload.costPrice < 0) {
      showFormError('Please enter a valid Puhunan (cost price) per unit.');
      return;
    }
    if (sellingPriceInput.value === '' || !Number.isFinite(payload.sellingPrice) || payload.sellingPrice < 0) {
      showFormError('Please enter a valid Benta (selling price) per unit.');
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
        showToast('New sale logged!');
      }

      resetFormToAddMode();
      await loadSales();
    } catch (err) {
      showFormError(err.message);
    } finally {
      submitSaleBtn.disabled = false;
      submitSaleBtn.textContent = editSaleId.value ? 'Update Sale' : 'Add Sale Record';
    }
  });

  // --------------------------------------------------------------------------
  // Rendering: KPI Summary Cards
  // --------------------------------------------------------------------------

  function getSalesInBounds(bounds) {
    return allSales.filter((s) => s.date >= bounds.startISO && s.date <= bounds.endISO);
  }

  function sumMetrics(records) {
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

  function renderDashboard() {
    const selectedBounds = getWeekBounds(selectedWeekOffset);
    const prevBounds = getWeekBounds(selectedWeekOffset - 1);
    const todayISO = getTodayISO();

    // Update Week Picker Label
    selectedWeekLabel.textContent = formatWeekRange(selectedBounds);
    kpiWeekSalesHeading.textContent =
      selectedWeekOffset === 0 ? "This Week's Sales" : 'Selected Week Sales';
    chartWeekSubtitle.textContent = `Monday – Sunday (${formatWeekRange(selectedBounds)})`;

    // 1. Today's Sales & Profit
    const todayRecords = allSales.filter((s) => s.date === todayISO);
    const todayTotals = sumMetrics(todayRecords);
    kpiTodaySales.textContent = formatPeso(todayTotals.sales);
    kpiTodayProfit.textContent = formatPeso(todayTotals.profit);
    kpiTodayCount.textContent = `${todayRecords.length} ${todayRecords.length === 1 ? 'sale' : 'sales'}`;

    // 2. Selected Week's Sales vs. Previous Week's Sales
    const weekRecords = getSalesInBounds(selectedBounds);
    const prevWeekRecords = getSalesInBounds(prevBounds);
    const weekTotals = sumMetrics(weekRecords);
    const prevWeekTotals = sumMetrics(prevWeekRecords);

    kpiWeekSales.textContent = formatPeso(weekTotals.sales);
    kpiLastWeekSales.textContent = `vs. ${formatPeso(prevWeekTotals.sales)} prev week`;

    const diff = roundPeso(weekTotals.sales - prevWeekTotals.sales);
    let pctText = '0.0%';
    if (prevWeekTotals.sales > 0) {
      const pct = (diff / prevWeekTotals.sales) * 100;
      pctText = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
    } else if (weekTotals.sales > 0) {
      pctText = '+100.0%';
    }

    const diffSign = diff > 0 ? '+' : '';
    kpiWeekDiffBadge.textContent = `${diffSign}${formatPeso(diff)} (${pctText})`;
    kpiWeekDiffBadge.className = 'delta-pill';
    if (diff > 0) {
      kpiWeekDiffBadge.classList.add('delta-up');
    } else if (diff < 0) {
      kpiWeekDiffBadge.classList.add('delta-down');
    } else {
      kpiWeekDiffBadge.classList.add('delta-flat');
    }

    // 3. Weekly Puhunan vs. Tubo + Profit Margin %
    kpiWeekProfit.textContent = formatPeso(weekTotals.profit);
    kpiWeekCost.textContent = formatPeso(weekTotals.cost);
    const margin = weekTotals.sales > 0 ? (weekTotals.profit / weekTotals.sales) * 100 : 0;
    kpiProfitMargin.textContent = `${margin.toFixed(1)}% margin`;
    kpiProfitMargin.className = 'delta-pill';
    kpiProfitMargin.classList.add(margin > 0 ? 'delta-up' : margin < 0 ? 'delta-down' : 'delta-flat');

    // 4. Total Unpaid Utang (across all records)
    const unpaidRecords = allSales.filter((s) => s.paymentStatus === 'Utang');
    const unpaidTotals = sumMetrics(unpaidRecords);
    kpiUnpaidUtang.textContent = formatPeso(unpaidTotals.sales);
    kpiUnpaidCount.textContent =
      unpaidRecords.length === 0
        ? 'All utang settled!'
        : `${unpaidRecords.length} unpaid ${unpaidRecords.length === 1 ? 'entry' : 'entries'}`;

    // 5. Render Bar Chart & Weekly Highlights
    renderWeeklyBarChart(selectedBounds, weekRecords, todayISO);
    renderWeeklyHighlights(weekRecords);
    renderSalesTable();
  }

  // --------------------------------------------------------------------------
  // Rendering: Minimalist Pure CSS/HTML Monday–Sunday Bar Chart
  // --------------------------------------------------------------------------

  function renderWeeklyBarChart(bounds, weekRecords, todayISO) {
    const dailyStats = bounds.days.map((day) => {
      const dayRecords = weekRecords.filter((r) => r.date === day.iso);
      const totals = sumMetrics(dayRecords);
      return {
        ...day,
        sales: totals.sales,
        profit: totals.profit,
        isToday: day.iso === todayISO,
      };
    });

    const highestVal = Math.max(
      ...dailyStats.map((d) => Math.max(d.sales, Math.max(0, d.profit))),
      0
    );

    // Choose a clean rounded Y-axis max so bars scale nicely
    const yMax = highestVal > 0 ? Math.ceil(highestVal / 50) * 50 : 100;

    // Render 3 subtle horizontal reference lines (100%, 50%, 0%)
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

    weeklyBarChart.innerHTML = dailyStats
      .map((day) => {
        const salesHeight = day.sales > 0 ? Math.max(4, Math.round((day.sales / yMax) * 100)) : 0;
        const profitHeight =
          day.profit > 0 ? Math.max(4, Math.round((day.profit / yMax) * 100)) : 0;

        return `
          <div class="bar-day ${day.isToday ? 'is-today' : ''}">
            <div class="bar-pair-area">
              <div class="bar-tooltip tabular-nums">
                <div><strong>${day.dayName}, ${day.monthShort} ${day.dayNumber}</strong></div>
                <div>Sales: ${formatPeso(day.sales)}</div>
                <div>Tubo: ${formatPeso(day.profit)}</div>
              </div>
              <div
                class="bar-col bar-sales ${day.sales <= 0 ? 'is-zero' : ''}"
                style="height: ${salesHeight}%;"
                title="${day.dayName} Sales: ${formatPeso(day.sales)}"
              ></div>
              <div
                class="bar-col bar-profit ${day.profit <= 0 ? 'is-zero' : ''}"
                style="height: ${profitHeight}%;"
                title="${day.dayName} Profit: ${formatPeso(day.profit)}"
              ></div>
            </div>
            <div class="bar-day-label">
              <span class="bar-day-name">${day.dayName}</span>
              <span class="bar-day-date">${day.dayNumber}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // --------------------------------------------------------------------------
  // Rendering: Top-Selling & Most Profitable Item Indicators (Current Week)
  // --------------------------------------------------------------------------

  function renderWeeklyHighlights(weekRecords) {
    if (weekRecords.length === 0) {
      topSellingItem.textContent = '—';
      topSellingMeta.textContent = 'No sales recorded for this week';
      mostProfitableItem.textContent = '—';
      mostProfitableMeta.textContent = 'No sales recorded for this week';
      return;
    }

    // Group by normalized item name (case-insensitive)
    const grouped = new Map();
    weekRecords.forEach((rec) => {
      const key = rec.itemName.trim().toLowerCase();
      const totalSales = roundPeso(rec.quantity * rec.sellingPrice);
      const totalProfit = roundPeso(totalSales - rec.quantity * rec.costPrice);

      if (!grouped.has(key)) {
        grouped.set(key, {
          name: rec.itemName.trim(),
          qty: 0,
          sales: 0,
          profit: 0,
        });
      }
      const entry = grouped.get(key);
      entry.qty += rec.quantity;
      entry.sales = roundPeso(entry.sales + totalSales);
      entry.profit = roundPeso(entry.profit + totalProfit);
    });

    const items = Array.from(grouped.values());

    // Top-Selling Item by total quantity sold (tie-breaker: total sales)
    const topSelling = [...items].sort((a, b) => b.qty - a.qty || b.sales - a.sales)[0];
    topSellingItem.textContent = topSelling.name;
    topSellingMeta.textContent = `${topSelling.qty} sold • ${formatPeso(topSelling.sales)} total sales`;

    // Most Profitable Item by total Tubo
    const mostProfitable = [...items].sort((a, b) => b.profit - a.profit || b.sales - a.sales)[0];
    mostProfitableItem.textContent = mostProfitable.name;
    mostProfitableMeta.textContent = `${formatPeso(mostProfitable.profit)} total tubo (${mostProfitable.qty} sold)`;
  }

  // --------------------------------------------------------------------------
  // Filtering & Rendering: Sales Table
  // --------------------------------------------------------------------------

  function getFilteredSales() {
    const query = searchInput.value.trim().toLowerCase();
    const weekVal = weekFilter.value;
    const categoryVal = categoryFilter.value;
    const statusVal = statusFilter.value;

    const selectedBounds = getWeekBounds(selectedWeekOffset);
    const thisWeekBounds = getWeekBounds(0);
    const lastWeekBounds = getWeekBounds(-1);

    return allSales.filter((sale) => {
      if (query && !sale.itemName.toLowerCase().includes(query)) {
        return false;
      }
      if (categoryVal !== 'all' && sale.category !== categoryVal) {
        return false;
      }
      if (statusVal !== 'all' && sale.paymentStatus !== statusVal) {
        return false;
      }
      if (weekVal === 'selected') {
        if (sale.date < selectedBounds.startISO || sale.date > selectedBounds.endISO) return false;
      } else if (weekVal === 'this') {
        if (sale.date < thisWeekBounds.startISO || sale.date > thisWeekBounds.endISO) return false;
      } else if (weekVal === 'last') {
        if (sale.date < lastWeekBounds.startISO || sale.date > lastWeekBounds.endISO) return false;
      }
      return true;
    });
  }

  function renderStatusBadge(status) {
    if (status === 'Cash') {
      return '<span class="status-badge status-cash">Cash</span>';
    }
    if (status === 'GCash') {
      return '<span class="status-badge status-gcash">GCash</span>';
    }
    return '<span class="status-badge status-utang">Utang</span>';
  }

  function renderSalesTable() {
    const filtered = getFilteredSales();
    recordsCountPill.textContent = `${filtered.length} ${filtered.length === 1 ? 'record' : 'records'}`;

    if (filtered.length === 0) {
      salesTableBody.innerHTML = `
        <tr>
          <td colspan="8">
            <div class="empty-state">
              <strong>No sales records found</strong>
              <span>Add a new sale above or adjust your search and filters.</span>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    salesTableBody.innerHTML = filtered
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
                <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${sale.id}">Edit</button>
                <button type="button" class="btn btn-sm btn-delete-row" data-action="delete" data-id="${sale.id}">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  // --------------------------------------------------------------------------
  // Table Row Actions: Mark as Paid, Edit, Delete
  // --------------------------------------------------------------------------

  salesTableBody.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    const action = button.dataset.action;
    const id = button.dataset.id;
    const sale = allSales.find((item) => item.id === id);
    if (!sale) return;

    if (action === 'edit') {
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
        await loadSales();
      } catch (err) {
        showToast(err.message);
        button.disabled = false;
        button.textContent = 'Mark as Paid';
      }
      return;
    }

    if (action === 'delete') {
      pendingDeleteId = id;
      deleteModalMessage.textContent = `Delete "${sale.itemName}" (${formatDisplayDate(sale.date)})? This cannot be undone.`;
      deleteModal.classList.remove('hidden');
    }
  });

  // Delete confirmation modal handlers
  function closeDeleteModal() {
    pendingDeleteId = null;
    deleteModal.classList.add('hidden');
  }

  cancelDeleteBtn.addEventListener('click', closeDeleteModal);
  deleteModal.addEventListener('click', (event) => {
    if (event.target === deleteModal) closeDeleteModal();
  });

  confirmDeleteBtn.addEventListener('click', async () => {
    if (!pendingDeleteId) return;
    const idToDelete = pendingDeleteId;
    confirmDeleteBtn.disabled = true;
    confirmDeleteBtn.textContent = 'Deleting...';

    try {
      await apiRequest(`/api/sales/${idToDelete}`, { method: 'DELETE' });
      if (editSaleId.value === idToDelete) {
        resetFormToAddMode();
      }
      closeDeleteModal();
      showToast('Sale record deleted.');
      await loadSales();
    } catch (err) {
      showToast(err.message);
    } finally {
      confirmDeleteBtn.disabled = false;
      confirmDeleteBtn.textContent = 'Delete';
    }
  });

  // --------------------------------------------------------------------------
  // Export to CSV (UTF-8 BOM for Excel & Google Sheets)
  // --------------------------------------------------------------------------

  exportCsvBtn.addEventListener('click', () => {
    const rows = getFilteredSales();
    if (rows.length === 0) {
      showToast('No sales records to export.');
      return;
    }

    const headers = [
      'Date',
      'Item Name',
      'Category',
      'Quantity',
      'Puhunan per Unit (PHP)',
      'Benta per Unit (PHP)',
      'Total Puhunan (PHP)',
      'Total Sales (PHP)',
      'Tubo / Profit (PHP)',
      'Payment Status',
    ];

    const escapeCsv = (val) => {
      const str = String(val ?? '');
      if (/[",\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const csvLines = [headers.join(',')];
    rows.forEach((sale) => {
      const totalCost = roundPeso(sale.quantity * sale.costPrice);
      const totalSales = roundPeso(sale.quantity * sale.sellingPrice);
      const profit = roundPeso(totalSales - totalCost);

      csvLines.push(
        [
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
        ]
          .map(escapeCsv)
          .join(',')
      );
    });

    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sari-sari-sales-${getTodayISO()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`Exported ${rows.length} sales to CSV!`);
  });

  // --------------------------------------------------------------------------
  // Week Navigation, Filter Listeners & Logout
  // --------------------------------------------------------------------------

  prevWeekBtn.addEventListener('click', () => {
    selectedWeekOffset -= 1;
    renderDashboard();
  });

  nextWeekBtn.addEventListener('click', () => {
    selectedWeekOffset += 1;
    renderDashboard();
  });

  thisWeekBtn.addEventListener('click', () => {
    selectedWeekOffset = 0;
    renderDashboard();
  });

  [searchInput, weekFilter, categoryFilter, statusFilter].forEach((el) => {
    el.addEventListener('input', renderSalesTable);
    el.addEventListener('change', renderSalesTable);
  });

  logoutBtn.addEventListener('click', async () => {
    logoutBtn.disabled = true;
    try {
      await fetch('/api/logout', { method: 'POST' });
    } finally {
      window.location.href = '/login.html';
    }
  });

  // --------------------------------------------------------------------------
  // Initial Data Load & Auth Check
  // --------------------------------------------------------------------------

  async function loadSales() {
    allSales = await apiRequest('/api/sales');
    renderDashboard();
  }

  async function boot() {
    try {
      const auth = await apiRequest('/api/auth/me');
      ownerNameEl.textContent = auth.username || 'admin';
      await loadSales();
    } catch (err) {
      // Redirect handled inside apiRequest on 401
    }
  }

  updateLivePreview();
  boot();
}
