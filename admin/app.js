const SUPABASE_URL = 'https://cahcgqmonxydoktcnljk.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_BnxcyoFIX7CWWkpISBc_2A_fdAAwks0';

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const $ = (id) => document.getElementById(id);

let session = null;
let currentFilter = 'pending';
let stats = null;
let settings = null;
let payouts = [];
let ledger = { ledger: [], revenue: [] };
let audit = [];
let faucetpay = null;
let faucetpayBalance = null;
let loading = false;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function fmtInt(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString('tr-TR') : '0';
}

function fmtUsdt(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? `${n.toFixed(2)} USDT` : '0.00 USDT';
}

function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
}

function statusLabel(status) {
  return ({
    pending: 'Bekliyor',
    approved: 'Onaylandı',
    processing: 'İşleniyor',
    paid: 'Ödendi',
    rejected: 'Reddedildi',
    failed: 'Başarısız',
    cancelled: 'İptal',
  })[status] || status;
}

function methodLabel(method) {
  return ({ faucetpay: 'FaucetPay', usdt_trc20: 'USDT TRC-20', sol: 'Solana' })[method] || method;
}

function ledgerLabel(type) {
  return ({ revenue: 'Gelir', payout: 'Ödeme', adjustment: 'Düzeltme', topup: 'Kasa ekleme' })[type] || type;
}

