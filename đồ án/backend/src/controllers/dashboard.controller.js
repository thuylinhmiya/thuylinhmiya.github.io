const { pool } = require('../config/db');

const PRODUCT_IMAGE_MAP = [
  [/headphone|earbud|headset|tai nghe/i, 'https://images.unsplash.com/photo-1628116709703-c1c9ad550d36?auto=format&fit=crop&w=800&q=80'],
  [/keyboard|keycap|ban phim/i, 'https://images.unsplash.com/photo-1796599294983-c24da05c193a?auto=format&fit=crop&w=800&q=80'],
  [/mouse|chuot/i, 'https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?auto=format&fit=crop&w=800&q=80'],
  [/usb|hub|adapter|dock/i, 'https://images.unsplash.com/photo-1576012516247-a561f5ae0221?auto=format&fit=crop&w=800&q=80'],
  [/stand|holder|gia do/i, 'https://images.unsplash.com/photo-1623177578400-52c7f7113539?auto=format&fit=crop&w=800&q=80'],
  [/lamp|light|den/i, 'https://images.unsplash.com/photo-1517991104123-1d56a6e81ed9?auto=format&fit=crop&w=800&q=80']
];
const DEFAULT_PRODUCT_IMAGE = 'https://images.unsplash.com/photo-1623177578400-52c7f7113539?auto=format&fit=crop&w=800&q=80';

function sanitizeImageUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/')) return trimmed.slice(0, 1000);
  return '';
}

function resolveProductImage(name = '', customUrl = '') {
  const safeCustom = sanitizeImageUrl(customUrl);
  if (safeCustom) return safeCustom;
  for (const [pattern, url] of PRODUCT_IMAGE_MAP) {
    if (pattern.test(String(name))) return url;
  }
  return DEFAULT_PRODUCT_IMAGE;
}

let imageColumnPromise = null;
function ensureProductImageColumn() {
  if (!imageColumnPromise) {
    imageColumnPromise = pool.query('ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT').catch((err) => {
      imageColumnPromise = null;
      throw err;
    });
  }
  return imageColumnPromise;
}

