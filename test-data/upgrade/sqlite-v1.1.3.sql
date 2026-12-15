-- Aimbroidery SQLite upgrade fixture: SYNTHETIC DATA ONLY (no real shop data).
-- Built by tools/upgrade-fixtures/generate.fixture.ts from the app code at tag v1.1.3.
-- Regenerate: pnpm fixtures:upgrade | Verify: pnpm fixtures:upgrade:check
-- tag v1.1.3 commit e73b7bdf422853670940706b8b3ff14428bb6a27
-- blob a403ed386c04e2addd339242518e5b8facc4ba46 src/lib/database.ts
-- blob 0356de360be36f87ef1451ed013184eca09bd8ee src/lib/localEncryption.ts
-- blob b50448066e9f4f8c8566b30b010f6bdf8a1822ee src/lib/credentialVault.ts
-- blob 5e7d7d7d094ecfe0d9ad919fb3bf0a337644d969 src/lib/repositories/settingsRepository.ts
-- blob 5b80e20c3ef91e2fc7ecd4f02eb3c59689d3f248 src/lib/integrations/registry.ts
-- enc:v1 values are AES-256-GCM under SYNTHETIC_VAULT_KEY (tools/upgrade-fixtures/syntheticShop.ts).
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      company TEXT,
      email TEXT,
      phone TEXT,
      address TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , deleted_at TEXT);
INSERT INTO "customers" VALUES(1,'Riverside Little League (synthetic)','Riverside LL','coach@example.invalid','555-0111','1 Field Rd, Nowhere','Prefers navy thread','2026-11-03 09:00:00','2026-11-03 09:00:00',NULL);
INSERT INTO "customers" VALUES(2,'O''Malley''s Café — "Est. 1999"',NULL,'owner@example.invalid',NULL,NULL,'Unicode ✓ and quotes '' " survive','2026-11-04 10:00:00','2026-11-05 11:00:00',NULL);
INSERT INTO "customers" VALUES(3,'Trashed Customer (synthetic)',NULL,NULL,NULL,NULL,NULL,'2026-11-05 10:00:00','2026-11-06 10:00:00','2026-11-06 10:00:00');
CREATE TABLE designs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      customer_id INTEGER REFERENCES customers(id),
      description TEXT,
      placement TEXT,
      width_inches REAL,
      height_inches REAL,
      stitch_count INTEGER,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','in_revision','approved','production_ready')),
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , decoration_type TEXT NOT NULL DEFAULT 'embroidery', applique_type TEXT, applique_material TEXT, applique_colors TEXT, created_by INTEGER REFERENCES users(id), deleted_at TEXT);
INSERT INTO "designs" VALUES(1,'Riverside Eagle Logo',1,'Left chest logo','left_chest',3.5,3.25,8450,'approved',NULL,'2026-11-03 09:30:00','2026-11-03 09:30:00','embroidery',NULL,NULL,NULL,1,NULL);
INSERT INTO "designs" VALUES(2,'Café Applique Cup',2,'Tackle twill cup','full_back',10.0,12.0,15200,'in_revision','Second proof pending','2026-11-04 10:30:00','2026-11-04 10:30:00','applique','tackle_twill','twill','["#8B4513","#FFFFFF"]',1,NULL);
CREATE TABLE design_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_id INTEGER NOT NULL REFERENCES designs(id),
      version_number INTEGER NOT NULL,
      label TEXT,
      is_production_ready INTEGER NOT NULL DEFAULT 0,
      change_notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "design_versions" VALUES(1,1,1,'v1',1,'Initial digitize','2026-11-03 09:35:00');
INSERT INTO "design_versions" VALUES(2,2,1,'proof-1',0,NULL,'2026-11-04 10:35:00');
CREATE TABLE design_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_format TEXT NOT NULL,
      file_hash TEXT,
      variant_label TEXT,
      notes TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "design_files" VALUES(1,1,'eagle.dst','designs/1/eagle.dst','dst','0000synthetichash0001',NULL,NULL,1,'2026-11-03 09:40:00');
INSERT INTO "design_files" VALUES(2,2,'cup.pes','designs/2/cup.pes','pes',NULL,'dark garment','use 75/11 needle',1,'2026-11-04 10:40:00');
CREATE TABLE thread_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      variant_label TEXT,
      name TEXT NOT NULL
    );
INSERT INTO "thread_profiles" VALUES(1,1,NULL,'Navy/Gold');
CREATE TABLE thread_colors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_profile_id INTEGER NOT NULL REFERENCES thread_profiles(id),
      needle_position INTEGER NOT NULL,
      color_name TEXT NOT NULL,
      color_code TEXT,
      thread_brand TEXT,
      hex_color TEXT,
      notes TEXT
    , pantone_code TEXT);
INSERT INTO "thread_colors" VALUES(1,1,1,'Navy','1966','Madeira','#1F2A44',NULL,'19-4024 TCX');
INSERT INTO "thread_colors" VALUES(2,1,2,'Gold','1924','Madeira','#C9A227','metallic',NULL);
CREATE TABLE design_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','revision_requested','approved','rejected')),
      sent_date TEXT,
      response_date TEXT,
      customer_feedback TEXT,
      proof_file_path TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    , portal_token TEXT);