function toast(message, type = 'info') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast ${type}`;
  el.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add('hidden'), 4500);
}

function showLogin(message = '') {
  $('appView').classList.add('hidden');
  $('loginView').classList.remove('hidden');
  $('loginMessage').textContent = message;
}

function showApp() {
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  $('adminEmail').textContent = session?.user?.email ?? '';
}

async function api(action, payload = {}) {
  const { data, error } = await sb.functions.invoke('admin-api', {
    body: { action, ...payload },
  });

  if (error) {
    let message = error.message || 'Sunucu hatası.';
    const context = error.context;
    if (context && typeof context.json === 'function') {
      try {
        const body = await context.json();
        if (body?.error) message = body.error;
      } catch {
        // Keep the generic message.
      }
    }
    throw new Error(message);
  }

  if (!data?.ok) {
    throw new Error(data?.error || 'İşlem başarısız.');
  }

  return data;
}

async function refreshAll() {
  if (loading || !session) return;
  loading = true;
  try {
    const [statsRes, payoutsRes, ledgerRes, auditRes, settingsRes, fpRes] = await Promise.all([
      api('stats'),
      api('list_payouts', { status: currentFilter === 'all' ? null : currentFilter }),
      api('ledger'),
      api('audit_log', { limit: 50 }),
      api('get_settings'),
      api('faucetpay_status'),
    ]);

    stats = statsRes.stats;
    payouts = payoutsRes.payouts || [];
    ledger = { ledger: ledgerRes.ledger || [], revenue: ledgerRes.revenue || [] };
    audit = auditRes.audit || [];
    settings = settingsRes.settings;
    faucetpay = fpRes;

    renderStats();
    renderSystemStatus();
    renderPayouts();
    renderLedger();
    renderAudit();
    renderSettings();
    renderEnvBadge();
    void refreshFaucetPayBalance();
  } catch (error) {
    console.error(error);
    const message = String(error?.message || '');
    if (message.toLowerCase().includes('not an admin')) {
      await sb.auth.signOut();
      showLogin('Bu hesap yönetici olarak tanımlı değil.');
      return;
    }
    toast(message || 'Veriler yüklenemedi.', 'error');
  } finally {
    loading = false;
  }
}

async function refreshFaucetPayBalance() {
  try {
    faucetpayBalance = await api('faucetpay_balance');
  } catch (error) {
    faucetpayBalance = null;
  }
  renderSystemStatus();
}

function renderEnvBadge() {
  const badge = $('envBadge');
  if (!faucetpay) {
    badge.textContent = 'Durum bilinmiyor';
    badge.className = 'badge';
    return;
  }
  if (!faucetpay.configured) {
    badge.textContent = 'FaucetPay: anahtar yok';
    badge.className = 'badge test';
  } else if (faucetpay.live) {
    badge.textContent = `FaucetPay: CANLI (${faucetpay.currency}, ${faucetpay.version || 'v1'})`;
    badge.className = 'badge live';
  } else {
    badge.textContent = `FaucetPay: TEST (${faucetpay.currency}, ${faucetpay.version || 'v1'})`;
    badge.className = 'badge test';
  }
}

function renderStats() {
  const s = stats || {};
  const cards = [
    { label: 'Kullanıcılar', value: fmtInt(s.users), cls: '' },
    { label: 'Bugün aktif', value: fmtInt(s.active_today), cls: '' },
    { label: 'Bugün verilen puan', value: fmtInt(s.points_today), cls: 'gold' },
    { label: 'Bugün spin', value: fmtInt(s.spins_today), cls: '' },
    { label: 'Bu ay gelir', value: fmtUsdt(s.revenue_month), cls: 'green' },
    { label: 'Kasa rezervi', value: fmtUsdt(s.reserve), cls: Number(s.reserve) >= 0 ? 'green' : 'red' },
    { label: 'Bekleyen ödeme', value: `${fmtInt(s.pending_count)} / ${fmtUsdt(s.pending_amount)}`, cls: 'gold' },
    { label: 'Bugün ödenen', value: fmtUsdt(s.paid_today), cls: '' },
    {
      label: 'Kullanıcı payı (ay)',
      value: s.effective_user_share_month == null
        ? 'Gelir girilmedi'
        : `%${(Number(s.effective_user_share_month) * 100).toFixed(1)}`,
      cls: s.effective_user_share_month == null
        ? ''
        : Number(s.effective_user_share_month) <= Number(s.target_user_share ?? 0.7)
          ? 'green'
          : 'red',
    },
  ];

  $('statCards').innerHTML = cards.map((c) => `
    <div class="card">
      <div class="stat-label">${escapeHtml(c.label)}</div>
      <div class="stat-value ${c.cls}">${escapeHtml(c.value)}</div>
    </div>
  `).join('');
}

function renderSystemStatus() {
  const s = stats || {};
  const reserve = Number(s.reserve ?? 0);
  const pending = Number(s.pending_amount ?? 0);
  const coverage = pending > 0 ? reserve / pending : null;

  const rows = [
    ['Puan / 1 USDT', fmtInt(s.points_per_usdt)],
    ['Ödemeler', s.payouts_enabled ? 'Açık' : 'Kapalı'],
    ['FaucetPay', faucetpay?.live ? 'Canlı' : faucetpay?.configured ? 'Test modu' : 'Anahtar yok'],
    [
      'FaucetPay bakiyesi',
      faucetpayBalance?.balance != null && faucetpay?.decimals
        ? `${(Number(faucetpayBalance.balance) / 10 ** Number(faucetpay.decimals)).toFixed(2)} ${faucetpay.currency}`
        : '—',
    ],
    ['Bekleyen talep', `${fmtInt(s.pending_count)} adet / ${fmtUsdt(s.pending_amount)}`],
    ['Kasa rezervi', fmtUsdt(s.reserve)],
    ['Rezerv karşılama', coverage === null ? 'Bekleyen yok' : `${(coverage * 100).toFixed(0)}%`],
    ['Hedef pay', 'Kullanıcı %70 / Platform %30'],
    ['Aylık kullanıcı değeri', fmtUsdt(s.points_value_month)],
    ['Aylık platform payı', fmtUsdt(s.platform_share_month)],
    [
      '70/30 hedef oranı',
      s.target_points_per_usdt
        ? `${fmtInt(s.target_points_per_usdt)} puan = 1 USDT`
        : 'Gelir girilmedi',
    ],
    [
      'Paylaşım durumu',
      s.effective_user_share_month == null
        ? 'Gelir girilmedi'
        : Number(s.effective_user_share_month) <= Number(s.target_user_share ?? 0.7)
          ? 'Güvenli'
          : 'UYARI: %70 üstü',
    ],
  ];

  $('systemStatus').innerHTML = rows.map(([k, v]) => `
    <div class="status-row"><span class="muted">${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>
  `).join('');

  const badge = $('pendingBadge');
  const count = Number(s.pending_count ?? 0);
  badge.textContent = String(count);
  badge.classList.toggle('hidden', count === 0);
}

function renderPayouts() {
  const rows = $('payoutRows');
  const empty = $('payoutEmpty');

  if (!payouts.length) {
    rows.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  rows.innerHTML = payouts.map((p) => {
    const actions = [];
    if (p.status === 'pending') {
      actions.push(`<button class="btn primary small-btn" data-action="approve" data-id="${escapeHtml(p.id)}">Onayla</button>`);
      actions.push(`<button class="btn danger small-btn" data-action="reject" data-id="${escapeHtml(p.id)}">Reddet</button>`);
    } else if (p.status === 'approved' || p.status === 'processing') {
      actions.push(`<button class="btn primary small-btn" data-action="paid" data-id="${escapeHtml(p.id)}">Ödendi</button>`);
      actions.push(`<button class="btn danger small-btn" data-action="reject" data-id="${escapeHtml(p.id)}">Reddet</button>`);
    } else if (p.status === 'failed') {
      actions.push(`<button class="btn danger small-btn" data-action="reject" data-id="${escapeHtml(p.id)}">Reddet / iade</button>`);
    }

    return `
      <tr>
        <td>${escapeHtml(fmtDate(p.created_at))}</td>
        <td>
          <div>${escapeHtml(p.email || p.username || p.user_id)}</div>
          <div class="muted small">${escapeHtml(p.username || '')}</div>
        </td>
        <td class="amount">${escapeHtml(fmtUsdt(p.amount_usdt))}</td>
        <td>${escapeHtml(methodLabel(p.method))}</td>
        <td>${escapeHtml(p.destination)}</td>
        <td><span class="status-badge ${escapeHtml(p.status)}">${escapeHtml(statusLabel(p.status))}</span></td>
        <td><div class="actions">${actions.join('')}</div></td>
      </tr>
    `;
  }).join('');
}

async function handlePayoutAction(action, requestId) {
  try {
    if (action === 'approve') {
      if (!confirm('Bu ödeme talebini onaylıyorsun. Kasadaki rezerv kontrol edilecek. Devam?')) return;
      const result = await api('approve_payout', { requestId });
      if (result.status === 'paid') {
        toast('Ödeme gönderildi ve ödendi olarak işaretlendi.', 'success');
      } else if (result.status === 'test_mode' || result.status === 'not_configured') {
        toast(result.message || 'Onaylandı. Canlı gönderim kapalı.', 'info');
      } else {
        toast(result.message || 'Onaylandı. Manuel ödeme bekliyor.', 'success');
      }
    }

    if (action === 'reject') {
      const note = prompt('Reddetme nedeni (opsiyonel):') ?? '';
      const result = await api('reject_payout', { requestId, note });
      toast(result.result?.status === 'rejected' ? 'Talep reddedildi ve puan iade edildi.' : 'İşlem tamamlandı.', 'success');
    }

    if (action === 'paid') {
      const tx = prompt('Ödeme işlem numarası / referans (opsiyonel):') ?? '';
      const note = prompt('Not (opsiyonel):') ?? '';
      const result = await api('mark_paid', { requestId, providerTxId: tx, note });
      toast(result.result?.status === 'paid' ? 'Ödendi olarak işaretlendi.' : 'İşlem tamamlandı.', 'success');
    }

    await refreshAll();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function renderLedger() {
  const ledgerRows = $('ledgerRows');
  const revenueRows = $('revenueRows');

  ledgerRows.innerHTML = (ledger.ledger || []).map((row) => {
    const amount = Number(row.amount_usdt ?? 0);
    return `
      <tr>
        <td>${escapeHtml(fmtDate(row.created_at))}</td>
        <td>${escapeHtml(ledgerLabel(row.entry_type))}</td>
        <td class="amount" style="color:${amount < 0 ? 'var(--red)' : 'var(--green)'}">${escapeHtml(fmtUsdt(amount))}</td>
        <td>${escapeHtml(row.note || row.reference || '—')}</td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="4" class="empty">Kayıt yok.</td></tr>';

  revenueRows.innerHTML = (ledger.revenue || []).map((row) => `
    <tr>
      <td>${escapeHtml(fmtDate(row.created_at))}</td>
      <td>${escapeHtml(row.source)}</td>
      <td class="amount">${escapeHtml(fmtUsdt(row.amount_usdt))}</td>
      <td>${escapeHtml(row.period_start || '—')} → ${escapeHtml(row.period_end || '—')}</td>
    </tr>
  `).join('') || '<tr><td colspan="4" class="empty">Kayıt yok.</td></tr>';
}

