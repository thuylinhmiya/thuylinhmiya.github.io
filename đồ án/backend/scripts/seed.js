require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool } = require('../src/config/db');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query('ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT');
    await client.query("ALTER TABLE products ADD COLUMN IF NOT EXISTS source_platform TEXT NOT NULL DEFAULT 'direct'");
    await client.query('ALTER TABLE products ADD COLUMN IF NOT EXISTS external_url TEXT');
    await client.query('ALTER TABLE products ADD COLUMN IF NOT EXISTS display_seller_name TEXT');
    await client.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS source_platform TEXT NOT NULL DEFAULT 'direct'");
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_order_id TEXT');
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_url TEXT');
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_seller_name TEXT');
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_buyer_name TEXT');

    const passwordHash = await bcrypt.hash('ChangeMe123!', 12);

    // Keep only the 3 original demo accounts in users
    const accounts = [
      ['minhanh', 'Nguyen Minh Anh', 'buyer.demo@trustledger.local', 'buyer'],
      ['bao', 'Tran Quoc Bao', 'seller.demo@trustledger.local', 'seller'],
      ['admin', 'TrustLedger Admin', 'admin.demo@trustledger.local', 'admin']
    ];

    const ids = {};
    for (const [key, name, email, role] of accounts) {
      const result = await client.query(
        `INSERT INTO users(full_name,email,password_hash,role,email_verified_at)
         VALUES($1,$2,$3,$4,NOW())
         ON CONFLICT(email) DO UPDATE SET full_name=EXCLUDED.full_name
         RETURNING id`,
        [name, email, passwordHash, role]
      );
      ids[key] = result.rows[0].id;
    }

    await client.query(
      `INSERT INTO buyer_profiles(user_id, preferences) VALUES($1, $2::jsonb)
       ON CONFLICT(user_id) DO NOTHING`,
      [ids.minhanh, JSON.stringify({ preferred_currency: 'VND' })]
    );

    await client.query(
      `INSERT INTO seller_profiles(user_id,shop_name,shop_description,verification_status)
       VALUES($1,'Bao Tech Store','Tech accessories and electronics store on TrustLedger','passed')
       ON CONFLICT(user_id) DO UPDATE SET shop_name=EXCLUDED.shop_name, shop_description=EXCLUDED.shop_description`,
      [ids.bao]
    );

    // Ensure Minh Anh & Admin have default addresses
    const existingMinhAnhAddr = await client.query(
      'SELECT id FROM addresses WHERE user_id=$1 AND address_line=$2 LIMIT 1',
      [ids.minhanh, '12 Tran Duy Hung']
    );
    let minhAnhAddrId = existingMinhAnhAddr.rows[0]?.id;
    if (!minhAnhAddrId) {
      const resAddr = await client.query(
        `INSERT INTO addresses(user_id,recipient_name,phone,address_line,ward,district,city,country_code,is_default)
         VALUES($1,'Nguyen Minh Anh','0900000001','12 Tran Duy Hung','Trung Hoa','Cau Giay','Ha Noi','VN',TRUE) RETURNING id`,
        [ids.minhanh]
      );
      minhAnhAddrId = resAddr.rows[0].id;
    }

    const existingAdminAddr = await client.query(
      'SELECT id FROM addresses WHERE user_id=$1 LIMIT 1',
      [ids.admin]
    );
    let adminAddrId = existingAdminAddr.rows[0]?.id;
    if (!adminAddrId) {
      const resAdminAddr = await client.query(
        `INSERT INTO addresses(user_id,recipient_name,phone,address_line,ward,district,city,country_code,is_default)
         VALUES($1,'External Buyer','0900000000','Partner Fulfillment Address','Ben Nghe','District 1','Ho Chi Minh','VN',FALSE) RETURNING id`,
        [ids.admin]
      );
      adminAddrId = resAdminAddr.rows[0].id;
    }

    // Remove the 4 extra demo user accounts while preserving display names on remaining orders/products
    const extraEmails = [
      'kiet.buyer@trustledger.local',
      'han.buyer@trustledger.local',
      'vy.beauty@trustledger.local',
      'huy.fashion@trustledger.local'
    ];
    const extraUsersRes = await client.query(
      'SELECT id, email FROM users WHERE email = ANY($1::text[])',
      [extraEmails]
    );
    if (extraUsersRes.rowCount > 0) {
      const extraByEmail = Object.fromEntries(extraUsersRes.rows.map((r) => [r.email, r.id]));
      const extraIds = extraUsersRes.rows.map((r) => r.id);

      // Delete orders that only existed between two removed demo accounts to avoid chk_buyer_seller violation
      const bothExtraOrders = await client.query(
        'SELECT id FROM orders WHERE buyer_id = ANY($1) AND seller_id = ANY($2)',
        [extraIds, extraIds]
      );
      if (bothExtraOrders.rowCount > 0) {
        const delOrderIds = bothExtraOrders.rows.map((r) => r.id);
        await client.query('DELETE FROM shipment_events WHERE shipment_id IN (SELECT id FROM shipments WHERE order_id = ANY($1))', [delOrderIds]);
        await client.query('DELETE FROM shipments WHERE order_id = ANY($1)', [delOrderIds]);
        await client.query('DELETE FROM verification_checks WHERE transaction_id IN (SELECT id FROM transactions WHERE order_id = ANY($1))', [delOrderIds]);
        await client.query('DELETE FROM verifications WHERE transaction_id IN (SELECT id FROM transactions WHERE order_id = ANY($1))', [delOrderIds]);
        await client.query('DELETE FROM payment_evidence WHERE transaction_id IN (SELECT id FROM transactions WHERE order_id = ANY($1))', [delOrderIds]);
        await client.query('DELETE FROM transactions WHERE order_id = ANY($1)', [delOrderIds]);
        await client.query('DELETE FROM order_items WHERE order_id = ANY($1)', [delOrderIds]);
        await client.query('DELETE FROM order_address_snapshots WHERE order_id = ANY($1)', [delOrderIds]);
        await client.query('DELETE FROM disputes WHERE order_id = ANY($1)', [delOrderIds]);
        await client.query('DELETE FROM orders WHERE id = ANY($1)', [delOrderIds]);
      }

      if (extraByEmail['vy.beauty@trustledger.local']) {
        const vyId = extraByEmail['vy.beauty@trustledger.local'];
        await client.query(
          "UPDATE products SET seller_id=$1, display_seller_name='Vy Beauty Boutique' WHERE seller_id=$2",
          [ids.admin, vyId]
        );
        await client.query(
          "UPDATE orders SET seller_id=$1, external_seller_name=COALESCE(NULLIF(external_seller_name,''),'Vy Beauty Boutique') WHERE seller_id=$2",
          [ids.admin, vyId]
        );
      }
      if (extraByEmail['huy.fashion@trustledger.local']) {
        const huyId = extraByEmail['huy.fashion@trustledger.local'];
        await client.query(
          "UPDATE products SET seller_id=$1, display_seller_name='Huy Studio Wear' WHERE seller_id=$2",
          [ids.admin, huyId]
        );
        await client.query(
          "UPDATE orders SET seller_id=$1, external_seller_name=COALESCE(NULLIF(external_seller_name,''),'Huy Studio Wear') WHERE seller_id=$2",
          [ids.admin, huyId]
        );
      }
      if (extraByEmail['kiet.buyer@trustledger.local']) {
        const kietId = extraByEmail['kiet.buyer@trustledger.local'];
        await client.query(
          "UPDATE orders SET buyer_id=$1, external_buyer_name=COALESCE(NULLIF(external_buyer_name,''),'Hoang Tuan Kiet') WHERE buyer_id=$2",
          [ids.admin, kietId]
        );
      }
      if (extraByEmail['han.buyer@trustledger.local']) {
        const hanId = extraByEmail['han.buyer@trustledger.local'];
        await client.query(
          "UPDATE orders SET buyer_id=$1, external_buyer_name=COALESCE(NULLIF(external_buyer_name,''),'Dang Ngoc Han') WHERE buyer_id=$2",
          [ids.admin, hanId]
        );
      }

      await client.query(
        'UPDATE orders SET shipping_address_id=$1 WHERE shipping_address_id IN (SELECT id FROM addresses WHERE user_id = ANY($2))',
        [adminAddrId, extraIds]
      );
      await client.query('UPDATE payment_evidence SET submitted_by=$1 WHERE submitted_by = ANY($2)', [ids.admin, extraIds]);
      await client.query('UPDATE disputes SET created_by=$1 WHERE created_by = ANY($2)', [ids.admin, extraIds]);
      await client.query('UPDATE verifications SET reviewer_id=NULL WHERE reviewer_id = ANY($1)', [extraIds]);
      await client.query('UPDATE audit_logs SET actor_id=$1 WHERE actor_id = ANY($2)', [ids.admin, extraIds]);
      await client.query('DELETE FROM notifications WHERE user_id = ANY($1)', [extraIds]);
      await client.query('DELETE FROM user_sessions WHERE user_id = ANY($1)', [extraIds]);
      await client.query('DELETE FROM buyer_profiles WHERE user_id = ANY($1)', [extraIds]);
      await client.query('DELETE FROM seller_profiles WHERE user_id = ANY($1)', [extraIds]);
      await client.query('DELETE FROM addresses WHERE user_id = ANY($1)', [extraIds]);
      await client.query('DELETE FROM users WHERE id = ANY($1)', [extraIds]);
    }

    // Convert legacy Vietnamese demo records if present
    await client.query(
      `UPDATE products SET name='Sample Bluetooth Headphones', description='Demo tech product for order flow testing'
       WHERE name='Tai nghe Bluetooth mẫu'`
    );
    await client.query(
      `UPDATE order_items SET product_name='Sample Bluetooth Headphones'
       WHERE product_name='Tai nghe Bluetooth mẫu'`
    );
    await client.query(
      `UPDATE notifications SET title='Order awaiting verification', message='Payment evidence for order TL-DEMO-0001 is under review.'
       WHERE message LIKE '%TL-DEMO-0001%'`
    );

    const catalogue = [
      // Bao Tech Store (owned by Tran Quoc Bao)
      { key: 'headphones', owner: ids.bao, displaySeller: null, name: 'Sample Bluetooth Headphones', desc: 'Wireless over-ear headphones with active noise cancellation', price: 590000, stock: 20, platform: 'facebook', url: 'https://www.facebook.com/marketplace', img: 'https://images.unsplash.com/photo-1628116709703-c1c9ad550d36?auto=format&fit=crop&w=800&q=80' },
      { key: 'keyboard', owner: ids.bao, displaySeller: null, name: 'Mechanical Keyboard', desc: 'Compact wireless mechanical keyboard with tactile switches', price: 1250000, stock: 12, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1796599294983-c24da05c193a?auto=format&fit=crop&w=800&q=80' },
      { key: 'mouse', owner: ids.bao, displaySeller: null, name: 'Wireless Mouse', desc: 'Ergonomic silent wireless mouse for laptop and desktop', price: 420000, stock: 15, platform: 'threads', url: 'https://www.threads.net/', img: 'https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?auto=format&fit=crop&w=800&q=80' },
      { key: 'hub', owner: ids.bao, displaySeller: null, name: 'USB-C Hub', desc: '7-in-1 aluminum USB-C hub with HDMI and fast PD charging', price: 780000, stock: 14, platform: 'facebook', url: 'https://www.facebook.com/marketplace', img: 'https://images.unsplash.com/photo-1576012516247-a561f5ae0221?auto=format&fit=crop&w=800&q=80' },
      { key: 'stand', owner: ids.bao, displaySeller: null, name: 'Laptop Stand', desc: 'Foldable aluminum cooling stand for laptops up to 16 inches', price: 510000, stock: 18, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1623177578400-52c7f7113539?auto=format&fit=crop&w=800&q=80' },
      { key: 'lamp', owner: ids.bao, displaySeller: null, name: 'Desk Lamp', desc: 'Minimalist LED desk lamp with warm and cool brightness modes', price: 650000, stock: 10, platform: 'threads', url: 'https://www.threads.net/', img: 'https://images.unsplash.com/photo-1517991104123-1d56a6e81ed9?auto=format&fit=crop&w=800&q=80' },
      // Partner Cosmetics Showcase (no separate user login account)
      { key: 'serum', owner: ids.admin, displaySeller: 'Vy Beauty Boutique', name: 'Niacinamide Glow Serum', desc: 'Lightweight 10% niacinamide facial serum for daily skin barrier care', price: 380000, stock: 25, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1767256046031-743d33937c4e?auto=format&fit=crop&w=800&q=80' },
      { key: 'lipstick', owner: ids.admin, displaySeller: 'Vy Beauty Boutique', name: 'Velvet Matte Lipstick Set', desc: 'Long-wear matte lipstick trio with moisturizing shea butter', price: 490000, stock: 18, platform: 'threads', url: 'https://www.threads.net/', img: 'https://images.unsplash.com/photo-1512496015851-a90fb38ba796?auto=format&fit=crop&w=800&q=80' },
      { key: 'skincare', owner: ids.admin, displaySeller: 'Vy Beauty Boutique', name: 'Botanical Skincare Kit', desc: 'Gentle cleanser, hydrating toner and compact beauty set', price: 720000, stock: 14, platform: 'facebook', url: 'https://www.facebook.com/marketplace', img: 'https://images.unsplash.com/photo-1780838039651-5fb6341c5b65?auto=format&fit=crop&w=800&q=80' },
      // Partner Fashion Showcase (no separate user login account)
      { key: 'tshirt', owner: ids.admin, displaySeller: 'Huy Studio Wear', name: 'Oversized Cotton T-Shirt', desc: 'Heavyweight 100% combed cotton boxy fit t-shirt', price: 320000, stock: 30, platform: 'threads', url: 'https://www.threads.net/', img: 'https://images.unsplash.com/photo-1620799139834-6b8f844fbe61?auto=format&fit=crop&w=800&q=80' },
      { key: 'sweatshirt', owner: ids.admin, displaySeller: 'Huy Studio Wear', name: 'Minimalist Fleece Sweatshirt', desc: 'Soft brushed fleece crewneck sweater for everyday layering', price: 640000, stock: 16, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1620799140408-edc6dcb6d633?auto=format&fit=crop&w=800&q=80' },
      { key: 'polo', owner: ids.admin, displaySeller: 'Huy Studio Wear', name: 'Classic Pique Polo Shirt', desc: 'Breathable tailored cotton polo shirt in charcoal black', price: 450000, stock: 22, platform: 'facebook', url: 'https://www.facebook.com/marketplace', img: 'https://images.unsplash.com/photo-1625910513413-c23b8bb81cba?auto=format&fit=crop&w=800&q=80' },
      { key: 'handbag', owner: ids.admin, displaySeller: 'Huy Studio Wear', name: 'Minimalist Leather Handbag', desc: 'Structured everyday shoulder handbag with metal clasp', price: 1150000, stock: 9, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1795296080526-0bcf68d38f7e?auto=format&fit=crop&w=800&q=80' }
    ];

    const productRecords = {};
    for (const item of catalogue) {
      const existingProd = await client.query(
        'SELECT id FROM products WHERE seller_id=$1 AND name=$2 LIMIT 1',
        [item.owner, item.name]
      );
      if (existingProd.rows[0]?.id) {
        await client.query(
          'UPDATE products SET image_url=COALESCE(image_url,$2), source_platform=$3, external_url=COALESCE(external_url,$4), display_seller_name=$5 WHERE id=$1',
          [existingProd.rows[0].id, item.img, item.platform, item.url, item.displaySeller]
        );
        productRecords[item.key] = { ...item, id: existingProd.rows[0].id };
      } else {
        const resProd = await client.query(
          `INSERT INTO products(seller_id,name,description,price,stock_quantity,status,image_url,source_platform,external_url,display_seller_name)
           VALUES($1,$2,$3,$4,$5,'active',$6,$7,$8,$9) RETURNING id`,
          [item.owner, item.name, item.desc, item.price, item.stock, item.img, item.platform, item.url, item.displaySeller]
        );
        productRecords[item.key] = { ...item, id: resProd.rows[0].id };
      }
    }

    const demoOrders = [
      // Minh Anh buying tech from Tran Quoc Bao
      { code: 'TL-DEMO-0001', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'headphones', qty: 1, fee: 30000, status: 'payment_review', payment: 'under_review', ref: 'TL-TXN-DEMO-0001', extId: 'FB-DEMO-1001' },
      { code: 'TL-DEMO-0002', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'keyboard', qty: 1, fee: 35000, status: 'confirmed', payment: 'verified', ref: 'TL-TXN-DEMO-0002', extId: 'IG-DEMO-1002' },
      { code: 'TL-DEMO-0003', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'mouse', qty: 1, fee: 25000, status: 'processing', payment: 'verified', ref: 'TL-TXN-DEMO-0003', extId: 'TH-DEMO-1003' },
      { code: 'TL-DEMO-0004', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'hub', qty: 1, fee: 30000, status: 'shipped', payment: 'verified', ref: 'TL-TXN-DEMO-0004', extId: 'FB-DEMO-1004' },
      { code: 'TL-DEMO-0005', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'stand', qty: 1, fee: 30000, status: 'delivered', payment: 'verified', ref: 'TL-TXN-DEMO-0005', extId: 'IG-DEMO-1005' },
      { code: 'TL-DEMO-0006', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'lamp', qty: 1, fee: 30000, status: 'completed', payment: 'verified', ref: 'TL-TXN-DEMO-0006', extId: 'TH-DEMO-1006' },

      // Minh Anh buying cosmetics & clothing from external/partner sellers (display names preserved)
      { code: 'TL-DEMO-0007', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'serum', qty: 2, fee: 25000, status: 'delivered', payment: 'verified', ref: 'TL-TXN-DEMO-0007', extId: 'IG-DEMO-2007' },
      { code: 'TL-DEMO-0008', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'lipstick', qty: 1, fee: 25000, status: 'shipped', payment: 'verified', ref: 'TL-TXN-DEMO-0008', extId: 'TH-DEMO-2008' },
      { code: 'TL-DEMO-0009', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'tshirt', qty: 2, fee: 30000, status: 'confirmed', payment: 'verified', ref: 'TL-TXN-DEMO-0009', extId: 'TH-DEMO-3009' },
      { code: 'TL-DEMO-0010', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'handbag', qty: 1, fee: 35000, status: 'payment_review', payment: 'under_review', ref: 'TL-TXN-DEMO-0010', extId: 'IG-DEMO-3010' },
      { code: 'TL-DEMO-0011', buyerId: ids.minhanh, displayBuyer: null, addrId: minhAnhAddrId, city: 'Ha Noi', prod: 'sweatshirt', qty: 1, fee: 30000, status: 'completed', payment: 'verified', ref: 'TL-TXN-DEMO-0011', extId: 'FB-DEMO-3011' },

      // Other buyers (display names preserved) buying tech from Tran Quoc Bao
      { code: 'TL-DEMO-0012', buyerId: ids.admin, displayBuyer: 'Hoang Tuan Kiet', addrId: adminAddrId, city: 'Ho Chi Minh', prod: 'keyboard', qty: 1, fee: 35000, status: 'confirmed', payment: 'verified', ref: 'TL-TXN-DEMO-0012', extId: 'IG-DEMO-4012' },
      { code: 'TL-DEMO-0013', buyerId: ids.admin, displayBuyer: 'Hoang Tuan Kiet', addrId: adminAddrId, city: 'Ho Chi Minh', prod: 'hub', qty: 2, fee: 30000, status: 'processing', payment: 'verified', ref: 'TL-TXN-DEMO-0013', extId: 'FB-DEMO-4013' },
      { code: 'TL-DEMO-0014', buyerId: ids.admin, displayBuyer: 'Hoang Tuan Kiet', addrId: adminAddrId, city: 'Ho Chi Minh', prod: 'lamp', qty: 1, fee: 30000, status: 'payment_review', payment: 'under_review', ref: 'TL-TXN-DEMO-0014', extId: 'TH-DEMO-4014' },
      { code: 'TL-DEMO-0015', buyerId: ids.admin, displayBuyer: 'Dang Ngoc Han', addrId: adminAddrId, city: 'Da Nang', prod: 'headphones', qty: 1, fee: 30000, status: 'shipped', payment: 'verified', ref: 'TL-TXN-DEMO-0015', extId: 'FB-DEMO-5015' },
      { code: 'TL-DEMO-0016', buyerId: ids.admin, displayBuyer: 'Dang Ngoc Han', addrId: adminAddrId, city: 'Da Nang', prod: 'mouse', qty: 2, fee: 25000, status: 'completed', payment: 'verified', ref: 'TL-TXN-DEMO-0016', extId: 'TH-DEMO-5016' }
    ];

    const createdOrderIds = {};
    for (const item of demoOrders) {
      const p = productRecords[item.prod];
      const subtotal = p.price * item.qty;
      const total = subtotal + item.fee;

      const orderRes = await client.query(
        `INSERT INTO orders(order_code,buyer_id,seller_id,shipping_address_id,subtotal,shipping_fee,total_amount,order_status,source_platform,external_order_id,external_url,external_seller_name,external_buyer_name)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT(order_code) DO NOTHING RETURNING id`,
        [item.code, item.buyerId, p.owner, item.addrId, subtotal, item.fee, total, item.status, p.platform, item.extId, p.url, p.displaySeller, item.displayBuyer]
      );
      let orderId = orderRes.rows[0]?.id;
      if (!orderId) {
        const existing = await client.query('SELECT id FROM orders WHERE order_code=$1', [item.code]);
        orderId = existing.rows[0].id;
        await client.query(
          'UPDATE orders SET external_seller_name=COALESCE($2,external_seller_name), external_buyer_name=COALESCE($3,external_buyer_name) WHERE id=$1',
          [orderId, p.displaySeller, item.displayBuyer]
        );
      }
      createdOrderIds[item.code] = orderId;

      await client.query(
        `INSERT INTO order_address_snapshots(order_id,recipient_name,phone,address_line,ward,district,city,country_code)
         VALUES($1,$2,'0900000001','12 Tran Duy Hung','Trung Hoa','Cau Giay',$3,'VN') ON CONFLICT(order_id) DO NOTHING`,
        [orderId, item.displayBuyer || 'Nguyen Minh Anh', item.city]
      );

      const hasOrderItem = await client.query('SELECT 1 FROM order_items WHERE order_id=$1 LIMIT 1', [orderId]);
      if (!hasOrderItem.rowCount) {
        await client.query(
          `INSERT INTO order_items(order_id,product_id,product_name,unit_price,quantity,line_total)
           VALUES($1,$2,$3,$4,$5,$6)`,
          [orderId, p.id, p.name, p.price, item.qty, subtotal]
        );
      }

      const paidAt = item.payment === 'verified' ? new Date() : null;
      const txRes = await client.query(
        `INSERT INTO transactions(order_id,transaction_reference,amount,payment_method,payment_status,paid_at)
         VALUES($1,$2,$3,'bank_transfer',$4,$5)
         ON CONFLICT(transaction_reference) DO NOTHING RETURNING id`,
        [orderId, item.ref, total, item.payment, paidAt]
      );
      let txId = txRes.rows[0]?.id;
      if (!txId) {
        txId = (await client.query('SELECT id FROM transactions WHERE transaction_reference=$1', [item.ref])).rows[0].id;
      }

      const hasEvidence = await client.query('SELECT 1 FROM payment_evidence WHERE transaction_id=$1 LIMIT 1', [txId]);
      if (!hasEvidence.rowCount) {
        await client.query(
          `INSERT INTO payment_evidence(transaction_id,submitted_by,file_url,evidence_type)
           VALUES($1,$2,'https://example.invalid/demo-payment-proof.png','image')`,
          [txId, item.buyerId]
        );
      }

      const hasVerif = await client.query('SELECT 1 FROM verifications WHERE transaction_id=$1 LIMIT 1', [txId]);
      if (!hasVerif.rowCount) {
        await client.query(
          `INSERT INTO verifications(transaction_id,reviewer_id,verification_method,verification_status,reason)
           VALUES($1,NULL,'automated',$2,$3)`,
          [
            txId,
            item.payment === 'verified' ? 'passed' : 'needs_manual_review',
            item.payment === 'verified'
              ? 'Demo seed: sample transaction marked verified for dashboard testing'
              : 'Demo record: requires manual review'
          ]
        );
      }

      if (item.status === 'shipped' || item.status === 'delivered') {
        const shipStatus = item.status === 'delivered' ? 'delivered' : 'shipped';
        const deliveredAt = shipStatus === 'delivered' ? new Date(Date.now() - 86400000) : null;
        const shipment = await client.query(
          `INSERT INTO shipments(order_id,carrier_name,tracking_code,shipment_status,shipped_at,delivered_at)
           VALUES($1,'Demo Carrier',$2,$3,NOW()-INTERVAL '2 days',$4)
           ON CONFLICT(order_id) DO UPDATE SET shipment_status=EXCLUDED.shipment_status
           RETURNING id`,
          [orderId, `TL-TRACK-${item.code.slice(-4)}`, shipStatus, deliveredAt]
        );
        const hasEvent = await client.query('SELECT 1 FROM shipment_events WHERE shipment_id=$1 LIMIT 1', [shipment.rows[0].id]);
        if (!hasEvent.rowCount) {
          await client.query(
            `INSERT INTO shipment_events(shipment_id,event_status,location,description)
             VALUES($1,$2,$3,'Demo shipment event for dashboard preview')`,
            [shipment.rows[0].id, shipStatus, `${item.city}, Viet Nam`]
          );
        }
      }
    }

    const demoNotifs = [
      ['minhanh', 'Order awaiting verification', 'Payment evidence for order TL-DEMO-0001 is under review.', 'TL-DEMO-0001'],
      ['minhanh', 'Cosmetics order delivered', 'Niacinamide Glow Serum (TL-DEMO-0007) from Vy Beauty Boutique has arrived. Confirm receipt when ready!', 'TL-DEMO-0007'],
      ['minhanh', 'Fashion order shipped', 'Velvet Matte Lipstick Set (TL-DEMO-0008) is on the way.', 'TL-DEMO-0008'],
      ['bao', 'New order from Hoang Tuan Kiet', 'Hoang Tuan Kiet ordered Mechanical Keyboard (TL-DEMO-0012) via Instagram.', 'TL-DEMO-0012'],
      ['bao', 'New order from Dang Ngoc Han', 'Dang Ngoc Han ordered Sample Bluetooth Headphones (TL-DEMO-0015) via Facebook.', 'TL-DEMO-0015']
    ];
    for (const [userKey, title, msg, orderCode] of demoNotifs) {
      const existingNotif = await client.query(
        'SELECT 1 FROM notifications WHERE user_id=$1 AND title=$2 LIMIT 1',
        [ids[userKey], title]
      );
      if (!existingNotif.rowCount) {
        await client.query(
          `INSERT INTO notifications(user_id,title,message,notification_type,reference_type,reference_id)
           VALUES($1,$2,$3,'order','order',$4)`,
          [ids[userKey], title, msg, createdOrderIds[orderCode]]
        );
      }
    }

    await client.query('COMMIT');
    console.log('Seed completed with 3 demo accounts and multi-seller / multi-buyer display records.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((error) => { console.error(error); process.exit(1); });