INSERT INTO "design_approvals" VALUES(1,1,1,'approved','2026-11-03','2026-11-04','Looks great','proofs/eagle.pdf','2026-11-03 09:45:00',NULL);
CREATE TABLE sew_outs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      design_version_id INTEGER NOT NULL REFERENCES design_versions(id),
      order_id INTEGER REFERENCES orders(id),
      thread_profile_id INTEGER REFERENCES thread_profiles(id),
      design_file_id INTEGER REFERENCES design_files(id),
      garment_description TEXT,
      result TEXT NOT NULL DEFAULT 'pass' CHECK(result IN ('pass','fail','needs_adjustment')),
      notes TEXT,
      photo_path TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "sew_outs" VALUES(1,1,2,1,1,'navy polo test','pass',NULL,'sewouts/1.jpg','2026-11-06 12:00:00');
CREATE TABLE thread_spools (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_brand TEXT NOT NULL,
      color_code TEXT NOT NULL,
      color_name TEXT NOT NULL,
      hex_color TEXT,
      quantity_on_hand INTEGER NOT NULL DEFAULT 0,
      minimum_stock INTEGER NOT NULL DEFAULT 1,
      spool_size TEXT,
      cost_per_spool REAL,
      supplier TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , pantone_code TEXT, deleted_at TEXT);
INSERT INTO "thread_spools" VALUES(1,'Madeira','1966','Navy','#1F2A44',6,2,'5500yd',8.95,'Synthetic Thread Supply',NULL,'2026-11-01 09:00:00','2026-11-20 09:00:00','19-4024 TCX',NULL);
INSERT INTO "thread_spools" VALUES(2,'Madeira','1924','Gold','#C9A227',0,1,'1100yd',4.5,NULL,'reorder','2026-11-01 09:05:00','2026-11-01 09:05:00',NULL,NULL);
CREATE TABLE orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'quote' CHECK(status IN ('quote','approved','in_production','completed','delivered','cancelled')),
      order_date TEXT NOT NULL DEFAULT (date('now')),
      due_date TEXT,
      garment_type TEXT,
      garment_color TEXT,
      garment_brand_style TEXT,
      garment_source TEXT CHECK(garment_source IN ('customer_supplied','ordered')),
      garment_supplier TEXT,
      garment_cost REAL,
      quantity INTEGER NOT NULL DEFAULT 1,
      price_per_unit REAL,
      total_price REAL,
      rush INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , machine_assignment TEXT, created_by INTEGER REFERENCES users(id), deleted_at TEXT, portal_token TEXT);
INSERT INTO "orders" VALUES(1,'Q-2026-0001',2,'quote','2026-11-04','2026-12-10','apron','black','Synthetic AP100','ordered','Synthetic Apparel',9.5,12,18.75,225.0,0,'Quote only','2026-11-04 11:00:00','2026-11-04 11:00:00',NULL,1,NULL,NULL);
INSERT INTO "orders" VALUES(2,'ORD-2026-0002',1,'in_production','2026-11-05','2026-11-25','polo','navy','Synthetic PL','customer_supplied',NULL,NULL,24,12.5,300.0,1,NULL,'2026-11-05 09:00:00','2026-11-20 09:00:00','Machine A',2,NULL,'synthetic-portal-token-order-2');
INSERT INTO "orders" VALUES(3,'ORD-2026-0003',1,'delivered','2026-11-06','2026-11-15','cap','white',NULL,NULL,NULL,NULL,6,15.0,90.0,0,NULL,'2026-11-06 09:00:00','2026-11-16 09:00:00',NULL,1,NULL,NULL);
CREATE TABLE order_line_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      design_id INTEGER REFERENCES designs(id),
      design_version_id INTEGER REFERENCES design_versions(id),
      design_file_id INTEGER REFERENCES design_files(id),
      thread_profile_id INTEGER REFERENCES thread_profiles(id),
      placement TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL,
      notes TEXT
    , decoration_type TEXT DEFAULT 'embroidery', applique_type TEXT, applique_material TEXT, description TEXT);
INSERT INTO "order_line_items" VALUES(1,1,2,2,2,NULL,'full_back',12,18.75,NULL,'applique','tackle_twill','twill','Applique cup');
INSERT INTO "order_line_items" VALUES(2,2,1,1,1,1,'left_chest',24,12.5,'rush','embroidery',NULL,NULL,'Eagle left chest');
CREATE TABLE invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      order_id INTEGER REFERENCES orders(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','sent','paid','overdue','cancelled')),
      subtotal REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0.06,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      issue_date TEXT,
      due_date TEXT,
      paid_date TEXT,
      payment_method TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , card_fee_rate REAL NOT NULL DEFAULT 0, card_fee_amount REAL NOT NULL DEFAULT 0, created_by INTEGER REFERENCES users(id), deleted_at TEXT, portal_token TEXT);