function renderAudit() {
  const rows = $('auditRows');
  rows.innerHTML = (audit || []).map((row) => `
    <tr>
      <td>${escapeHtml(fmtDate(row.created_at))}</td>
      <td>${escapeHtml(row.actor_email || row.actor_id || '—')}</td>
      <td>${escapeHtml(row.action)}</td>
      <td>${escapeHtml(row.target_type || '')} ${escapeHtml(row.target_id || '')}</td>
      <td class="muted small">${escapeHtml(JSON.stringify(row.details || {}))}</td>
    </tr>
  `).join('') || '<tr><td colspan="5" class="empty">Kayıt yok.</td></tr>';
}

function renderSettings() {
  if (!settings) return;
  $('setPoints').value = settings.points_per_usdt ?? 200000;
  $('setMin').value = settings.min_payout_usdt ?? 1;
  $('setMaxUser').value = settings.max_payout_per_user_usdt ?? 1;
  $('setMaxDaily').value = settings.max_daily_payout_usdt ?? 10;
  $('setPayouts').checked = Boolean(settings.payouts_enabled);
  $('setFaucetpay').checked = Boolean(settings.faucetpay_enabled);
  $('setTrc20').checked = Boolean(settings.usdt_trc20_enabled);
  $('setSol').checked = Boolean(settings.sol_enabled);
}

