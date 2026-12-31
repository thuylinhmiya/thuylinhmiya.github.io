const dashboardApi = async (url, options = {}) => {
  const response = await fetch(url, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Request failed.');
  return data;
};
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const money = (value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(value || 0));
const date = (value) => value ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(new Date(value)) : '—';
const titleCase = (value) => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const statusClass = (value) => ['completed','verified','passed','delivered','active','confirmed','resolved'].includes(value) ? 'good' : ['rejected','failed','cancelled','flagged','disputed','lost','refunded'].includes(value) ? 'bad' : 'pending';
const toast = (message, kind = 'success') => { const node = document.querySelector('#toast'); node.textContent = message; node.className = `toast visible ${kind}`; clearTimeout(window.__toastTimer); window.__toastTimer = setTimeout(() => node.className = 'toast', 3500); };

const PLATFORM_LABELS = { direct: 'Other', facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads' };
function normalizePlatform(value) {
  const key = String(value || 'direct').toLowerCase();
  return PLATFORM_LABELS[key] ? key : 'direct';
}
function platformBadge(platform, url = '', ref = '') {
  const key = normalizePlatform(platform);
  const label = PLATFORM_LABELS[key];
  const safeUrl = /^https?:\/\//i.test(String(url || '')) ? String(url) : '';
  const refHtml = ref ? `<small class="platform-ref">${escapeHtml(ref)}</small>` : '';
  const linkHtml = safeUrl && key !== 'direct' ? `<a class="platform-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : '';
  return `<div class="platform-cell"><span class="platform-badge ${key}">${escapeHtml(label)}</span>${refHtml}${linkHtml}</div>`;
}
function orderStatusCell(o) {
  const track = o.tracking_code ? `<small class="tracking-code">Track: ${escapeHtml(o.tracking_code)}</small>` : '';
  return `${badge(o.order_status)}${track}`;
}

const state = {
  role: null,
  user: null,
  data: null,
  view: 'overview',
  selectedProduct: null,
  shopQuery: '',
  shopPlatform: 'all',
  orderQuery: '',
  orderPlatform: 'all'
};
const navItems = {
  buyer: [['overview','⌂','Overview'],['shop','✦','Browse shop'],['sync','⇄','Link social order'],['orders','▤','My orders'],['notifications','♧','Notifications'],['account','◎','Account']],
  seller: [['overview','⌂','Overview'],['orders','▤','Orders'],['products','◇','Products'],['notifications','♧','Notifications'],['account','◎','Store profile']],
  admin: [['overview','⌂','Platform overview'],['verifications','◈','Verification queue'],['disputes','⚑','Disputes'],['users','◎','Users'],['orders','▤','All orders']]
};
function renderNav() {
  const unread = Number(state.data?.unreadCount || 0);
  document.querySelector('#sideNav').innerHTML = (navItems[state.role] || []).map(([key, icon, label]) => {
    const countBadge = key === 'notifications' && unread > 0
      ? `<span class="nav-badge">${unread > 99 ? '99+' : unread}</span>`
      : '';
    return `<a href="#${key}" data-view="${key}" class="${state.view === key ? 'active' : ''}"><span class="nav-icon">${icon}</span><span class="nav-text">${label}</span>${countBadge}</a>`;
  }).join('');
}
function statCard(label, value, foot, icon, accent = '') { return `<article class="stat-card ${accent}"><div class="stat-top">${label}<span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></article>`; }
function table(headers, rows, empty = 'No records found yet.', tableClass = '') { return `<div class="table-scroll"><table class="${tableClass}"><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}"><div class="empty-state compact">${empty}</div></td></tr>`}</tbody></table></div>`; }
function badge(value) { return `<span class="status-badge ${statusClass(value)}">${escapeHtml(titleCase(value))}</span>`; }
function panel(title, subtitle, content, action = '') { return `<section class="panel fade-in-panel"><div class="panel-head"><div><h2>${title}</h2><div class="panel-sub">${subtitle}</div></div>${action}</div>${content}</section>`; }
function markAllReadAction() {
  return Number(state.data?.unreadCount || 0) > 0
    ? '<button type="button" class="text-action-btn" data-action="mark-all-read">Mark all read</button>'
    : '';
}
function notificationList(items = []) {
  if (!items.length) return '<div class="empty-state compact">You are all caught up. New notifications will appear here.</div>';
  return `<div class="notification-list">${items.map(n => `
    <article class="notification-row ${n.is_read ? '' : 'unread'}">
      <span class="notification-dot ${n.is_read ? 'read' : ''}"></span>
      <div class="notification-body">
        <strong>${escapeHtml(n.title)}</strong>
        <p>${escapeHtml(n.message)}</p>
        <div class="notification-meta">
          <small>${date(n.created_at)}</small>
          ${n.is_read ? '' : `<button type="button" class="notif-mark-btn" data-action="mark-read" data-id="${escapeHtml(n.id)}">Mark read</button>`}
        </div>
      </div>
    </article>`).join('')}</div>`;
}

function filterMarketplace(items = [], limit = 0) {
  const q = state.shopQuery.trim().toLowerCase();
  const plat = ['facebook', 'instagram', 'threads'].includes(state.shopPlatform) ? state.shopPlatform : 'all';
  const filtered = items.filter((p) => {
    if (plat !== 'all' && normalizePlatform(p.source_platform) !== plat) return false;
    if (!q) return true;
    const hay = `${p.name || ''} ${p.description || ''} ${p.seller_name || ''} ${p.source_platform || ''}`.toLowerCase();
    return hay.includes(q);
  });
  return limit > 0 && !q && plat === 'all' ? filtered.slice(0, limit) : filtered;
}

function filterOrders(items = []) {
  const q = state.orderQuery.trim().toLowerCase();
  const plat = ['facebook', 'instagram', 'threads'].includes(state.orderPlatform) ? state.orderPlatform : 'all';
  return items.filter((o) => {
    if (plat !== 'all' && normalizePlatform(o.source_platform) !== plat) return false;
    if (!q) return true;
    const hay = `${o.order_code || ''} ${o.items || ''} ${o.seller_name || ''} ${o.buyer_name || ''} ${o.source_platform || ''} ${o.external_order_id || ''} ${o.tracking_code || ''} ${o.order_status || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

function shopGrid(items = []) {
  if (!items.length) return '<div class="empty-state compact">No matching products found. Try another keyword or filter!</div>';
  return `<div class="product-grid">${items.map(p => {
    const platKey = normalizePlatform(p.source_platform);
    const platLabel = PLATFORM_LABELS[platKey];
    const safeExt = /^https?:\/\//i.test(String(p.external_url || '')) ? String(p.external_url) : '';
    const extLink = safeExt && platKey !== 'direct' ? `<a class="platform-link" href="${escapeHtml(safeExt)}" target="_blank" rel="noopener noreferrer">View post ↗</a>` : '';
    return `<article class="product-card"><div class="product-thumb"><img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" loading="lazy"></div><div class="product-meta"><span class="platform-badge ${platKey}">${escapeHtml(platLabel)}</span><span class="product-stock">${p.stock_quantity} left</span></div><h3>${escapeHtml(p.name)}</h3><div class="product-seller-row"><span>${escapeHtml(p.seller_name)}</span>${extLink}</div><p>${escapeHtml(p.description || 'Verified product listing.')}</p><div class="product-foot"><strong class="product-price">${money(p.price)}</strong><button class="buy-button" data-action="open-order" data-id="${escapeHtml(p.id)}">Buy now ↗</button></div></article>`;
  }).join('')}</div>`;
}

function shopFilterBarHtml() {
  const activePlat = ['facebook', 'instagram', 'threads'].includes(state.shopPlatform) ? state.shopPlatform : 'all';
  const pills = [
    ['all', 'All'],
    ['facebook', 'Facebook'],
    ['instagram', 'Instagram'],
    ['threads', 'Threads']
  ].map(([key, label]) => `<button type="button" class="filter-pill ${activePlat === key ? 'active' : ''}" data-shop-platform="${key}">${label}</button>`).join('');
  return `<div class="filter-bar"><input type="search" id="shopSearch" class="filter-search" value="${escapeHtml(state.shopQuery)}" placeholder="Search products, cosmetics, tech, clothes..."><div class="filter-pills">${pills}</div></div>`;
}

function orderFilterBarHtml() {
  const activePlat = ['facebook', 'instagram', 'threads'].includes(state.orderPlatform) ? state.orderPlatform : 'all';
  const pills = [
    ['all', 'All'],
    ['facebook', 'Facebook'],
    ['instagram', 'Instagram'],
    ['threads', 'Threads']
  ].map(([key, label]) => `<button type="button" class="filter-pill ${activePlat === key ? 'active' : ''}" data-order-platform="${key}">${label}</button>`).join('');
  return `<div class="filter-bar"><input type="search" id="orderSearch" class="filter-search" value="${escapeHtml(state.orderQuery)}" placeholder="Search by order code, product, seller/buyer, or tracking code..."><div class="filter-pills">${pills}</div></div>`;
}

function socialSyncPanel() {
  return panel(
    'Link social order (Threads · Instagram · Facebook)',
    'Enter any item and price you agreed on via Facebook, Instagram, or Threads',
    `<div class="social-platform-info">
      <div class="platform-info-card"><span class="platform-badge facebook">Facebook</span><p>Marketplace listings, fanpage posts &amp; Messenger DM orders.</p></div>
      <div class="platform-info-card"><span class="platform-badge instagram">Instagram</span><p>Reels, Stories &amp; shop DM order references.</p></div>
      <div class="platform-info-card"><span class="platform-badge threads">Threads</span><p>Thread post deals &amp; direct seller links.</p></div>
    </div>
    <form id="syncForm" class="inline-form sync-form">
      <label>Source platform
        <select name="platform" required>
          <option value="facebook">Facebook (Marketplace / Post / DM)</option>
          <option value="instagram">Instagram (Post / Reel / DM)</option>
          <option value="threads">Threads (Post / Reply)</option>
        </select>
      </label>
      <label>Product name
        <input name="productName" required minlength="2" maxlength="255" placeholder="e.g. Dior Velvet Lipstick, Denim Jacket...">
      </label>
      <label>Unit price (VND)
        <input name="unitPrice" type="number" min="1000" step="1000" required placeholder="e.g. 450000">
      </label>
      <label>Quantity
        <input name="quantity" type="number" min="1" max="100" value="1" required>
      </label>
      <label>Seller / Shop name (optional)
        <input name="sellerName" maxlength="120" placeholder="e.g. @vy.cosmetics or Facebook Shop">
      </label>
      <label>Original post / profile URL (optional)
        <input name="externalUrl" type="url" placeholder="https://www.threads.net/@shop/post/... or FB/IG link">
      </label>
      <label>External order / DM reference (optional)
        <input name="externalOrderId" maxlength="80" placeholder="Auto-generated if left blank (e.g. TH-1042)">
      </label>
      <label>Note (optional)
        <input name="note" maxlength="300" placeholder="e.g. Confirmed price in IG DM">
      </label>
      <button class="primary-button" type="submit">Sync &amp; import order <span>⇄</span></button>
    </form>
    <p class="sync-disclaimer">Note: Shipping fee (₫30,000) is added automatically. In this academic prototype, syncing simulates a Meta Webhook/Open API adapter.</p>`
  );
}

function buyerOrderActions(o) {
  const btns = [];
  if (o.order_status === 'awaiting_payment') {
    btns.push(`<button class="table-action" data-action="resubmit-payment" data-id="${o.id}" data-code="${escapeHtml(o.order_code)}" data-total="${escapeHtml(o.total_amount)}">Resubmit payment</button>`);
  }
  if (o.order_status === 'delivered') {
    btns.push(`<button class="table-action approve" data-action="confirm-delivery" data-id="${o.id}">Confirm received</button>`);
  }
  if (['confirmed', 'processing', 'shipped', 'delivered'].includes(o.order_status)) {
    btns.push(`<button class="table-action reject" data-action="open-dispute" data-id="${o.id}" data-code="${escapeHtml(o.order_code)}">Report issue</button>`);
  }
  return btns.length ? `<div class="action-group">${btns.join('')}</div>` : '—';
}

function buyerView(data) {
  const s = data.stats;
  const rows = data.orders.slice(0, 8).map(o => `<tr><td><strong>${escapeHtml(o.order_code)}</strong><small>${escapeHtml(o.items || date(o.created_at))}</small></td><td>${platformBadge(o.source_platform, o.external_url, o.external_order_id)}</td><td>${escapeHtml(o.seller_name)}</td><td>${money(o.total_amount)}</td><td>${badge(o.payment_status || o.order_status)}</td><td>${orderStatusCell(o)}</td><td>${buyerOrderActions(o)}</td></tr>`).join('');
  return `<section class="stat-grid">${statCard('Total orders', s.total_orders, 'All purchases on your account', '▤')}${statCard('Active orders', s.active_orders, 'Orders still in progress', '◷')}${statCard('Completed orders', s.completed_orders, 'Successfully completed', '✓')}${statCard('Completed spend', money(s.completed_spend), 'Delivered and completed orders', '↗', 'sand-card')}</section>
  <div class="content-grid dashboard-content-grid">${panel('Recent orders','Orders from Facebook, Instagram & Threads',table(['Order','Platform','Seller','Total','Payment','Order status','Action'],rows,'Your purchases will appear here when you place an order.'),'<a class="text-link" href="#sync" data-view="sync">Link social order ⇄</a>')}${panel('Latest notifications','Updates related to your purchases',notificationList((data.notifications || []).slice(0, 6)),markAllReadAction())}</div>
  <div class="section-heading"><div><h2>Marketplace products</h2><p>Search or filter listings across Facebook, Instagram &amp; Threads.</p></div><a class="text-link" href="#shop" data-view="shop">Full shop ↗</a></div>
  ${shopFilterBarHtml()}<div id="shopGridWrap" data-limit="6">${shopGrid(filterMarketplace(data.marketplace || [], 6))}</div>
  <div class="section-heading"><div><h2>Purchase journey</h2><p>Each order moves through clear, traceable stages.</p></div></div><div class="journey-grid"><div class="journey-card"><span>01</span><strong>Link or order</strong><small>Buy directly or import a listing from Facebook, Instagram, or Threads.</small></div><div class="journey-card"><span>02</span><strong>Verification</strong><small>Automated checks and manual review when needed.</small></div><div class="journey-card"><span>03</span><strong>Delivery</strong><small>Follow shipment updates and tracking numbers until arrival.</small></div></div>`;
}

function sellerStatsHtml(s) {
  return `<section class="stat-grid">${statCard('Products', s.total_products, `${s.active_products} currently active`, '◇')}${statCard('Total orders', s.total_orders, 'Orders received by your store', '▤')}${statCard('Open orders', s.open_orders, 'Require attention or processing', '◷')}${statCard('Verified revenue', money(s.verified_revenue), 'Payments marked verified', '↗', 'sand-card')}</section>`;
}

function sellerProductRow(p) {
  return `<tr>
    <td><div class="table-product-cell"><img class="table-thumb" src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" loading="lazy"><div><strong>${escapeHtml(p.name)}</strong><small>Added ${date(p.created_at)}</small></div></div></td>
    <td data-label="Platform">${platformBadge(p.source_platform, p.external_url)}</td>
    <td data-label="Price">${money(p.price)}</td>
    <td data-label="Stock">${p.stock_quantity}</td>
    <td data-label="Status">${badge(p.status)}</td>
    <td data-label="Action"><button class="table-action" data-action="toggle-stock" data-id="${p.id}" data-stock="${p.stock_quantity}">${p.stock_quantity > 0 ? 'Set out of stock' : 'Restock'}</button></td>
  </tr>`;
}

function sellerView(data) {
  const s = data.stats;
  const orderRows = data.orders.slice(0, 8).map(o => `<tr><td><strong>${escapeHtml(o.order_code)}</strong><small>${date(o.created_at)}</small></td><td>${platformBadge(o.source_platform, o.external_url, o.external_order_id)}</td><td>${escapeHtml(o.buyer_name)}</td><td>${escapeHtml(o.items || '—')}</td><td>${money(o.total_amount)}</td><td>${badge(o.payment_status || 'pending')}</td><td>${orderStatusCell(o)}</td><td>${o.order_status === 'confirmed' ? `<button class="table-action" data-action="order-processing" data-id="${o.id}">Start processing</button>` : o.order_status === 'processing' ? `<button class="table-action" data-action="order-shipped" data-id="${o.id}">Mark shipped</button>` : o.order_status === 'shipped' ? `<button class="table-action approve" data-action="order-delivered" data-id="${o.id}">Mark delivered</button>` : '—'}</td></tr>`).join('');
  const productRows = data.products.map(sellerProductRow).join('');
  return `${sellerStatsHtml(s)}
  <div class="content-grid dashboard-content-grid">${panel('Incoming orders','Orders from Facebook, Instagram & Threads',table(['Order','Platform','Buyer','Items','Total','Payment','Order status','Next step'],orderRows,'New orders will appear here.'),'<a class="text-link" href="#orders" data-view="orders">All orders ↗</a>')}${panel('Add a product','Publish an item and link its social post',`<form id="productForm" class="inline-form"><label>Product name<input name="name" required minlength="2" maxlength="255" placeholder="e.g. Wireless headphones"></label><label>Source platform<select name="sourcePlatform"><option value="facebook">Facebook</option><option value="instagram">Instagram</option><option value="threads">Threads</option></select></label><label>Social post URL (optional)<input name="externalUrl" type="url" placeholder="https://www.instagram.com/p/..."></label><label>Price (VND)<input name="price" type="number" min="0" step="1" required placeholder="590000"></label><label>Stock quantity<input name="stockQuantity" type="number" min="0" step="1" value="10" required></label><label>Product image URL (optional)<input name="imageUrl" type="url" placeholder="https://images.unsplash.com/..."></label><label>Description<textarea name="description" rows="2" placeholder="Product details"></textarea></label><button class="primary-button" type="submit">Create product <span>↗</span></button></form>`)}</div>
  ${panel('Product catalogue','Manage availability, stock and linked platforms',table(['Product','Platform','Price','Stock','Status','Action'],productRows,'Your catalogue is empty. Add your first product above.','mobile-cards'))}`;
}

function adminView(data) {
  const s = data.stats;
  const queueRows = data.verificationQueue.map(t => `<tr><td><strong>${escapeHtml(t.transaction_reference)}</strong><small>${escapeHtml(t.order_code)}</small></td><td>${platformBadge(t.source_platform, t.external_url, t.external_order_id)}</td><td>${escapeHtml(t.buyer_name)}</td><td>${escapeHtml(t.seller_name)}</td><td>${money(t.amount)}</td><td>${badge(t.payment_status)}</td><td><div class="action-group"><button class="table-action approve" data-action="verify" data-id="${t.transaction_id}" data-decision="verified">Approve</button><button class="table-action reject" data-action="verify" data-id="${t.transaction_id}" data-decision="rejected">Reject</button></div></td></tr>`).join('');
  const disputeRows = data.disputes.map(d => `<tr><td><strong>${escapeHtml(d.order_code)}</strong><small>${date(d.created_at)}</small></td><td>${escapeHtml(d.opened_by)}</td><td><strong>${escapeHtml(titleCase(d.reason))}</strong><small>${escapeHtml(d.description)}</small></td><td>${badge(d.dispute_status)}</td><td><div class="action-group"><button class="table-action approve" data-action="resolve-dispute" data-id="${d.id}" data-decision="resolved">Resolve</button><button class="table-action reject" data-action="resolve-dispute" data-id="${d.id}" data-decision="rejected">Dismiss</button></div></td></tr>`).join('');
  const userRows = data.users.map(u => `<tr><td><strong>${escapeHtml(u.full_name)}</strong><small>${escapeHtml(u.email)}</small></td><td>${badge(u.role)}</td><td>${badge(u.is_active ? 'active' : 'inactive')}</td><td>${date(u.created_at)}</td></tr>`).join('');
  const orderRows = data.recentOrders.slice(0, 10).map(o => `<tr><td><strong>${escapeHtml(o.order_code)}</strong><small>${date(o.created_at)}</small></td><td>${platformBadge(o.source_platform, o.external_url, o.external_order_id)}</td><td>${escapeHtml(o.buyer_name)}</td><td>${escapeHtml(o.seller_name)}</td><td>${money(o.total_amount)}</td><td>${orderStatusCell(o)}</td></tr>`).join('');
  return `<section class="stat-grid">${statCard('Registered users', s.total_users, 'Buyer, seller and admin accounts', '◎')}${statCard('Pending reviews', s.pending_verifications, 'Transactions awaiting admin review', '◈')}${statCard('Open disputes', s.open_disputes, 'Cases requiring attention', '⚑')}${statCard('Verified volume', money(s.verified_volume), 'Transactions marked verified', '↗', 'sand-card')}</section>
  <div class="content-grid dashboard-content-grid">${panel('Verification queue','Review payments across Facebook, Instagram & Threads orders',table(['Transaction','Platform','Buyer','Seller','Amount','Status','Decision'],queueRows,'No transactions are waiting for manual review.'),'<a class="text-link" href="#verifications" data-view="verifications">Open queue ↗</a>')}${panel('Open disputes','Cases requiring administrative attention',table(['Order','Opened by','Reason','Status','Decision'],disputeRows,'No open disputes.'),'<a class="text-link" href="#disputes" data-view="disputes">View disputes ↗</a>')}</div>
  <div class="content-grid dashboard-content-grid">${panel('Recent users','Latest accounts registered on TrustLedger',table(['User','Role','Status','Joined'],userRows,'No users found.'))}${panel('Recent orders','Platform-wide order activity',table(['Order','Platform','Buyer','Seller','Total','Status'],orderRows,'No orders found.'))}</div>`;
}

function renderOrdersTableHtml(list) {
  const filtered = filterOrders(list);
  if (state.role === 'buyer') {
    const rows = filtered.map(o => `<tr><td><strong>${escapeHtml(o.order_code)}</strong><small>${escapeHtml(o.items || date(o.created_at))}</small></td><td>${platformBadge(o.source_platform, o.external_url, o.external_order_id)}</td><td>${escapeHtml(o.seller_name || '')}</td><td>${money(o.total_amount)}</td><td>${badge(o.payment_status || '—')}</td><td>${orderStatusCell(o)}</td><td>${buyerOrderActions(o)}</td></tr>`).join('');
    return table(['Order','Platform','Seller','Total','Payment','Order status','Action'],rows,'No matching orders found.');
  }
  const rows = filtered.map(o => `<tr><td><strong>${escapeHtml(o.order_code)}</strong><small>${escapeHtml(o.items || date(o.created_at))}</small></td><td>${platformBadge(o.source_platform, o.external_url, o.external_order_id)}</td><td>${escapeHtml(o.buyer_name || o.seller_name || '')}</td><td>${money(o.total_amount)}</td><td>${badge(o.payment_status || '—')}</td><td>${orderStatusCell(o)}</td></tr>`).join('');
  return table(['Order','Platform','Other party','Total','Payment','Order status'],rows,'No matching orders found.');
}

function renderSection(view) {
  const d = state.data;
  if (view === 'overview') return state.role === 'buyer' ? buyerView(d) : state.role === 'seller' ? sellerView(d) : adminView(d);
  if (view === 'shop' && state.role === 'buyer') {
    return panel('Browse shop','Listings linked from Facebook, Instagram & Threads',`${shopFilterBarHtml()}<div id="shopGridWrap" data-limit="0">${shopGrid(filterMarketplace(d.marketplace || [], 0))}</div>`);
  }
  if (view === 'sync' && state.role === 'buyer') return socialSyncPanel();
  if (view === 'orders') {
    const list = state.role === 'admin' ? d.recentOrders : d.orders;
    return panel(
      state.role === 'buyer' ? 'My orders' : state.role === 'seller' ? 'Store orders' : 'All orders',
      'Cross-platform order records and shipment tracking',
      `${orderFilterBarHtml()}<div id="ordersTableWrap">${renderOrdersTableHtml(list)}</div>`
    );
  }
  if (view === 'products' && state.role === 'seller') {
    const productRows = d.products.map(sellerProductRow).join('');
    return sellerStatsHtml(d.stats) + panel('Product catalogue','Current products and social links',table(['Product','Platform','Price','Stock','Status','Action'],productRows,'Your catalogue is empty. Add your first product in Overview.','mobile-cards'));
  }
  if (view === 'notifications' && state.role !== 'admin') {
    const unread = Number(d.unreadCount || 0);
    const sub = unread > 0 ? `You have ${unread} unread notification${unread === 1 ? '' : 's'}` : 'All notifications are read';
    return panel('Notifications', sub, notificationList(d.notifications), markAllReadAction());
  }
  if (view === 'verifications' && state.role === 'admin') return panel('Verification queue','Manual review actions are recorded in the audit log',table(['Transaction','Platform','Buyer','Seller','Amount','Status','Decision'],d.verificationQueue.map(t=>`<tr><td>${escapeHtml(t.transaction_reference)}<small>${escapeHtml(t.order_code)}</small></td><td>${platformBadge(t.source_platform, t.external_url, t.external_order_id)}</td><td>${escapeHtml(t.buyer_name)}</td><td>${escapeHtml(t.seller_name)}</td><td>${money(t.amount)}</td><td>${badge(t.payment_status)}</td><td><div class="action-group"><button class="table-action approve" data-action="verify" data-id="${t.transaction_id}" data-decision="verified">Approve</button><button class="table-action reject" data-action="verify" data-id="${t.transaction_id}" data-decision="rejected">Reject</button></div></td></tr>`).join('')));
  if (view === 'disputes' && state.role === 'admin') return panel('Dispute management','Open and in-review cases',table(['Order','Opened by','Reason','Status','Decision'],d.disputes.map(x=>`<tr><td><strong>${escapeHtml(x.order_code)}</strong><small>${date(x.created_at)}</small></td><td>${escapeHtml(x.opened_by)}</td><td><strong>${escapeHtml(titleCase(x.reason))}</strong><small>${escapeHtml(x.description)}</small></td><td>${badge(x.dispute_status)}</td><td><div class="action-group"><button class="table-action approve" data-action="resolve-dispute" data-id="${x.id}" data-decision="resolved">Resolve</button><button class="table-action reject" data-action="resolve-dispute" data-id="${x.id}" data-decision="rejected">Dismiss</button></div></td></tr>`).join(''),'No open disputes.'));
  if (view === 'users' && state.role === 'admin') return panel('User directory','Accounts registered on the platform',table(['User','Role','Status','Joined'],d.users.map(u=>`<tr><td>${escapeHtml(u.full_name)}<small>${escapeHtml(u.email)}</small></td><td>${badge(u.role)}</td><td>${badge(u.is_active?'active':'inactive')}</td><td>${date(u.created_at)}</td></tr>`).join('')));
  if (view === 'account') return panel('Account details','Your authenticated TrustLedger identity',`<div class="account-grid"><div><small>Full name</small><strong>${escapeHtml(state.user.fullName)}</strong></div><div><small>Email address</small><strong>${escapeHtml(state.user.email)}</strong></div><div><small>Role</small><strong>${titleCase(state.role)}</strong></div><div><small>Access</small><strong>Role-based session</strong></div></div>`);
  return panel('Workspace','Select an available workspace section','<div class="empty-state compact">This section is not available for your account role.</div>');
}

function ensureOrderModal() {
  if (document.querySelector('#orderModal')) return;
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-backdrop" id="orderModal" aria-hidden="true">
      <div class="modal-card">
        <div class="modal-head">
          <div><h2 id="orderModalTitle">Place order</h2><p id="orderModalSub" class="panel-sub"></p></div>
          <button type="button" class="modal-close" id="closeOrderModal" aria-label="Close">✕</button>
        </div>
        <img id="orderModalImg" class="order-modal-thumb" src="" alt="Product preview">
        <form id="orderForm" class="inline-form">
          <input type="hidden" name="productId" id="orderProductId">
          <label>Quantity<input name="quantity" id="orderQuantity" type="number" min="1" value="1" required></label>
          <label>Recipient name<input name="recipientName" id="orderRecipient" required minlength="2"></label>
          <label>Phone number<input name="phone" required minlength="6" placeholder="0901234567"></label>
          <label>Delivery address<input name="addressLine" required minlength="4" placeholder="12 Tran Duy Hung"></label>
          <label>City<input name="city" required minlength="2" value="Ha Noi"></label>
          <label>Payment note (optional)<input name="note" placeholder="e.g. Bank transfer ref #12345"></label>
          <div class="order-summary-box" id="orderSummary"></div>
          <button class="primary-button" type="submit">Place order & Submit payment <span>↗</span></button>
        </form>
      </div>
    </div>
  `);
  const updateSummary = () => {
    if (!state.selectedProduct) return;
    const qty = Math.max(1, Number(document.querySelector('#orderQuantity').value || 1));
    const sub = Number(state.selectedProduct.price) * qty;
    const ship = 30000;
    document.querySelector('#orderSummary').innerHTML = `<div><span>Subtotal</span><strong>${money(sub)}</strong></div><div><span>Shipping fee</span><strong>${money(ship)}</strong></div><div class="total-row"><span>Total payment</span><strong>${money(sub + ship)}</strong></div>`;
  };
  document.querySelector('#orderQuantity').addEventListener('input', updateSummary);
  document.querySelector('#closeOrderModal').addEventListener('click', closeOrderModal);
  document.querySelector('#orderModal').addEventListener('click', (e) => { if (e.target.id === 'orderModal') closeOrderModal(); });
  document.querySelector('#orderForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const btn = event.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const res = await dashboardApi('/api/dashboard/orders', {
        method: 'POST',
        body: JSON.stringify({
          productId: form.get('productId'),
          quantity: Number(form.get('quantity')),
          recipientName: form.get('recipientName'),
          phone: form.get('phone'),
          addressLine: form.get('addressLine'),
          city: form.get('city'),
          note: form.get('note')
        })
      });
      closeOrderModal();
      event.target.reset();
      toast(res.message || 'Order placed successfully!');
      await refresh();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

function openOrderModal(product) {
  ensureOrderModal();
  state.selectedProduct = product;
  const plat = PLATFORM_LABELS[normalizePlatform(product.source_platform)];
  document.querySelector('#orderModalTitle').textContent = product.name;
  document.querySelector('#orderModalSub').textContent = `Source: ${plat} · Sold by ${product.seller_name} · ${product.stock_quantity} left`;
  const img = document.querySelector('#orderModalImg');
  img.src = product.image_url;
  img.alt = product.name;
  document.querySelector('#orderProductId').value = product.id;
  const qtyInput = document.querySelector('#orderQuantity');
  qtyInput.value = 1;
  qtyInput.max = product.stock_quantity;
  document.querySelector('#orderRecipient').value = state.user?.fullName || '';
  qtyInput.dispatchEvent(new Event('input'));
  document.querySelector('#orderModal').classList.add('open');
}

function closeOrderModal() {
  document.querySelector('#orderModal')?.classList.remove('open');
}

function ensureDisputeModal() {
  if (document.querySelector('#disputeModal')) return;
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-backdrop" id="disputeModal" aria-hidden="true">
      <div class="modal-card">
        <div class="modal-head">
          <div><h2>Report order issue</h2><p id="disputeModalSub" class="panel-sub"></p></div>
          <button type="button" class="modal-close" id="closeDisputeModal" aria-label="Close">✕</button>
        </div>
        <form id="disputeForm" class="inline-form">
          <input type="hidden" id="disputeOrderId">
          <label>Reason
            <select name="reason" required>
              <option value="Item not received">Item not received</option>
              <option value="Damaged or defective item">Damaged or defective item</option>
              <option value="Wrong item received">Wrong item received</option>
              <option value="Missing parts or accessories">Missing parts or accessories</option>
              <option value="Other issue">Other issue</option>
            </select>
          </label>
          <label>Description
            <textarea name="description" rows="4" required minlength="5" maxlength="2000" placeholder="Describe the issue clearly so an admin can review it..."></textarea>
          </label>
          <button class="primary-button" type="submit">Submit dispute <span>⚑</span></button>
        </form>
      </div>
    </div>
  `);
  const closeIt = () => document.querySelector('#disputeModal')?.classList.remove('open');
  document.querySelector('#closeDisputeModal').addEventListener('click', closeIt);
  document.querySelector('#disputeModal').addEventListener('click', (e) => { if (e.target.id === 'disputeModal') closeIt(); });
  document.querySelector('#disputeForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const orderId = document.querySelector('#disputeOrderId').value;
    const form = new FormData(event.target);
    const btn = event.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const res = await dashboardApi(`/api/dashboard/orders/${orderId}/dispute`, {
        method: 'POST',
        body: JSON.stringify({ reason: form.get('reason'), description: form.get('description') })
      });
      closeIt();
      event.target.reset();
      toast(res.message || 'Dispute submitted.');
      await refresh();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

function openDisputeModal(orderId, orderCode) {
  ensureDisputeModal();
  document.querySelector('#disputeOrderId').value = orderId;
  document.querySelector('#disputeModalSub').textContent = `Order ${orderCode}`;
  document.querySelector('#disputeModal').classList.add('open');
}

function ensureResubmitModal() {
  if (document.querySelector('#resubmitModal')) return;
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-backdrop" id="resubmitModal" aria-hidden="true">
      <div class="modal-card">
        <div class="modal-head">
          <div><h2>Resubmit payment</h2><p id="resubmitModalSub" class="panel-sub"></p></div>
          <button type="button" class="modal-close" id="closeResubmitModal" aria-label="Close">✕</button>
        </div>
        <form id="resubmitForm" class="inline-form">
          <input type="hidden" id="resubmitOrderId">
          <label>Payment method
            <select name="paymentMethod" required>
              <option value="bank_transfer">Bank transfer</option>
              <option value="e_wallet">E-Wallet (MoMo / ZaloPay)</option>
            </select>
          </label>
          <label>Transfer / receipt reference
            <input name="reference" required minlength="2" maxlength="120" placeholder="e.g. VCB 8842910">
          </label>
          <label>Payment proof URL (optional)
            <input name="proofUrl" type="url" placeholder="https://...">
          </label>
          <label>Note for reviewer (optional)
            <input name="note" maxlength="300" placeholder="e.g. Re-uploaded transfer details">
          </label>
          <button class="primary-button" type="submit">Submit updated payment <span>↗</span></button>
        </form>
      </div>
    </div>
  `);
  const closeIt = () => document.querySelector('#resubmitModal')?.classList.remove('open');
  document.querySelector('#closeResubmitModal').addEventListener('click', closeIt);
  document.querySelector('#resubmitModal').addEventListener('click', (e) => { if (e.target.id === 'resubmitModal') closeIt(); });
  document.querySelector('#resubmitForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const orderId = document.querySelector('#resubmitOrderId').value;
    const form = new FormData(event.target);
    const btn = event.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const res = await dashboardApi(`/api/dashboard/orders/${orderId}/resubmit-payment`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod: form.get('paymentMethod'),
          reference: form.get('reference'),
          proofUrl: form.get('proofUrl'),
          note: form.get('note')
        })
      });
      closeIt();
      event.target.reset();
      toast(res.message || 'Payment resubmitted.');
      await refresh();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

function openResubmitModal(orderId, orderCode, totalAmount) {
  ensureResubmitModal();
  document.querySelector('#resubmitOrderId').value = orderId;
  document.querySelector('#resubmitModalSub').textContent = `Order ${orderCode} · Amount due: ${money(totalAmount)}`;
  document.querySelector('#resubmitModal').classList.add('open');
}

async function loadDashboard() {
  try {
    const { user, role, data } = await dashboardApi('/api/dashboard/overview');
    state.user = user; state.role = role; state.data = data;
    document.title = `${titleCase(role)} Dashboard | TrustLedger`;
    document.querySelector('#dashboardTitle').textContent = role === 'admin' ? 'Platform at a glance.' : `Welcome back, ${user.fullName.split(' ')[0]}.`;
    document.querySelector('#dashboardDescription').textContent = role === 'buyer' ? 'Track and link orders from Facebook, Instagram & Threads.' : role === 'seller' ? 'Manage your catalogue, social links, incoming orders and verified sales.' : 'Monitor cross-platform orders, verification decisions and disputes.';
    document.querySelector('#topRole').textContent = titleCase(role);
    document.querySelector('#userLabel').textContent = user.fullName;
    document.querySelector('#avatar').textContent = user.fullName.trim().charAt(0).toUpperCase();
    document.querySelector('#todayLabel').textContent = new Intl.DateTimeFormat('en-US', { dateStyle: 'full' }).format(new Date());
    renderNav();
    document.querySelector('#dashboardContent').innerHTML = renderSection(state.view);
  } catch (error) {
    if (/Authentication required|Session is invalid|expired/i.test(error.message)) window.location.href = '/';
    else document.querySelector('#dashboardContent').innerHTML = `<div class="empty-state">Unable to load workspace: ${escapeHtml(error.message)}. Check your database connection and try again.</div>`;
  }
}

async function refresh(silent = false) {
  const { data } = await dashboardApi('/api/dashboard/overview');
  if (silent && JSON.stringify(data) === JSON.stringify(state.data)) return;
  state.data = data;
  renderNav();
  document.querySelector('#dashboardContent').innerHTML = renderSection(state.view);
}

setInterval(() => {
  const activeTag = document.activeElement?.tagName;
  const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
  const modalOpen = document.querySelector('#orderModal')?.classList.contains('open')
    || document.querySelector('#disputeModal')?.classList.contains('open')
    || document.querySelector('#resubmitModal')?.classList.contains('open');
  if (!document.hidden && state.role && !isTyping && !modalOpen) refresh(true).catch(() => {});
}, 15000);

document.addEventListener('input', (event) => {
  if (event.target.id === 'shopSearch') {
    state.shopQuery = event.target.value;
    const wrap = document.querySelector('#shopGridWrap');
    if (wrap) {
      const limit = Number(wrap.dataset.limit || 0);
      wrap.innerHTML = shopGrid(filterMarketplace(state.data?.marketplace || [], limit));
    }
  }
  if (event.target.id === 'orderSearch') {
    state.orderQuery = event.target.value;
    const wrap = document.querySelector('#ordersTableWrap');
    if (wrap && state.data) {
      const list = state.role === 'admin' ? state.data.recentOrders : state.data.orders;
      wrap.innerHTML = renderOrdersTableHtml(list || []);
    }
  }
});

document.addEventListener('click', async (event) => {
  const shopPill = event.target.closest('[data-shop-platform]');
  if (shopPill) {
    state.shopPlatform = shopPill.dataset.shopPlatform;
    document.querySelectorAll('[data-shop-platform]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.shopPlatform === state.shopPlatform);
    });
    const wrap = document.querySelector('#shopGridWrap');
    if (wrap) {
      const limit = Number(wrap.dataset.limit || 0);
      wrap.innerHTML = shopGrid(filterMarketplace(state.data?.marketplace || [], limit));
    }
    return;
  }
  const orderPill = event.target.closest('[data-order-platform]');
  if (orderPill) {
    state.orderPlatform = orderPill.dataset.orderPlatform;
    document.querySelectorAll('[data-order-platform]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.orderPlatform === state.orderPlatform);
    });
    const wrap = document.querySelector('#ordersTableWrap');
    if (wrap && state.data) {
      const list = state.role === 'admin' ? state.data.recentOrders : state.data.orders;
      wrap.innerHTML = renderOrdersTableHtml(list || []);
    }
    return;
  }
  const nav = event.target.closest('[data-view]');
  if (nav) { event.preventDefault(); state.view = nav.dataset.view; renderNav(); document.querySelector('#dashboardContent').innerHTML = renderSection(state.view); setSidebarOpen(false); return; }
  const action = event.target.closest('[data-action]');
  if (!action) return;
  if (action.dataset.action === 'open-order') {
    const product = (state.data?.marketplace || []).find((p) => String(p.id) === String(action.dataset.id));
    if (product) openOrderModal(product);
    return;
  }
  if (action.dataset.action === 'open-dispute') {
    openDisputeModal(action.dataset.id, action.dataset.code || '');
    return;
  }
  if (action.dataset.action === 'resubmit-payment') {
    openResubmitModal(action.dataset.id, action.dataset.code || '', action.dataset.total || 0);
    return;
  }
  action.disabled = true;
  try {
    if (action.dataset.action === 'mark-read') {
      await dashboardApi(`/api/dashboard/notifications/${action.dataset.id}/read`, { method: 'PATCH', body: '{}' });
    } else if (action.dataset.action === 'mark-all-read') {
      await dashboardApi('/api/dashboard/notifications/read-all', { method: 'POST', body: '{}' });
      toast('All notifications marked as read.');
    } else if (action.dataset.action === 'verify') {
      const decision = action.dataset.decision;
      const reason = decision === 'rejected' ? (window.prompt('Enter a reason for rejecting this payment evidence:') || '') : 'Payment evidence reviewed and approved by an administrator.';
      if (decision === 'rejected' && !reason.trim()) { action.disabled = false; return; }
      await dashboardApi(`/api/dashboard/transactions/${action.dataset.id}/review`, { method: 'POST', body: JSON.stringify({ decision, reason }) });
      toast(`Transaction ${decision}.`);
    } else if (action.dataset.action === 'resolve-dispute') {
      const decision = action.dataset.decision;
      const resolution = window.prompt(
        decision === 'resolved' ? 'Enter resolution / refund note:' : 'Enter reason for dismissing this dispute:',
        decision === 'resolved' ? 'Refund approved by administrator.' : 'Order verified as delivered properly.'
      );
      if (resolution === null) { action.disabled = false; return; }
      await dashboardApi(`/api/dashboard/disputes/${action.dataset.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ decision, resolution })
      });
      toast(`Dispute ${decision}.`);
    } else if (action.dataset.action === 'confirm-delivery') {
      await dashboardApi(`/api/dashboard/orders/${action.dataset.id}/confirm-delivery`, { method: 'POST', body: '{}' }); toast('Order marked as completed.');
    } else if (['order-processing', 'order-shipped', 'order-delivered'].includes(action.dataset.action)) {
      const status = action.dataset.action.replace('order-', '');
      await dashboardApi(`/api/dashboard/orders/${action.dataset.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); toast(`Order marked ${status}.`);
    } else if (action.dataset.action === 'toggle-stock') {
      const stockQuantity = Number(action.dataset.stock) > 0 ? 0 : 10;
      await dashboardApi(`/api/dashboard/products/${action.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ stockQuantity, status: stockQuantity ? 'active' : 'out_of_stock' }) }); toast('Product stock updated.');
    }
    await refresh();
  } catch (error) { toast(error.message, 'error'); action.disabled = false; }
});
document.addEventListener('submit', async (event) => {
  if (event.target.id === 'productForm') {
    event.preventDefault(); const form = new FormData(event.target); const button = event.target.querySelector('button[type=submit]'); button.disabled = true;
    try {
      await dashboardApi('/api/dashboard/products', {
        method: 'POST',
        body: JSON.stringify({
          name: form.get('name'),
          sourcePlatform: form.get('sourcePlatform'),
          externalUrl: form.get('externalUrl'),
          price: form.get('price'),
          stockQuantity: form.get('stockQuantity'),
          imageUrl: form.get('imageUrl'),
          description: form.get('description')
        })
      });
      toast('Product created successfully.');
      await refresh();
    } catch (error) { toast(error.message, 'error'); button.disabled = false; }
  }
  if (event.target.id === 'syncForm') {
    event.preventDefault(); const form = new FormData(event.target); const button = event.target.querySelector('button[type=submit]'); button.disabled = true;
    try {
      const res = await dashboardApi('/api/dashboard/orders/sync', {
        method: 'POST',
        body: JSON.stringify({
          platform: form.get('platform'),
          productName: form.get('productName'),
          unitPrice: Number(form.get('unitPrice')),
          quantity: Number(form.get('quantity')),
          sellerName: form.get('sellerName'),
          externalUrl: form.get('externalUrl'),
          externalOrderId: form.get('externalOrderId'),
          note: form.get('note')
        })
      });
      toast(res.message || 'Order synced successfully!');
      state.view = 'orders';
      renderNav();
      await refresh();
    } catch (error) { toast(error.message, 'error'); button.disabled = false; }
  }
});

const sidebarEl = document.querySelector('#sidebar');
const mobileMenuBtn = document.querySelector('#mobileMenu');
const backdropEl = document.createElement('div');
backdropEl.className = 'sidebar-backdrop';
document.body.appendChild(backdropEl);
const setSidebarOpen = (open) => {
  sidebarEl?.classList.toggle('open', open);
  backdropEl.classList.toggle('open', open);
};
mobileMenuBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  setSidebarOpen(!sidebarEl?.classList.contains('open'));
});
backdropEl.addEventListener('click', () => setSidebarOpen(false));
document.addEventListener('click', (e) => {
  if (e.target.closest('#sidebar [data-view]')) {
    setSidebarOpen(false);
    return;
  }
  if (!sidebarEl?.classList.contains('open')) return;
  if (!e.target.closest('#sidebar') && !e.target.closest('#mobileMenu')) {
    setSidebarOpen(false);
  }
});

loadDashboard();

const logoutButton = document.querySelector('#logoutButton');
logoutButton?.addEventListener('click', async () => { logoutButton.disabled = true; try { await dashboardApi('/api/auth/logout', { method: 'POST', body: '{}' }); } finally { window.location.href = '/'; } });

const THEME_KEY = 'tl_theme';
const applyTheme = (theme) => {
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  const btn = document.querySelector('#themeToggle');
  if (btn) {
    btn.textContent = isDark ? '☀ Light' : '☾ Dark';
    btn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
  }
};
const savedTheme = localStorage.getItem(THEME_KEY) || 'light';
applyTheme(savedTheme);
const topActions = document.querySelector('.top-actions');
if (topActions && !document.querySelector('#themeToggle')) {
  const themeBtn = document.createElement('button');
  themeBtn.type = 'button';
  themeBtn.id = 'themeToggle';
  themeBtn.className = 'theme-toggle';
  topActions.insertBefore(themeBtn, document.querySelector('#logoutButton'));
  applyTheme(savedTheme);
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  });
}