INSERT INTO "invoices" VALUES(1,'INV-2026-0001',3,1,'paid',90.0,0.0725,6.53,0.0,99.23,'2026-11-16','2026-12-16','2026-11-18','card',NULL,'2026-11-16 10:00:00','2026-11-18 10:00:00',0.03,2.7,1,NULL,NULL);
INSERT INTO "invoices" VALUES(2,'INV-2026-0002',2,1,'sent',300.0,0.0725,21.75,10.0,311.75,'2026-11-21','2026-12-21',NULL,NULL,'Net 30','2026-11-21 10:00:00','2026-11-21 10:00:00',0.0,0.0,2,NULL,NULL);
CREATE TABLE invoice_line_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      description TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0
    );
INSERT INTO "invoice_line_items" VALUES(1,1,'Caps, front logo',6,15.0,90.0);
INSERT INTO "invoice_line_items" VALUES(2,2,'Polos, left chest',24,12.5,300.0);
CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
INSERT INTO "settings" VALUES('business_name','Bluebird Stitch Co. (synthetic)');
INSERT INTO "settings" VALUES('business_address','');
INSERT INTO "settings" VALUES('business_phone','555-0100');
INSERT INTO "settings" VALUES('business_email','shop@example.invalid');
INSERT INTO "settings" VALUES('default_tax_rate','0.0725');
INSERT INTO "settings" VALUES('invoice_number_prefix','INV-');
INSERT INTO "settings" VALUES('order_number_prefix','');
INSERT INTO "settings" VALUES('machine_names','Machine 1,Machine 2');
INSERT INTO "settings" VALUES('theme','dark');
INSERT INTO "settings" VALUES('card_processing_fee_rate','0');
INSERT INTO "settings" VALUES('payment_window_days','15');
INSERT INTO "settings" VALUES('late_fee_amount','15');
INSERT INTO "settings" VALUES('ai_provider','');
INSERT INTO "settings" VALUES('ai_ollama_endpoint','http://localhost:11434');
INSERT INTO "settings" VALUES('ai_ollama_model','');
INSERT INTO "settings" VALUES('ai_ollama_api_key','');
INSERT INTO "settings" VALUES('ai_anthropic_key','enc:v1:OTyshq5MtFzz6rMrKlk3NFeCaS9Qd5LIMXWULsBUeGOUhl6it5/8T9MtnwqeXlc3SPCkhVI=');
INSERT INTO "settings" VALUES('ai_anthropic_model','claude-sonnet-4-6');
INSERT INTO "settings" VALUES('ai_openai_key','enc:v1:6yMsBRBDsZ0XeEnbKMuIGNHyLfexFtyNYNf8PBjkYgtTQTqY9e1jiMIGvY7SCkW8Fkq1/RI8sXE=');
INSERT INTO "settings" VALUES('ai_openai_model','gpt-4o');
INSERT INTO "settings" VALUES('db_backend','sqlite');
INSERT INTO "settings" VALUES('db_pg_host','pg.example.invalid');
INSERT INTO "settings" VALUES('db_pg_port','5432');
INSERT INTO "settings" VALUES('db_pg_database','aimbroidery');
INSERT INTO "settings" VALUES('db_pg_user','aimbroidery');
INSERT INTO "settings" VALUES('db_pg_password','synthetic-postgres-password');
INSERT INTO "settings" VALUES('trash_auto_purge_days','30');
INSERT INTO "settings" VALUES('thread_consumption_rate_per_1k','5.0');
INSERT INTO "settings" VALUES('bobbin_consumption_rate_per_1k','2.3');
INSERT INTO "settings" VALUES('thread_waste_factor','0.12');
INSERT INTO "settings" VALUES('auto_deduct_on_complete','true');
INSERT INTO "settings" VALUES('default_spool_size_meters','1000');
INSERT INTO "settings" VALUES('smtp_host','smtp.example.invalid');
INSERT INTO "settings" VALUES('smtp_port','587');
INSERT INTO "settings" VALUES('smtp_username','shop@example.invalid');
INSERT INTO "settings" VALUES('smtp_password','enc:v1:pBXE0rShKL5gF7lVo0XAw0Y7aYpsZwU59Df1gRfM+mGwu9PfnDqLKIebzFrYFbIgIhgt');
INSERT INTO "settings" VALUES('smtp_tls','starttls');
INSERT INTO "settings" VALUES('smtp_from_name','');
INSERT INTO "settings" VALUES('smtp_from_email','');
INSERT INTO "settings" VALUES('cloud_backup_endpoint','');
INSERT INTO "settings" VALUES('cloud_backup_region','us-east-1');
INSERT INTO "settings" VALUES('cloud_backup_bucket','');
INSERT INTO "settings" VALUES('cloud_backup_access_key','enc:v1:EOAUSGTBedjb+yiHUjovzZ0wIE1bJMDmPRKQZF1UvFRDl92Lw0U7LkrKHJXMlxrg');
INSERT INTO "settings" VALUES('cloud_backup_secret_key','enc:v1:wKvT+8oIRa0fovYJt+69V7GFjrX3TpWHvbxhbo/b9kL+uSVhcIPHw2EWAMGDQZKIUGvCsZZP');
INSERT INTO "settings" VALUES('cloud_backup_passphrase','enc:v1:G21PDlYt2t1q8nKUNspXDqyIpTm7uSfuFr6BeM0uhnJ1v1cpNMEZXIXXDIZnwOs5396t5f8y5g==');
INSERT INTO "settings" VALUES('cloud_backup_schedule','manual');
INSERT INTO "settings" VALUES('cloud_backup_last_time','');
INSERT INTO "settings" VALUES('imap_host','');
INSERT INTO "settings" VALUES('imap_port','993');
INSERT INTO "settings" VALUES('imap_username','');
INSERT INTO "settings" VALUES('imap_password','enc:v1:hgr+FwdjKc159SY+C98LYIJ+GTy3j/Ejw2DyrY8Fy4M4b1GX0Z+j6I1Ns9bcgRmLp/cR');
INSERT INTO "settings" VALUES('imap_tls','true');
INSERT INTO "settings" VALUES('web_search_provider','serper');
INSERT INTO "settings" VALUES('web_search_api_key','enc:v1:IIVt9UBHyVcnoR9+UA7HFT4V3R99O0lJNUmq0LMvW0/D/VJapB5GHFbqIKQvIhuP');
INSERT INTO "settings" VALUES('web_search_engine_id','');
INSERT INTO "settings" VALUES('portal_enabled','false');
INSERT INTO "settings" VALUES('portal_port','3847');
INSERT INTO "settings" VALUES('portal_shop_name','');
INSERT INTO "settings" VALUES('portal_owner_token','');
INSERT INTO "settings" VALUES('portal_owner_token_hash','');
INSERT INTO "settings" VALUES('task_ai_runner_enabled','true');
INSERT INTO "settings" VALUES('task_ai_runner_interval','5');
INSERT INTO "settings" VALUES('ai_use_session_manager','true');
INSERT INTO "settings" VALUES('ai_compaction_enabled','true');
INSERT INTO "settings" VALUES('ai_compaction_reserve_tokens','16384');
INSERT INTO "settings" VALUES('ai_compaction_keep_recent','20000');
INSERT INTO "settings" VALUES('onboarding_completed','true');
INSERT INTO "settings" VALUES('crawl4ai_endpoint','');
CREATE TABLE images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('design', 'sew_out')),
      entity_id INTEGER NOT NULL,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_hash TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "images" VALUES(1,'design',1,'eagle.png','images/designs/1/eagle.png',NULL,1,0,'2026-11-03 09:50:00');