async function login() {
  const email = $('email').value.trim();
  const password = $('password').value;
  if (!email || !password) {
    $('loginMessage').textContent = 'E-posta ve şifre gerekli.';
    return;
  }
  $('loginBtn').disabled = true;
  $('loginMessage').textContent = 'Giriş yapılıyor…';
  try {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    $('loginMessage').textContent = '';
  } catch (error) {
    $('loginMessage').textContent = error.message || 'Giriş başarısız.';
  } finally {
    $('loginBtn').disabled = false;
  }
}

async function sendMagicLink() {
  const email = $('email').value.trim();
  if (!email) {
    $('loginMessage').textContent = 'Önce e-posta adresini yaz.';
    return;
  }
  $('magicBtn').disabled = true;
  $('loginMessage').textContent = 'Giriş linki gönderiliyor…';
  try {
    const { error } = await sb.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.href },
    });
    if (error) throw error;
    $('loginMessage').textContent = 'E-postana giriş linki gönderildi. Gelen kutunu kontrol et.';
  } catch (error) {
    $('loginMessage').textContent = error.message || 'Giriş linki gönderilemedi.';
  } finally {
    $('magicBtn').disabled = false;
  }
}

async function logout() {
  await sb.auth.signOut();
  session = null;
  showLogin('');
}

function bindEvents() {
  $('loginBtn').addEventListener('click', login);
  $('magicBtn').addEventListener('click', sendMagicLink);
  $('password').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
  $('logoutBtn').addEventListener('click', logout);
  $('refreshBtn').addEventListener('click', refreshAll);

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      $(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });

  document.querySelectorAll('#payoutFilters .chip').forEach((chip) => {
    chip.addEventListener('click', async () => {
      document.querySelectorAll('#payoutFilters .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      currentFilter = chip.dataset.status;
      try {
        const res = await api('list_payouts', { status: currentFilter === 'all' ? null : currentFilter });
        payouts = res.payouts || [];
        renderPayouts();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  });

  $('payoutRows').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    void handlePayoutAction(button.dataset.action, button.dataset.id);
  });

  $('revenueFormToggle').addEventListener('click', () => {
    $('revenueForm').classList.toggle('hidden');
  });

  $('topupBtn').addEventListener('click', async () => {
    const amountRaw = prompt('Kasaya eklenecek tutar (USDT):');
    if (amountRaw === null) return;
    const amount = Number(amountRaw.replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) {
      toast('Geçerli bir tutar gir.', 'error');
      return;
    }
    const note = prompt('Not (opsiyonel):') ?? '';
    try {
      await api('topup_reserve', { amountUsdt: amount, note });
      toast('Kasa bakiyesi güncellendi.', 'success');
      await refreshAll();
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  $('revenueForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const amount = Number($('revAmount').value);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast('Geçerli bir tutar gir.', 'error');
      return;
    }
    try {
      await api('record_revenue', {
        source: $('revSource').value,
        amountUsdt: amount,
        periodStart: $('revStart').value || null,
        periodEnd: $('revEnd').value || null,
        note: $('revNote').value || null,
      });
      toast('Gelir kaydedildi ve kasaya eklendi.', 'success');
      $('revenueForm').reset();
      $('revenueForm').classList.add('hidden');
      await refreshAll();
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  $('settingsForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const pointsPerUsdt = Number($('setPoints').value);
    const minPayoutUsdt = Number($('setMin').value);
    const maxPayoutPerUserUsdt = Number($('setMaxUser').value);
    const maxDailyPayoutUsdt = Number($('setMaxDaily').value);

    if (![pointsPerUsdt, minPayoutUsdt, maxPayoutPerUserUsdt, maxDailyPayoutUsdt].every((n) => Number.isFinite(n) && n > 0)) {
      toast('Tüm sayısal alanlar 0’dan büyük olmalı.', 'error');
      return;
    }
    if (maxPayoutPerUserUsdt > maxDailyPayoutUsdt) {
      toast('Kullanıcı limiti toplam günlük limitten büyük olamaz.', 'error');
      return;
    }

    try {
      await api('update_settings', {
        pointsPerUsdt,
        minPayoutUsdt,
        maxPayoutPerUserUsdt,
        maxDailyPayoutUsdt,
        payoutsEnabled: $('setPayouts').checked,
        faucetpayEnabled: $('setFaucetpay').checked,
        usdtTrc20Enabled: $('setTrc20').checked,
        solEnabled: $('setSol').checked,
      });
      toast('Ayarlar kaydedildi.', 'success');
      await refreshAll();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

async function init() {
  bindEvents();

  sb.auth.onAuthStateChange((_event, nextSession) => {
    session = nextSession;
    if (nextSession) {
      showApp();
      void refreshAll();
    } else {
      showLogin('');
    }
  });

  const { data } = await sb.auth.getSession();
  if (data.session) {
    session = data.session;
    showApp();
    await refreshAll();
  } else {
    showLogin('');
  }
}

void init();
