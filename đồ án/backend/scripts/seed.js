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
    await client.query("ALTER TABLE orders ADD COLUMN IF NOT EXISTS source_platform TEXT NOT NULL DEFAULT 'direct'");
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_order_id TEXT');
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_url TEXT');

    const passwordHash = await bcrypt.hash('ChangeMe123!', 12);

    const accounts = [
      ['minhanh', 'Nguyen Minh Anh', 'buyer.demo@trustledger.local', 'buyer'],
      ['kiet', 'Hoang Tuan Kiet', 'kiet.buyer@trustledger.local', 'buyer'],
      ['han', 'Dang Ngoc Han', 'han.buyer@trustledger.local', 'buyer'],
      ['bao', 'Tran Quoc Bao', 'seller.demo@trustledger.local', 'seller'],
      ['vy', 'Le Thao Vy', 'vy.beauty@trustledger.local', 'seller'],
      ['huy', 'Pham Gia Huy', 'huy.fashion@trustledger.local', 'seller'],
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

    for (const buyerKey of ['minhanh', 'kiet', 'han']) {
      await client.query(
        `INSERT INTO buyer_profiles(user_id, preferences) VALUES($1, $2::jsonb)
         ON CONFLICT(user_id) DO NOTHING`,
        [ids[buyerKey], JSON.stringify({ preferred_currency: 'VND' })]
      );
    }

    const sellerShops = [
      ['bao', 'Bao Tech Store', 'Tech accessories and electronics store on TrustLedger'],
      ['vy', 'Vy Beauty Boutique', 'Authentic skincare and cosmetics curated across social channels'],
      ['huy', 'Huy Studio Wear', 'Minimalist everyday clothing and fashion accessories']
    ];
    for (const [key, shopName, shopDesc] of sellerShops) {
      await client.query(
        `INSERT INTO seller_profiles(user_id,shop_name,shop_description,verification_status)
         VALUES($1,$2,$3,'passed')
         ON CONFLICT(user_id) DO UPDATE SET shop_name=EXCLUDED.shop_name, shop_description=EXCLUDED.shop_description`,
        [ids[key], shopName, shopDesc]
      );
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

    const buyerAddresses = {
      minhanh: { name: 'Nguyen Minh Anh', phone: '0900000001', line: '12 Tran Duy Hung', ward: 'Trung Hoa', district: 'Cau Giay', city: 'Ha Noi' },
      kiet: { name: 'Hoang Tuan Kiet', phone: '0900000002', line: '88 Nguyen Hue', ward: 'Ben Nghe', district: 'District 1', city: 'Ho Chi Minh' },
      han: { name: 'Dang Ngoc Han', phone: '0900000003', line: '45 Bach Dang', ward: 'Hai Chau 1', district: 'Hai Chau', city: 'Da Nang' }
    };
    const addressIds = {};
    for (const [key, addr] of Object.entries(buyerAddresses)) {
      const existingAddr = await client.query(
        'SELECT id FROM addresses WHERE user_id=$1 AND address_line=$2 LIMIT 1',
        [ids[key], addr.line]
      );
      if (existingAddr.rows[0]?.id) {
        addressIds[key] = existingAddr.rows[0].id;
      } else {
        const resAddr = await client.query(
          `INSERT INTO addresses(user_id,recipient_name,phone,address_line,ward,district,city,country_code,is_default)
           VALUES($1,$2,$3,$4,$5,$6,$7,'VN',TRUE) RETURNING id`,
          [ids[key], addr.name, addr.phone, addr.line, addr.ward, addr.district, addr.city]
        );
        addressIds[key] = resAddr.rows[0].id;
      }
    }

    const catalogue = [
      // Bao Tech Store (tech)
      { key: 'headphones', seller: 'bao', name: 'Sample Bluetooth Headphones', desc: 'Wireless over-ear headphones with active noise cancellation', price: 590000, stock: 20, platform: 'facebook', url: 'https://www.facebook.com/marketplace', img: 'https://images.unsplash.com/photo-1628116709703-c1c9ad550d36?auto=format&fit=crop&w=800&q=80' },
      { key: 'keyboard', seller: 'bao', name: 'Mechanical Keyboard', desc: 'Compact wireless mechanical keyboard with tactile switches', price: 1250000, stock: 12, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1796599294983-c24da05c193a?auto=format&fit=crop&w=800&q=80' },
      { key: 'mouse', seller: 'bao', name: 'Wireless Mouse', desc: 'Ergonomic silent wireless mouse for laptop and desktop', price: 420000, stock: 15, platform: 'threads', url: 'https://www.threads.net/', img: 'https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?auto=format&fit=crop&w=800&q=80' },
      { key: 'hub', seller: 'bao', name: 'USB-C Hub', desc: '7-in-1 aluminum USB-C hub with HDMI and fast PD charging', price: 780000, stock: 14, platform: 'facebook', url: 'https://www.facebook.com/marketplace', img: 'https://images.unsplash.com/photo-1576012516247-a561f5ae0221?auto=format&fit=crop&w=800&q=80' },
      { key: 'stand', seller: 'bao', name: 'Laptop Stand', desc: 'Foldable aluminum cooling stand for laptops up to 16 inches', price: 510000, stock: 18, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1623177578400-52c7f7113539?auto=format&fit=crop&w=800&q=80' },
      { key: 'lamp', seller: 'bao', name: 'Desk Lamp', desc: 'Minimalist LED desk lamp with warm and cool brightness modes', price: 650000, stock: 10, platform: 'threads', url: 'https://www.threads.net/', img: 'https://images.unsplash.com/photo-1517991104123-1d56a6e81ed9?auto=format&fit=crop&w=800&q=80' },
      // Vy Beauty Boutique (cosmetics)
      { key: 'serum', seller: 'vy', name: 'Niacinamide Glow Serum', desc: 'Lightweight 10% niacinamide facial serum for daily skin barrier care', price: 380000, stock: 25, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1767256046031-743d33937c4e?auto=format&fit=crop&w=800&q=80' },
      { key: 'lipstick', seller: 'vy', name: 'Velvet Matte Lipstick Set', desc: 'Long-wear matte lipstick trio with moisturizing shea butter', price: 490000, stock: 18, platform: 'threads', url: 'https://www.threads.net/', img: 'https://images.unsplash.com/photo-1512496015851-a90fb38ba796?auto=format&fit=crop&w=800&q=80' },
      { key: 'skincare', seller: 'vy', name: 'Botanical Skincare Kit', desc: 'Gentle cleanser, hydrating toner and compact beauty set', price: 720000, stock: 14, platform: 'facebook', url: 'https://www.facebook.com/marketplace', img: 'https://images.unsplash.com/photo-1780838039651-5fb6341c5b65?auto=format&fit=crop&w=800&q=80' },
      // Huy Studio Wear (clothing & accessories)
      { key: 'tshirt', seller: 'huy', name: 'Oversized Cotton T-Shirt', desc: 'Heavyweight 100% combed cotton boxy fit t-shirt', price: 320000, stock: 30, platform: 'threads', url: 'https://www.threads.net/', img: 'https://images.unsplash.com/photo-1620799139834-6b8f844fbe61?auto=format&fit=crop&w=800&q=80' },
      { key: 'sweatshirt', seller: 'huy', name: 'Minimalist Fleece Sweatshirt', desc: 'Soft brushed fleece crewneck sweater for everyday layering', price: 640000, stock: 16, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1620799140408-edc6dcb6d633?auto=format&fit=crop&w=800&q=80' },
      { key: 'polo', seller: 'huy', name: 'Classic Pique Polo Shirt', desc: 'Breathable tailored cotton polo shirt in charcoal black', price: 450000, stock: 22, platform: 'facebook', url: 'https://www.facebook.com/marketplace', img: 'https://images.unsplash.com/photo-1625910513413-c23b8bb81cba?auto=format&fit=crop&w=800&q=80' },
      { key: 'handbag', seller: 'huy', name: 'Minimalist Leather Handbag', desc: 'Structured everyday shoulder handbag with metal clasp', price: 1150000, stock: 9, platform: 'instagram', url: 'https://www.instagram.com/', img: 'https://images.unsplash.com/photo-1795296080526-0bcf68d38f7e?auto=format&fit=crop&w=800&q=80' }
    ];

    const productRecords = {};
    for (const item of catalogue) {
      const existingProd = await client.query(
        'SELECT id FROM products WHERE seller_id=$1 AND name=$2 LIMIT 1',
        [ids[item.seller], item.name]
      );
      if (existingProd.rows[0]?.id) {
        await client.query(
          'UPDATE products SET image_url=COALESCE(image_url,$2), source_platform=$3, external_url=COALESCE(external_url,$4) WHERE id=$1',
          [existingProd.rows[0].id, item.img, item.platform, item.url]
        );
        productRecords[item.key] = { ...item, id: existingProd.rows[0].id };
      } else {
        const resProd = await client.query(
          `INSERT INTO products(seller_id,name,description,price,stock_quantity,status,image_url,source_platform,external_url)
           VALUES($1,$2,$3,$4,$5,'active',$6,$7,$8) RETURNING id`,
          [ids[item.seller], item.name, item.desc, item.price, item.stock, item.img, item.platform, item.url]
        );
        productRecords[item.key] = { ...item, id: resProd.rows[0].id };
      }
    }

    const demoOrders = [
      // Minh Anh buying tech from Tran Quoc Bao
      { code: 'TL-DEMO-0001', buyer: 'minhanh', prod: 'headphones', qty: 1, fee: 30000, status: 'payment_review', payment: 'under_review', ref: 'TL-TXN-DEMO-0001', extId: 'FB-DEMO-1001' },
      { code: 'TL-DEMO-0002', buyer: 'minhanh', prod: 'keyboard', qty: 1, fee: 35000, status: 'confirmed', payment: 'verified', ref: 'TL-TXN-DEMO-0002', extId: 'IG-DEMO-1002' },
      { code: 'TL-DEMO-0003', buyer: 'minhanh', prod: 'mouse', qty: 1, fee: 25000, status: 'processing', payment: 'verified', ref: 'TL-TXN-DEMO-0003', extId: 'TH-DEMO-1003' },
      { code: 'TL-DEMO-0004', buyer: 'minhanh', prod: 'hub', qty: 1, fee: 30000, status: 'shipped', payment: 'verified', ref: 'TL-TXN-DEMO-0004', extId: 'FB-DEMO-1004' },
      { code: 'TL-DEMO-0005', buyer: 'minhanh', prod: 'stand', qty: 1, fee: 30000, status: 'delivered', payment: 'verified', ref: 'TL-TXN-DEMO-0005', extId: 'IG-DEMO-1005' },
      { code: 'TL-DEMO-0006', buyer: 'minhanh', prod: 'lamp', qty: 1, fee: 30000, status: 'completed', payment: 'verified', ref: 'TL-TXN-DEMO-0006', extId: 'TH-DEMO-1006' },

      // Minh Anh buying cosmetics & clothing from Vy Beauty Boutique & Huy Studio Wear
      { code: 'TL-DEMO-0007', buyer: 'minhanh', prod: 'serum', qty: 2, fee: 25000, status: 'delivered', payment: 'verified', ref: 'TL-TXN-DEMO-0007', extId: 'IG-DEMO-2007' },
      { code: 'TL-DEMO-0008', buyer: 'minhanh', prod: 'lipstick', qty: 1, fee: 25000, status: 'shipped', payment: 'verified', ref: 'TL-TXN-DEMO-0008', extId: 'TH-DEMO-2008' },
      { code: 'TL-DEMO-0009', buyer: 'minhanh', prod: 'tshirt', qty: 2, fee: 30000, status: 'confirmed', payment: 'verified', ref: 'TL-TXN-DEMO-0009', extId: 'TH-DEMO-3009' },
      { code: 'TL-DEMO-0010', buyer: 'minhanh', prod: 'handbag', qty: 1, fee: 35000, status: 'payment_review', payment: 'under_review', ref: 'TL-TXN-DEMO-0010', extId: 'IG-DEMO-3010' },
      { code: 'TL-DEMO-0011', buyer: 'minhanh', prod: 'sweatshirt', qty: 1, fee: 30000, status: 'completed', payment: 'verified', ref: 'TL-TXN-DEMO-0011', extId: 'FB-DEMO-3011' },

      // Other buyers (Tuan Kiet & Ngoc Han) buying tech from Tran Quoc Bao
      { code: 'TL-DEMO-0012', buyer: 'kiet', prod: 'keyboard', qty: 1, fee: 35000, status: 'confirmed', payment: 'verified', ref: 'TL-TXN-DEMO-0012', extId: 'IG-DEMO-4012' },
      { code: 'TL-DEMO-0013', buyer: 'kiet', prod: 'hub', qty: 2, fee: 30000, status: 'processing', payment: 'verified', ref: 'TL-TXN-DEMO-0013', extId: 'FB-DEMO-4013' },
      { code: 'TL-DEMO-0014', buyer: 'kiet', prod: 'lamp', qty: 1, fee: 30000, status: 'payment_review', payment: 'under_review', ref: 'TL-TXN-DEMO-0014', extId: 'TH-DEMO-4014' },
      { code: 'TL-DEMO-0015', buyer: 'han', prod: 'headphones', qty: 1, fee: 30000, status: 'shipped', payment: 'verified', ref: 'TL-TXN-DEMO-0015', extId: 'FB-DEMO-5015' },
      { code: 'TL-DEMO-0016', buyer: 'han', prod: 'mouse', qty: 2, fee: 25000, status: 'completed', payment: 'verified', ref: 'TL-TXN-DEMO-0016', extId: 'TH-DEMO-5016' },

      // Additional cross-seller orders
      { code: 'TL-DEMO-0017', buyer: 'han', prod: 'skincare', qty: 1, fee: 30000, status: 'payment_review', payment: 'under_review', ref: 'TL-TXN-DEMO-0017', extId: 'FB-DEMO-6017' },
      { code: 'TL-DEMO-0018', buyer: 'kiet', prod: 'polo', qty: 1, fee: 25000, status: 'completed', payment: 'verified', ref: 'TL-TXN-DEMO-0018', extId: 'FB-DEMO-6018' }
    ];

    const createdOrderIds = {};
    for (const item of demoOrders) {
      const p = productRecords[item.prod];
      const buyerId = ids[item.buyer];
      const sellerId = ids[p.seller];
      const addrId = addressIds[item.buyer];
      const addr = buyerAddresses[item.buyer];
      const subtotal = p.price * item.qty;
      const total = subtotal + item.fee;

      const orderRes = await client.query(
        `INSERT INTO orders(order_code,buyer_id,seller_id,shipping_address_id,subtotal,shipping_fee,total_amount,order_status,source_platform,external_order_id,external_url)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT(order_code) DO NOTHING RETURNING id`,
        [item.code, buyerId, sellerId, addrId, subtotal, item.fee, total, item.status, p.platform, item.extId, p.url]
      );
      let orderId = orderRes.rows[0]?.id;
      if (!orderId) {
        const existing = await client.query('SELECT id FROM orders WHERE order_code=$1', [item.code]);
        orderId = existing.rows[0].id;
      }
      createdOrderIds[item.code] = orderId;

      await client.query(
        `INSERT INTO order_address_snapshots(order_id,recipient_name,phone,address_line,ward,district,city,country_code)
         VALUES($1,$2,$3,$4,$5,$6,$7,'VN') ON CONFLICT(order_id) DO NOTHING`,
        [orderId, addr.name, addr.phone, addr.line, addr.ward, addr.district, addr.city]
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
          [txId, buyerId]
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
            [shipment.rows[0].id, shipStatus, `${addr.city}, Viet Nam`]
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
    console.log('Seed completed with multi-seller tech, cosmetics, and fashion demo records.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((error) => { console.error(error); process.exit(1); });