INSERT INTO "images" VALUES(2,'sew_out',1,'photo','sewouts/1.jpg',NULL,1,0,'2026-11-06 12:00:00');
CREATE TABLE pricing_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      base_price REAL NOT NULL DEFAULT 0,
      price_per_1k_stitches REAL NOT NULL DEFAULT 0,
      color_change_fee REAL NOT NULL DEFAULT 0,
      min_price REAL NOT NULL DEFAULT 0,
      quantity_breaks TEXT NOT NULL DEFAULT '[]',
      placement_fees TEXT NOT NULL DEFAULT '{}',
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , applique_pricing TEXT NOT NULL DEFAULT '{}', stitch_threshold REAL NOT NULL DEFAULT 7000, overage_rate_per_1k REAL NOT NULL DEFAULT 0.45, hat_base_price REAL NOT NULL DEFAULT 5.50, puff_surcharge REAL NOT NULL DEFAULT 2.00, specialty_garment_surcharge REAL NOT NULL DEFAULT 0.50, tag_line_fee REAL NOT NULL DEFAULT 2.75, individual_name_fee REAL NOT NULL DEFAULT 10.00, rebagging_fee REAL NOT NULL DEFAULT 0.50, special_thread_fee REAL NOT NULL DEFAULT 3.00);
INSERT INTO "pricing_templates" VALUES(1,'Standard (synthetic)',1,6.0,0.9,0.25,8.0,'[{"min":12,"discount":0.1}]','{"full_back":4}',NULL,'2026-11-01 08:10:00','2026-11-01 08:10:00','{}',7000.0,0.45,5.5,2.0,0.5,2.75,10.0,0.5,3.0);
CREATE TABLE status_changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('order','invoice','design','design_approval')),
      entity_id INTEGER NOT NULL,
      old_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      changed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "status_changes" VALUES(1,'order',2,'approved','in_production',2,'2026-11-20 09:00:00');