async function buyerOverview(userId) {
  await ensureProductImageColumn();
  const [stats, orders, notifications, marketplace] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS total_orders,
      COUNT(*) FILTER (WHERE order_status IN ('pending','awaiting_payment','payment_review','confirmed','processing','shipped','delivered'))::int AS active_orders,
      COUNT(*) FILTER (WHERE order_status='completed')::int AS completed_orders,
      COALESCE(SUM(total_amount) FILTER (WHERE order_status IN ('completed','delivered')),0)::numeric(14,2) AS completed_spend
      FROM orders WHERE buyer_id=$1`, [userId]),
    pool.query(`SELECT o.id,o.order_code,o.total_amount,o.order_status,o.created_at,
      u.full_name AS seller_name,
      (SELECT string_agg(oi.product_name || ' × ' || oi.quantity, ', ') FROM order_items oi WHERE oi.order_id=o.id) AS items,
      (SELECT t.payment_status FROM transactions t WHERE t.order_id=o.id ORDER BY t.created_at DESC LIMIT 1) AS payment_status,
      (SELECT s.shipment_status FROM shipments s WHERE s.order_id=o.id LIMIT 1) AS shipment_status
      FROM orders o JOIN users u ON u.id=o.seller_id WHERE o.buyer_id=$1
      ORDER BY o.created_at DESC LIMIT 12`, [userId]),
    pool.query(`SELECT id,title,message,notification_type,is_read,created_at FROM notifications
      WHERE user_id=$1 ORDER BY created_at DESC LIMIT 6`, [userId]),
    pool.query(`SELECT p.id,p.name,p.description,p.price,p.stock_quantity,p.seller_id,p.image_url,
      COALESCE(sp.shop_name, u.full_name) AS seller_name
      FROM products p
      JOIN users u ON u.id=p.seller_id
      LEFT JOIN seller_profiles sp ON sp.user_id=p.seller_id
      WHERE p.status='active' AND p.stock_quantity > 0
      ORDER BY p.created_at DESC LIMIT 24`)
  ]);
  const productsWithImages = marketplace.rows.map((p) => ({
    ...p,
    image_url: resolveProductImage(p.name, p.image_url)
  }));
  return { stats: stats.rows[0], orders: orders.rows, notifications: notifications.rows, marketplace: productsWithImages };
}

async function sellerOverview(userId) {
  await ensureProductImageColumn();
  const [stats, orders, products, notifications] = await Promise.all([
    pool.query(`SELECT
      (SELECT COUNT(*)::int FROM products WHERE seller_id=$1) AS total_products,
      (SELECT COUNT(*)::int FROM products WHERE seller_id=$1 AND status='active') AS active_products,
      (SELECT COUNT(*)::int FROM orders WHERE seller_id=$1) AS total_orders,
      (SELECT COUNT(*)::int FROM orders WHERE seller_id=$1 AND order_status IN ('pending','payment_review','confirmed','processing','shipped')) AS open_orders,
      (SELECT COALESCE(SUM(t.amount),0)::numeric(14,2) FROM transactions t JOIN orders o ON o.id=t.order_id WHERE o.seller_id=$1 AND t.payment_status='verified') AS verified_revenue`, [userId]),
    pool.query(`SELECT o.id,o.order_code,o.total_amount,o.order_status,o.created_at,
      u.full_name AS buyer_name,
      (SELECT t.payment_status FROM transactions t WHERE t.order_id=o.id ORDER BY t.created_at DESC LIMIT 1) AS payment_status,
      (SELECT string_agg(oi.product_name || ' × ' || oi.quantity, ', ') FROM order_items oi WHERE oi.order_id=o.id) AS items
      FROM orders o JOIN users u ON u.id=o.buyer_id WHERE o.seller_id=$1
      ORDER BY o.created_at DESC LIMIT 12`, [userId]),
    pool.query(`SELECT id,name,price,stock_quantity,status,image_url,created_at FROM products WHERE seller_id=$1 ORDER BY created_at DESC LIMIT 12`, [userId]),
    pool.query(`SELECT id,title,message,notification_type,is_read,created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 6`, [userId])
  ]);
  const productsWithImages = products.rows.map((p) => ({
    ...p,
    image_url: resolveProductImage(p.name, p.image_url)
  }));
  return { stats: stats.rows[0], orders: orders.rows, products: productsWithImages, notifications: notifications.rows };
}

async function adminOverview() {
  const [stats, queue, disputes, users, recentOrders] = await Promise.all([
    pool.query(`SELECT
      (SELECT COUNT(*)::int FROM users) AS total_users,
      (SELECT COUNT(*)::int FROM orders) AS total_orders,
      (SELECT COUNT(*)::int FROM transactions WHERE payment_status IN ('submitted','under_review')) AS pending_verifications,
      (SELECT COUNT(*)::int FROM disputes WHERE dispute_status IN ('open','under_review')) AS open_disputes,
      (SELECT COALESCE(SUM(amount),0)::numeric(14,2) FROM transactions WHERE payment_status='verified') AS verified_volume`),
    pool.query(`SELECT t.id AS transaction_id,t.transaction_reference,t.amount,t.payment_method,t.payment_status,
      o.order_code,o.order_status,b.full_name AS buyer_name,s.full_name AS seller_name,
      (SELECT v.verification_status FROM verifications v WHERE v.transaction_id=t.id ORDER BY v.created_at DESC LIMIT 1) AS latest_check,
      t.created_at FROM transactions t JOIN orders o ON o.id=t.order_id
      JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id
      WHERE t.payment_status IN ('submitted','under_review')
      ORDER BY t.created_at ASC LIMIT 12`),
    pool.query(`SELECT d.id,d.reason,d.description,d.dispute_status,d.created_at,o.order_code,
      u.full_name AS opened_by FROM disputes d JOIN orders o ON o.id=d.order_id
      JOIN users u ON u.id=d.created_by WHERE d.dispute_status IN ('open','under_review')
      ORDER BY d.created_at ASC LIMIT 8`),
    pool.query(`SELECT id,full_name,email,role,is_active,created_at FROM users ORDER BY created_at DESC LIMIT 8`),
    pool.query(`SELECT o.order_code,o.total_amount,o.order_status,o.created_at,b.full_name AS buyer_name,s.full_name AS seller_name
      FROM orders o JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id
      ORDER BY o.created_at DESC LIMIT 10`)
  ]);
  return { stats: stats.rows[0], verificationQueue: queue.rows, disputes: disputes.rows, users: users.rows, recentOrders: recentOrders.rows };
}

async function getOverview(req, res, next) {
  try {
    let data;
    if (req.user.role === 'buyer') data = await buyerOverview(req.user.id);
    else if (req.user.role === 'seller') data = await sellerOverview(req.user.id);
    else data = await adminOverview();
    res.json({ success: true, role: req.user.role, user: req.user, data });
  } catch (error) { next(error); }
}

async function createBuyerOrder(req, res, next) {
  const { productId, quantity = 1, recipientName, phone, addressLine, city, note = '' } = req.body || {};
  const qty = Number(quantity);
  if (!productId || !Number.isInteger(qty) || qty < 1 || qty > 100) {
    return res.status(400).json({ success: false, message: 'Please enter a valid quantity (1 - 100).' });
  }
  if (typeof recipientName !== 'string' || recipientName.trim().length < 2 ||
      typeof phone !== 'string' || phone.trim().length < 6 ||
      typeof addressLine !== 'string' || addressLine.trim().length < 4 ||
      typeof city !== 'string' || city.trim().length < 2) {
    return res.status(400).json({ success: false, message: 'Please fill in recipient name, phone, address and city.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const prodResult = await client.query(
      'SELECT id, seller_id, name, price, stock_quantity, status FROM products WHERE id=$1 FOR UPDATE',
      [productId]
    );
    const product = prodResult.rows[0];
    if (!product || product.status !== 'active') {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Product is not available.' });
    }
    if (product.seller_id === req.user.id) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'You cannot purchase your own product.' });
    }
    if (product.stock_quantity < qty) {
      await client.query('ROLLBACK');
      return res.status(409).json({ success: false, message: `Only ${product.stock_quantity} left in stock.` });
    }

    const nextStock = product.stock_quantity - qty;
    const nextStatus = nextStock <= 0 ? 'out_of_stock' : 'active';
    await client.query(
      'UPDATE products SET stock_quantity=$1, status=$2, updated_at=NOW() WHERE id=$3',
      [nextStock, nextStatus, product.id]
    );

    const addrResult = await client.query(
      `INSERT INTO addresses(user_id, recipient_name, phone, address_line, ward, district, city, country_code, is_default)
       VALUES($1, $2, $3, $4, '', '', $5, 'VN', FALSE) RETURNING id`,
      [req.user.id, recipientName.trim().slice(0, 120), phone.trim().slice(0, 30), addressLine.trim().slice(0, 255), city.trim().slice(0, 100)]
    );
    const addressId = addrResult.rows[0].id;

    const subtotal = Number(product.price) * qty;
    const shippingFee = 30000;
    const totalAmount = subtotal + shippingFee;
    const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
    const orderCode = `TL-${stamp}`;
    const txRef = `TL-TXN-${stamp}`;

    const orderResult = await client.query(
      `INSERT INTO orders(order_code, buyer_id, seller_id, shipping_address_id, subtotal, shipping_fee, total_amount, order_status)
       VALUES($1, $2, $3, $4, $5, $6, $7, 'payment_review')
       RETURNING id, order_code, total_amount, order_status, created_at`,
      [orderCode, req.user.id, product.seller_id, addressId, subtotal, shippingFee, totalAmount]
    );
    const order = orderResult.rows[0];

    await client.query(
      `INSERT INTO order_address_snapshots(order_id, recipient_name, phone, address_line, ward, district, city, country_code)
       VALUES($1, $2, $3, $4, '', '', $5, 'VN')`,
      [order.id, recipientName.trim().slice(0, 120), phone.trim().slice(0, 30), addressLine.trim().slice(0, 255), city.trim().slice(0, 100)]
    );

    await client.query(
      `INSERT INTO order_items(order_id, product_id, product_name, unit_price, quantity, line_total)
       VALUES($1, $2, $3, $4, $5, $6)`,
      [order.id, product.id, product.name, product.price, qty, subtotal]
    );

    const txResult = await client.query(
      `INSERT INTO transactions(order_id, transaction_reference, amount, payment_method, payment_status)
       VALUES($1, $2, $3, 'bank_transfer', 'under_review') RETURNING id`,
      [order.id, txRef, totalAmount]
    );
    const txId = txResult.rows[0].id;

    await client.query(
      `INSERT INTO payment_evidence(transaction_id, submitted_by, file_url, evidence_type)
       VALUES($1, $2, 'https://example.invalid/buyer-transfer-proof.png', 'image')`,
      [txId, req.user.id]
    );

    const reasonText = note && String(note).trim()
      ? `Buyer note: ${String(note).trim().slice(0, 300)}`
      : 'Payment submitted by buyer; awaiting administrator review.';
    await client.query(
      `INSERT INTO verifications(transaction_id, reviewer_id, verification_method, verification_status, reason)
       VALUES($1, NULL, 'automated', 'needs_manual_review', $2)`,
      [txId, reasonText]
    );

    await client.query(
      `INSERT INTO notifications(user_id, title, message, notification_type, reference_type, reference_id)
       VALUES($1, $2, $3, 'transaction', 'transaction', $4)`,
      [req.user.id, `Order ${orderCode} placed`, `Your order for ${product.name} (×${qty}) has been submitted and is awaiting payment review.`, txId]
    );
    await client.query(
      `INSERT INTO notifications(user_id, title, message, notification_type, reference_type, reference_id)
       VALUES($1, $2, $3, 'order', 'order', $4)`,
      [product.seller_id, `New order ${orderCode}`, `${req.user.fullName} ordered ${product.name} (×${qty}).`, order.id]
    );
    await client.query(
      `INSERT INTO audit_logs(actor_id, action, entity_type, entity_id, new_values)
       VALUES($1, 'order.create', 'order', $2, $3::jsonb)`,
      [req.user.id, order.id, JSON.stringify({ orderCode, productId: product.id, quantity: qty, totalAmount })]
    );

    await client.query('COMMIT');
    res.status(201).json({ success: true, message: `Order ${orderCode} placed!`, order });
  } catch (error) {
    await client.query('ROLLBACK');
    next(error);
  } finally {
    client.release();
  }
}

async function createProduct(req, res, next) {
  try {
    await ensureProductImageColumn();
    const { name, description = '', price, stockQuantity = 0, imageUrl = '' } = req.body || {};
    const numericPrice = Number(price);
    const stock = Number(stockQuantity);
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 255 || !Number.isFinite(numericPrice) || numericPrice < 0 || !Number.isInteger(stock) || stock < 0) {
      return res.status(400).json({ success: false, message: 'Enter a valid product name, price and stock quantity.' });
    }
    const finalImageUrl = sanitizeImageUrl(imageUrl) || null;
    const result = await pool.query(`INSERT INTO products(seller_id,name,description,price,stock_quantity,status,image_url)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,name,description,price,stock_quantity,status,image_url,created_at`,
      [req.user.id, name.trim(), String(description).slice(0,4000), numericPrice, stock, stock > 0 ? 'active' : 'out_of_stock', finalImageUrl]);
    await pool.query(`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,new_values) VALUES($1,'product.create','product',$2,$3::jsonb)`,
      [req.user.id, result.rows[0].id, JSON.stringify({ name: result.rows[0].name })]);
    const product = { ...result.rows[0], image_url: resolveProductImage(result.rows[0].name, result.rows[0].image_url) };
    res.status(201).json({ success: true, product });
  } catch (error) { next(error); }
}

async function updateProduct(req, res, next) {
  try {
    await ensureProductImageColumn();
    const { name, price, stockQuantity, status, imageUrl } = req.body || {};
    if (price !== undefined && (!Number.isFinite(Number(price)) || Number(price) < 0)) {
      return res.status(400).json({ success: false, message: 'Price must be a non-negative number.' });
    }
    if (stockQuantity !== undefined && (!Number.isInteger(Number(stockQuantity)) || Number(stockQuantity) < 0)) {
      return res.status(400).json({ success: false, message: 'Stock quantity must be a non-negative integer.' });
    }
    if (status !== undefined && !['draft','active','inactive','out_of_stock'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid product status.' });
    }
    const result = await pool.query(`UPDATE products SET
      name=COALESCE($3,name), price=COALESCE($4,price), stock_quantity=COALESCE($5,stock_quantity),
      status=COALESCE($6,status), image_url=COALESCE($7,image_url), updated_at=NOW()
      WHERE id=$1 AND seller_id=$2
      RETURNING id,name,price,stock_quantity,status,image_url`,
      [req.params.id, req.user.id, typeof name === 'string' && name.trim() ? name.trim() : null,
       price === undefined ? null : Number(price), stockQuantity === undefined ? null : Number(stockQuantity),
       status || null, imageUrl !== undefined ? (sanitizeImageUrl(imageUrl) || null) : null]);
    if (!result.rowCount) return res.status(404).json({ success: false, message: 'Product not found.' });
    res.json({ success: true, product: { ...result.rows[0], image_url: resolveProductImage(result.rows[0].name, result.rows[0].image_url) } });
  } catch (error) { next(error); }
}

async function updateSellerOrder(req, res, next) {
  const { status } = req.body || {};
  if (!['processing','shipped','delivered'].includes(status)) return res.status(400).json({ success: false, message: 'Unsupported order status.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT id,buyer_id,order_code,order_status FROM orders WHERE id=$1 AND seller_id=$2 FOR UPDATE', [req.params.id, req.user.id]);
    const order = found.rows[0];
    if (!order) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Order not found.' }); }
    const allowed = (order.order_status === 'confirmed' && status === 'processing')
      || (order.order_status === 'processing' && status === 'shipped')
      || (order.order_status === 'shipped' && status === 'delivered');
    if (!allowed) { await client.query('ROLLBACK'); return res.status(409).json({ success: false, message: `Cannot move order from ${order.order_status} to ${status}.` }); }
    await client.query('UPDATE orders SET order_status=$1,updated_at=NOW() WHERE id=$2', [status, order.id]);
    if (status === 'shipped') {
      const trackCode = `TL-TRK-${Math.floor(100000 + Math.random() * 900000)}`;
      await client.query(`INSERT INTO shipments(order_id,carrier_name,tracking_code,shipment_status,shipped_at) VALUES($1,'Express Carrier',$2,'shipped',NOW())
        ON CONFLICT(order_id) DO UPDATE SET shipment_status='shipped',shipped_at=COALESCE(shipments.shipped_at,NOW())`, [order.id, trackCode]);
    }
    if (status === 'delivered') {
      const trackCode = `TL-TRK-${Math.floor(100000 + Math.random() * 900000)}`;
      await client.query(`INSERT INTO shipments(order_id,carrier_name,tracking_code,shipment_status,shipped_at,delivered_at) VALUES($1,'Express Carrier',$2,'delivered',NOW(),NOW())
        ON CONFLICT(order_id) DO UPDATE SET shipment_status='delivered',delivered_at=NOW()`, [order.id, trackCode]);
    }
    const notifMsg = status === 'processing'
      ? `Your order ${order.order_code} is being prepared by the seller.`
      : status === 'shipped'
      ? `Your order ${order.order_code} has been shipped.`
      : `Your order ${order.order_code} has arrived! Please confirm receipt.`;
    await client.query(
      `INSERT INTO notifications(user_id,title,message,notification_type,reference_type,reference_id) VALUES($1,$2,$3,'order','order',$4)`,
      [order.buyer_id, `Order ${order.order_code}: ${status}`, notifMsg, order.id]
    );
    await client.query(`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,new_values) VALUES($1,'order.status_update','order',$2,$3::jsonb)`, [req.user.id, order.id, JSON.stringify({ from: order.order_status, to: status })]);
    await client.query('COMMIT');
    res.json({ success: true, message: 'Order updated.', orderId: order.id, status });
  } catch (error) { await client.query('ROLLBACK'); next(error); }
  finally { client.release(); }
}

async function reviewTransaction(req, res, next) {
  const { decision, reason = '' } = req.body || {};
  if (!['verified','rejected'].includes(decision)) return res.status(400).json({ success: false, message: 'Decision must be verified or rejected.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(`SELECT t.id,t.order_id,t.payment_status,o.order_status FROM transactions t
      JOIN orders o ON o.id=t.order_id WHERE t.id=$1 FOR UPDATE OF t,o`, [req.params.id]);
    const tx = found.rows[0];
    if (!tx) { await client.query('ROLLBACK'); return res.status(404).json({ success: false, message: 'Transaction not found.' }); }
    if (!['submitted','under_review'].includes(tx.payment_status)) { await client.query('ROLLBACK'); return res.status(409).json({ success: false, message: 'This transaction is not awaiting review.' }); }
    await client.query(`INSERT INTO verifications(transaction_id,reviewer_id,verification_method,verification_status,reason)
      VALUES($1,$2,'manual',$3,$4)`, [tx.id, req.user.id, decision === 'verified' ? 'passed' : 'failed', String(reason).slice(0,2000)]);
    if (decision === 'verified') {
      await client.query('UPDATE transactions SET payment_status=$1,paid_at=COALESCE(paid_at,NOW()) WHERE id=$2', [decision, tx.id]);
    } else {
      await client.query('UPDATE transactions SET payment_status=$1 WHERE id=$2', [decision, tx.id]);
    }
    if (decision === 'verified' && ['payment_review','awaiting_payment','pending'].includes(tx.order_status)) {
      await client.query("UPDATE orders SET order_status='confirmed',updated_at=NOW() WHERE id=$1", [tx.order_id]);
    }
    if (decision === 'rejected') {
      await client.query("UPDATE orders SET order_status='awaiting_payment',updated_at=NOW() WHERE id=$1 AND order_status='payment_review'", [tx.order_id]);
    }
    await client.query(`INSERT INTO notifications(user_id,title,message,notification_type,reference_type,reference_id)
      SELECT buyer_id,$2,$3,'transaction','transaction',$1 FROM orders WHERE id=$4`,
      [tx.id, decision === 'verified' ? 'Payment verified' : 'Payment needs attention', decision === 'verified' ? 'Your payment has been verified. The seller can now process your order.' : 'Your payment evidence was not approved. Please review the order and submit updated information.', tx.order_id]);
    await client.query(`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,new_values) VALUES($1,'transaction.manual_review','transaction',$2,$3::jsonb)`,
      [req.user.id, tx.id, JSON.stringify({ decision, reason })]);
    await client.query('COMMIT');
    res.json({ success: true, message: `Transaction ${decision}.`, transactionId: tx.id, status: decision });
  } catch (error) { await client.query('ROLLBACK'); next(error); }
  finally { client.release(); }
}

async function confirmDelivery(req, res, next) {
  try {
    const result = await pool.query(`UPDATE orders SET order_status='completed',updated_at=NOW()
      WHERE id=$1 AND buyer_id=$2 AND order_status='delivered' RETURNING id,order_code,order_status`, [req.params.id, req.user.id]);
    if (!result.rowCount) return res.status(409).json({ success: false, message: 'Only your delivered orders can be completed.' });
    res.json({ success: true, order: result.rows[0] });
  } catch (error) { next(error); }
}

module.exports = { getOverview, createBuyerOrder, createProduct, updateProduct, updateSellerOrder, reviewTransaction, confirmDelivery };