INSERT INTO "status_changes" VALUES(2,'invoice',1,'sent','paid',1,'2026-11-18 10:00:00');
CREATE TABLE email_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      template_type TEXT NOT NULL UNIQUE,
      subject_template TEXT NOT NULL DEFAULT '',
      body_template TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "email_templates" VALUES(1,'Proof Request','proof_request','Design Proof: {{design_name}} ({{version}})','Hi {{customer_name}},

Please find attached the design proof for "{{design_name}}" ({{version}}).

Please review and let us know if you''d like to:
- Approve the design as-is
- Request revisions (please describe what changes you''d like)

We look forward to hearing from you!

{{business_signature}}',1,'2026-11-30 12:00:00','2026-11-30 12:00:00');
INSERT INTO "email_templates" VALUES(2,'Approval Confirmed','approval_confirmed','Design Approved: {{design_name}}','Hi {{customer_name}},

Thank you for approving "{{design_name}}" ({{version}})!

We will proceed with production and will keep you updated on the progress.

{{business_signature}}',1,'2026-11-30 12:00:00','2026-11-30 12:00:00');
INSERT INTO "email_templates" VALUES(3,'Revision Requested','revision_request','Revision Requested: {{design_name}}','Hi {{customer_name}},

Thank you for your feedback on "{{design_name}}" ({{version}}).

We''ve received your revision request and will get to work on the changes. We''ll send you an updated proof when it''s ready.

If you have any questions in the meantime, please don''t hesitate to reach out.

{{business_signature}}',1,'2026-11-30 12:00:00','2026-11-30 12:00:00');
INSERT INTO "email_templates" VALUES(4,'Order Status: Quote Ready','order_status_quote','Order {{order_number}} — Quote Ready','Hi {{customer_name}},

We''ve prepared a quote for your order {{order_number}}. Please review it at your convenience.

If you have any questions, please don''t hesitate to reach out.

{{business_signature}}',1,'2026-11-30 12:00:00','2026-11-30 12:00:00');
INSERT INTO "email_templates" VALUES(5,'Order Status: Approved','order_status_approved','Order {{order_number}} — Order Approved','Hi {{customer_name}},

Great news! Your order {{order_number}} has been approved and will be moving to production soon.

If you have any questions, please don''t hesitate to reach out.

{{business_signature}}',1,'2026-11-30 12:00:00','2026-11-30 12:00:00');
INSERT INTO "email_templates" VALUES(6,'Order Status: In Production','order_status_in_production','Order {{order_number}} — In Production','Hi {{customer_name}},

Your order {{order_number}} is now in production! We''ll let you know when it''s complete.

If you have any questions, please don''t hesitate to reach out.

{{business_signature}}',1,'2026-11-30 12:00:00','2026-11-30 12:00:00');
INSERT INTO "email_templates" VALUES(7,'Order Status: Complete','order_status_completed','Order {{order_number}} — Order Complete','Hi {{customer_name}},

Your order {{order_number}} is complete and ready for pickup/delivery!

If you have any questions, please don''t hesitate to reach out.

{{business_signature}}',1,'2026-11-30 12:00:00','2026-11-30 12:00:00');
INSERT INTO "email_templates" VALUES(8,'Order Status: Delivered','order_status_delivered','Order {{order_number}} — Order Delivered','Hi {{customer_name}},

Your order {{order_number}} has been delivered. Thank you for your business!

If you have any questions, please don''t hesitate to reach out.

{{business_signature}}',1,'2026-11-30 12:00:00','2026-11-30 12:00:00');
CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'operator' CHECK(role IN ('owner','manager','operator')),
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , password_hint TEXT, must_change_password INTEGER NOT NULL DEFAULT 0);
INSERT INTO "users" VALUES(1,'owner','Synthetic Owner','$2b$10$SyntheticFixtureSalt..M7auH8u93F.4EKyiQTQlwWucke25tBy','owner',1,'2026-11-28 08:30:00','2026-11-01 08:00:00','2026-11-01 08:00:00','synthetic hint',0);
INSERT INTO "users" VALUES(2,'operator1','Synthetic Operator','$2b$10$SyntheticFixtureSalt..M7auH8u93F.4EKyiQTQlwWucke25tBy','operator',1,NULL,'2026-11-02 08:00:00','2026-11-02 08:00:00',NULL,1);
CREATE TABLE ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT,
      entity_id INTEGER,
      title TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , migrated_at TEXT);
INSERT INTO "ai_conversations" VALUES(1,'order',2,'Rush order plan',1,'2026-11-20 08:00:00','2026-11-20 08:05:00',NULL);
CREATE TABLE ai_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id),
      role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
      content TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "ai_messages" VALUES(1,1,'user','Can we finish order 2 by Friday?',NULL,'2026-11-20 08:00:00');
INSERT INTO "ai_messages" VALUES(2,1,'assistant','Yes, if Machine A runs it first.','synthetic-model','2026-11-20 08:00:05');
CREATE TABLE workstation_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      workstation_name TEXT NOT NULL,
      session_token TEXT NOT NULL UNIQUE,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_heartbeat TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT
    );
INSERT INTO "workstation_sessions" VALUES(1,1,'FRONT-DESK','synthetic-session-token','2026-11-28 08:30:00','2026-11-28 17:00:00','2026-11-28 17:05:00');
CREATE TABLE inventory_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_spool_id INTEGER REFERENCES thread_spools(id),
      supply_id INTEGER,
      transaction_type TEXT NOT NULL CHECK(transaction_type IN (
        'production_use', 'manual_adjustment', 'received_shipment',
        'waste_breakage', 'initial_stock', 'return', 'correction'
      )),
      quantity_change INTEGER NOT NULL,
      quantity_after INTEGER NOT NULL,
      reference_type TEXT,
      reference_id INTEGER,
      stitch_count_basis INTEGER,
      meters_consumed REAL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "inventory_transactions" VALUES(1,1,NULL,'initial_stock',8,8,NULL,NULL,NULL,NULL,NULL,1,'2026-11-01 09:00:00');
INSERT INTO "inventory_transactions" VALUES(2,1,NULL,'production_use',-2,6,'order',2,202800,1013.4,NULL,2,'2026-11-20 09:30:00');
CREATE TABLE supplies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL CHECK(category IN (
        'stabilizer', 'bobbin', 'needle', 'applique_material', 'blank_garment', 'other'
      )),
      name TEXT NOT NULL,
      brand TEXT,
      sku TEXT,
      variant TEXT,
      quantity_on_hand REAL NOT NULL DEFAULT 0,
      minimum_stock REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'each',
      cost_per_unit REAL,
      supplier TEXT,
      notes TEXT,
      deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "supplies" VALUES(1,'stabilizer','Cutaway 2.5oz','Synthetic Backing','CA-25','12in roll',3.5,1.0,'roll',42.0,'Synthetic Supply',NULL,NULL,'2026-11-01 09:10:00','2026-11-01 09:10:00');
INSERT INTO "supplies" VALUES(2,'blank_garment','Polo shirt','Synthetic Apparel','PL-NVY-L','Navy L',24.0,12.0,'each',11.25,NULL,NULL,NULL,'2026-11-01 09:15:00','2026-11-01 09:15:00');
CREATE TABLE purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_number TEXT NOT NULL,
      supplier TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'ordered', 'partial', 'received', 'cancelled')),
      order_date TEXT,
      expected_date TEXT,
      received_date TEXT,
      notes TEXT,
      total_cost REAL NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "purchase_orders" VALUES(1,'PO-2026-0001','Synthetic Thread Supply','partial','2026-11-10','2026-11-17',NULL,NULL,62.65,1,'2026-11-10 09:00:00','2026-11-17 09:00:00');
CREATE TABLE purchase_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
      thread_spool_id INTEGER REFERENCES thread_spools(id),
      supply_id INTEGER REFERENCES supplies(id),
      quantity_ordered INTEGER NOT NULL,
      quantity_received INTEGER NOT NULL DEFAULT 0,
      unit_cost REAL,
      notes TEXT
    );
INSERT INTO "purchase_order_items" VALUES(1,1,2,NULL,5,2,4.5,NULL);
INSERT INTO "purchase_order_items" VALUES(2,1,NULL,1,1,1,40.15,'backorder rest');
CREATE TABLE job_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other' CHECK(category IN (
        'applique_material', 'blank_garment', 'outsource', 'shipping', 'supplies', 'other'
      )),
      quantity REAL NOT NULL DEFAULT 1,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      supplier TEXT,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "job_expenses" VALUES(1,2,'Rush shipping','shipping',1.0,14.99,14.99,'Synthetic Courier',NULL,1,'2026-11-20 10:00:00');
CREATE VIRTUAL TABLE search_index USING fts5(
      entity_type,
      entity_id,
      title,
      body,
      content='',
      contentless_delete=1
    );
DELETE FROM "search_index_data";
INSERT INTO "search_index_data" VALUES(1,X'0101020303');
INSERT INTO "search_index_data" VALUES(10,X'00000000FF00000101010100010101010101000001');
INSERT INTO "search_index_data" VALUES(137438953473,X'00000078023030650601010301013165060101020111626C75656269726473796E74686574696365060103020108637573746F6D657265020201056561676C65650601030301066C6561677565650601020402056974746C65650601020302036F676F650601030401097269766572736964656506010202040808180D0C0D0C0A');
DELETE FROM "search_index_idx";
INSERT INTO "search_index_idx" VALUES(1,X'',2);
DELETE FROM "search_index_docsize";
INSERT INTO "search_index_docsize" VALUES(101,X'01020303',1);
DELETE FROM "search_index_config";
INSERT INTO "search_index_config" VALUES('version',4);
CREATE TABLE email_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_email TEXT NOT NULL,
      recipient_name TEXT,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      template_type TEXT,
      entity_type TEXT,
      entity_id INTEGER,
      status TEXT NOT NULL DEFAULT 'sent' CHECK(status IN ('sent','failed')),
      error_message TEXT,
      sent_by INTEGER REFERENCES users(id),
      sent_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "email_log" VALUES(1,'coach@example.invalid','Coach','Invoice INV-2026-0001','Synthetic body','invoice_sent','invoice',1,'sent',NULL,1,'2026-11-16 10:05:00');
CREATE TABLE cloud_backup_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      object_key TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success','failed')),
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "cloud_backup_log" VALUES(1,'backups/synthetic-2026-11-20.zip',123456,'success',NULL,'2026-11-20 23:00:00');
CREATE TABLE automation_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL,
      trigger_entity TEXT,
      trigger_filter TEXT NOT NULL DEFAULT '{}',
      action_type TEXT NOT NULL,
      action_payload TEXT NOT NULL DEFAULT '{}',
      cooldown_minutes INTEGER NOT NULL DEFAULT 60,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "automation_rules" VALUES(1,'Notify on delivery',1,'status_change','order','{"new_status":"delivered"}','send_email','{"template":"order_delivered"}',60,'2026-11-01 08:20:00','2026-11-01 08:20:00');
CREATE TABLE automation_executions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_id INTEGER NOT NULL REFERENCES automation_rules(id),
      entity_type TEXT,
      entity_id INTEGER,
      status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success','failed','skipped')),
      result TEXT,
      executed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "automation_executions" VALUES(1,1,'order',3,'success','email queued','2026-11-16 09:01:00');
CREATE TABLE mailbox_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid INTEGER NOT NULL,
      folder TEXT NOT NULL DEFAULT 'INBOX',
      from_address TEXT,
      from_name TEXT,
      to_address TEXT,
      subject TEXT,
      date TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      has_attachments INTEGER NOT NULL DEFAULT 0,
      snippet TEXT,
      cached_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(uid, folder)
    );
INSERT INTO "mailbox_cache" VALUES(1,4201,'INBOX','coach@example.invalid','Coach','shop@example.invalid','Re: proofs','2026-11-04T15:00:00Z',1,0,'Looks great','2026-11-04 15:05:00');
CREATE TABLE email_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      to_address TEXT,
      to_name TEXT,
      subject TEXT,
      body TEXT,
      reply_to_uid INTEGER,
      reply_to_folder TEXT,
      attachments_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "email_drafts" VALUES(1,'owner@example.invalid','Café owner','Quote Q-2026-0001','Draft body',NULL,NULL,'[]','2026-11-04 11:30:00','2026-11-04 11:30:00');
CREATE TABLE prospect_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      search_query TEXT NOT NULL,
      location TEXT,
      radius_miles INTEGER,
      search_provider TEXT,
      result_count INTEGER NOT NULL DEFAULT 0,
      raw_results TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "prospect_searches" VALUES(1,'youth sports leagues','Nowhere',25,'serper',1,'[]',1,'2026-11-12 09:00:00');
CREATE TABLE prospects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'other',
      location TEXT,
      description TEXT,
      event_name TEXT,
      event_date TEXT,
      website TEXT,
      source TEXT,
      search_query TEXT,
      search_id INTEGER REFERENCES prospect_searches(id),
      status TEXT NOT NULL DEFAULT 'new',
      notes TEXT,
      customer_id INTEGER REFERENCES customers(id),
      created_by INTEGER REFERENCES users(id),
      deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , calendar_feed_url TEXT);
INSERT INTO "prospects" VALUES(1,'Synthetic Soccer Club','sports_team','Nowhere',NULL,NULL,NULL,'https://example.invalid','web_search','youth sports leagues',1,'contacted',NULL,NULL,1,NULL,'2026-11-12 09:05:00','2026-11-12 09:05:00',NULL);
CREATE TABLE prospect_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      title TEXT,
      email TEXT,
      phone TEXT,
      source TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "prospect_contacts" VALUES(1,1,'Synthetic Contact','Treasurer','treasurer@example.invalid',NULL,'website',1,NULL,'2026-11-12 09:10:00','2026-11-12 09:10:00');
CREATE TABLE prospect_outreach (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      contact_id INTEGER REFERENCES prospect_contacts(id),
      outreach_type TEXT NOT NULL DEFAULT 'email',
      subject TEXT,
      body TEXT,
      status TEXT NOT NULL DEFAULT 'drafted',
      email_log_id INTEGER REFERENCES email_log(id),
      sent_at TEXT,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "prospect_outreach" VALUES(1,1,1,'email','Team gear','Synthetic pitch','sent',1,'2026-11-12 09:20:00',NULL,1,'2026-11-12 09:15:00');
CREATE TABLE calendar_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      event_date TEXT NOT NULL,
      event_end_date TEXT,
      event_time TEXT,
      event_end_time TEXT,
      all_day INTEGER NOT NULL DEFAULT 1,
      color TEXT NOT NULL DEFAULT 'blue',
      category TEXT NOT NULL DEFAULT 'custom' CHECK(category IN ('custom','reminder','deadline','meeting','other')),
      recurrence TEXT,
      linked_entity_type TEXT,
      linked_entity_id INTEGER,
      created_by INTEGER REFERENCES users(id),
      deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "calendar_events" VALUES(1,'Pick up blanks',NULL,'2026-11-22',NULL,'09:00',NULL,0,'green','reminder',NULL,'order',2,1,NULL,'2026-11-15 09:00:00','2026-11-15 09:00:00');
CREATE TABLE portal_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('order','invoice','proof','dashboard')),
      entity_id INTEGER,
      expires_at TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "portal_tokens" VALUES(1,'synthetic-portal-token-order-2','order',2,'2026-11-30 12:00:00',0,'2026-11-20 09:00:00');
CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending','in_progress','done','cancelled','blocked')),
      priority TEXT NOT NULL DEFAULT 'normal'
        CHECK(priority IN ('low','normal','high','urgent')),
      assigned_to TEXT NOT NULL DEFAULT 'user'
        CHECK(assigned_to IN ('user','ai')),
      assigned_user_id INTEGER REFERENCES users(id),
      due_date TEXT,
      due_time TEXT,
      scheduled_date TEXT,
      recurrence TEXT CHECK(recurrence IN ('daily','weekly','monthly') OR recurrence IS NULL),
      recurrence_end_date TEXT,
      blocked_by TEXT DEFAULT '[]',
      linked_entity_type TEXT,
      linked_entity_id INTEGER,
      ai_skill TEXT,
      ai_params TEXT DEFAULT '{}',
      ai_result TEXT,
      ai_executed_at TEXT,
      category TEXT NOT NULL DEFAULT 'general'
        CHECK(category IN ('general','production','follow_up','restock','billing','prospecting','admin')),
      completed_at TEXT,
      completed_by TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "tasks" VALUES(1,'Reorder gold thread','Spool 1924 is out','pending','high','user',1,'2026-11-24',NULL,NULL,NULL,NULL,'[]','thread_spool',2,NULL,'{}',NULL,NULL,'restock',NULL,NULL,NULL,'2026-11-21 08:00:00','2026-11-21 08:00:00');
CREATE TABLE task_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id),
      action TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      performed_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "task_activity" VALUES(1,1,'created',NULL,'pending','owner','2026-11-21 08:00:00');
CREATE TABLE ai_session_index (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL UNIQUE,
      session_file TEXT NOT NULL,
      entity_type TEXT,
      entity_id INTEGER,
      title TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      message_count INTEGER DEFAULT 0,
      last_model TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
INSERT INTO "ai_session_index" VALUES(1,'synthetic-session-1','sessions/synthetic-session-1.jsonl',NULL,NULL,'Synthetic session',1,4,'synthetic-model','2026-11-21 08:00:00','2026-11-21 08:10:00');
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" VALUES('email_templates',8);
INSERT INTO "sqlite_sequence" VALUES('images',2);
INSERT INTO "sqlite_sequence" VALUES('users',2);
INSERT INTO "sqlite_sequence" VALUES('customers',3);
INSERT INTO "sqlite_sequence" VALUES('designs',2);
INSERT INTO "sqlite_sequence" VALUES('design_versions',2);
INSERT INTO "sqlite_sequence" VALUES('design_files',2);
INSERT INTO "sqlite_sequence" VALUES('thread_profiles',1);
INSERT INTO "sqlite_sequence" VALUES('thread_colors',2);
INSERT INTO "sqlite_sequence" VALUES('design_approvals',1);
INSERT INTO "sqlite_sequence" VALUES('thread_spools',2);
INSERT INTO "sqlite_sequence" VALUES('supplies',2);
INSERT INTO "sqlite_sequence" VALUES('orders',3);
INSERT INTO "sqlite_sequence" VALUES('order_line_items',2);
INSERT INTO "sqlite_sequence" VALUES('sew_outs',1);
INSERT INTO "sqlite_sequence" VALUES('invoices',2);
INSERT INTO "sqlite_sequence" VALUES('invoice_line_items',2);
INSERT INTO "sqlite_sequence" VALUES('pricing_templates',1);
INSERT INTO "sqlite_sequence" VALUES('status_changes',2);
INSERT INTO "sqlite_sequence" VALUES('inventory_transactions',2);
INSERT INTO "sqlite_sequence" VALUES('purchase_orders',1);
INSERT INTO "sqlite_sequence" VALUES('purchase_order_items',2);
INSERT INTO "sqlite_sequence" VALUES('job_expenses',1);
INSERT INTO "sqlite_sequence" VALUES('email_log',1);
INSERT INTO "sqlite_sequence" VALUES('cloud_backup_log',1);
INSERT INTO "sqlite_sequence" VALUES('automation_rules',1);
INSERT INTO "sqlite_sequence" VALUES('automation_executions',1);
INSERT INTO "sqlite_sequence" VALUES('mailbox_cache',1);
INSERT INTO "sqlite_sequence" VALUES('email_drafts',1);
INSERT INTO "sqlite_sequence" VALUES('prospect_searches',1);
INSERT INTO "sqlite_sequence" VALUES('prospects',1);
INSERT INTO "sqlite_sequence" VALUES('prospect_contacts',1);
INSERT INTO "sqlite_sequence" VALUES('prospect_outreach',1);
INSERT INTO "sqlite_sequence" VALUES('calendar_events',1);
INSERT INTO "sqlite_sequence" VALUES('portal_tokens',1);
INSERT INTO "sqlite_sequence" VALUES('tasks',1);
INSERT INTO "sqlite_sequence" VALUES('task_activity',1);
INSERT INTO "sqlite_sequence" VALUES('ai_conversations',1);
INSERT INTO "sqlite_sequence" VALUES('ai_messages',2);
INSERT INTO "sqlite_sequence" VALUES('ai_session_index',1);
INSERT INTO "sqlite_sequence" VALUES('workstation_sessions',1);
COMMIT;
