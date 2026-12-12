const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

const [customer, otherCustomer, vendor, otherVendor, request] = [1, 2, 3, 4, 5]
  .map(value => "00000000-0000-4000-8000-" + String(value).padStart(12, "0"));
const qr = "1/00000000-0000-4000-8000-000000000001.png";
const nextQr = "1/00000000-0000-4000-8000-000000000002.png";
const otherQr = "2/00000000-0000-4000-8000-000000000003.png";
const bucket = "stall-payment-qr";

async function setupPaymentSchema(t) {
  const db = await PGlite.create();
  t.after(() => db.close());
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  const as = async id => {
    await db.exec("SET ROLE authenticated");
    await query("SELECT set_config('request.jwt.claim.sub', $1, false)", [id]);
  };
  const root = join(__dirname, "../supabase");
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE SCHEMA extensions;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated, anon;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects (bucket_id text REFERENCES storage.buckets, name text, owner_id text, created_at timestamptz DEFAULT now() NOT NULL, PRIMARY KEY(bucket_id, name));
    GRANT USAGE ON SCHEMA storage TO authenticated, anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated, anon;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE POLICY broad_fixture_policy ON storage.objects USING (true) WITH CHECK (true);
  `);
  await db.exec(await readFile(join(root, "review/SEC-GrabNGo-staging-schema-review.sql"), "utf8"));
  for (const id of [customer, otherCustomer, vendor, otherVendor]) {
    await query("INSERT INTO auth.users(id) VALUES ($1)", [id]);
  }
  await query("UPDATE profiles SET role='vendor' WHERE id IN ($1,$2)", [vendor, otherVendor]);
  await query("INSERT INTO stalls(name,vendor_id) VALUES ('First',$1),('Second',$2)", [vendor, otherVendor]);
  await db.exec("INSERT INTO menu_items(stall_id,name,price) VALUES (1,'Rice',12.50),(2,'Soup',18.00)");
  await query("INSERT INTO orders(customer_id,stall_id,total_amount,payment_status,order_status) VALUES ($1,1,1,'submitted','confirmed'),($1,1,2,'verified','completed')", [customer]);
  await db.exec(await readFile(join(root, "migrations/20261211000100_manual_qr_payment.sql"), "utf8"));
  const upload = (path, id) => query("INSERT INTO storage.objects (bucket_id,name,owner_id) VALUES ($1,$2,$3)", [bucket, path, id]);
  const save = (path, previous, provider = "GCash", recipient = "Fixture Vendor") =>
    query("SELECT set_stall_payment_qr(1,$1,$2,$3,$4)", [path, previous, provider, recipient]);
  const orderArgs = [1, JSON.stringify([{ menu_item_id: 1, quantity: 2 }]), "Fixture Name", "18:30", request, qr, 25];
  const reserve = async (args = orderArgs) => (await query(
    "SELECT create_customer_order($1,$2::jsonb,$3,$4,$5,$6,$7) AS order_info", args
  ))[0].order_info;
  const review = (id, attempt, decision) => query("SELECT review_qr_payment($1,$2,$3)", [id, attempt, decision]);
  const claim = async id => (await query("SELECT submit_qr_payment($1) AS order_info", [id]))[0].order_info;
  return { as, db, orderArgs, query, review, save, reserve, claim, upload };
}

test("payment migration enforces Storage, authorization, atomic review and idempotent checkout", async t => {
  const { as, db, orderArgs, query, review, save, reserve, claim, upload } = await setupPaymentSchema(t);
  assert.deepEqual(await query("SELECT payment_status,order_status FROM orders ORDER BY id"), [
    { payment_status: "submitted", order_status: "confirmed" },
    { payment_status: "verified", order_status: "completed" }
  ]);
  assert.deepEqual(await query("SELECT public, file_size_limit, allowed_mime_types FROM storage.buckets"), [
    { public: false, file_size_limit: 1048576, allowed_mime_types: ["image/png", "image/jpeg"] }
  ]);
  assert.equal((await query("SELECT has_function_privilege('authenticated','create_customer_order(bigint,jsonb,text,text,uuid)','EXECUTE') AS allowed"))[0].allowed, false);
  assert.equal((await query("SELECT has_function_privilege('anon','review_qr_payment(bigint,integer,text)','EXECUTE') AS allowed"))[0].allowed, false);

  await as(otherVendor);
  await assert.rejects(upload(qr, otherVendor), { code: "42501" });
  await assert.rejects(save(qr, null), { code: "42501" });
  await upload(otherQr, otherVendor);
  await as(customer);
  await assert.rejects(upload(qr, customer), { code: "42501" });
  await assert.rejects(save(qr, null), { code: "42501" });
  await as(vendor);
  await assert.rejects(upload("1/unsafe.svg", vendor), { code: "42501" });
  await assert.rejects(save(qr, null), /Upload a new QR/);
  await upload(qr, vendor);
  await assert.rejects(save(qr, null, "Unknown", "Fixture Vendor"), /Choose a payment provider/);
  await assert.rejects(save(qr, null, "Maya", " "), /Choose a payment provider/);
  await save(qr, null, "GCash", "  Fixture Vendor  ");
  assert.deepEqual(await query("SELECT payment_qr_provider,payment_qr_recipient_name FROM stalls WHERE id=1"),
    [{ payment_qr_provider: "GCash", payment_qr_recipient_name: "Fixture Vendor" }]);
  await assert.rejects(save(otherQr, qr), { code: "42501" });
  assert.deepEqual(await query("UPDATE storage.objects SET owner_id='forged' RETURNING name"), []);

  const recheck = (id, attempt) => query("SELECT request_qr_payment_recheck($1,$2)", [id, attempt]);
  const queue = async () => Number((await query("SELECT queue_count FROM get_stall_queue_counts() WHERE stall_name='First'"))[0].queue_count);

  await as(customer);
  assert.deepEqual(await query("SELECT name FROM storage.objects"), []);
  await assert.rejects(reserve([...orderArgs.slice(0, 5), otherQr, 25]), /QR unavailable/);
  await assert.rejects(reserve([...orderArgs.slice(0, 6), 0.01]), /Order total changed/);
  const saved = await reserve();
  assert.equal(saved.id, 3);
  assert.equal(saved.total_amount, 25);
  assert.equal(saved.order_status, "pending_payment");
  assert.equal(saved.payment_status, "pending");
  assert.equal(saved.payment_qr_path, qr);
  assert.equal(saved.payment_stall_name, "First");
  assert.equal(saved.pickup_time, "18:30");
  assert.deepEqual(await query("SELECT name FROM storage.objects"), [{ name: qr }]);
  assert.equal(await queue(), 1);
  assert.deepEqual(await query("SELECT payment_qr_provider,payment_qr_recipient_name,payment_vendor_id FROM orders WHERE id=$1", [saved.id]),
    [{ payment_qr_provider: "GCash", payment_qr_recipient_name: "Fixture Vendor", payment_vendor_id: vendor }]);
  assert.deepEqual(await reserve(), saved);
  assert.deepEqual(await query("SELECT quantity,unit_price,item_name FROM order_items WHERE order_id=$1", [saved.id]),
    [{ quantity: 2, unit_price: "12.50", item_name: "Rice" }]);
  assert.deepEqual(await query("SELECT message FROM notifications"), []);
  await assert.rejects(review(saved.id, 1, "verified"), { code: "42501" });
  await assert.rejects(query("UPDATE orders SET payment_status='verified' WHERE id=$1", [saved.id]), { code: "42501" });

  await as(otherCustomer);
  assert.deepEqual(await query("SELECT name FROM storage.objects"), []);
  await assert.rejects(claim(saved.id), { code: "42501" });
  await as(vendor);
  assert.deepEqual(await query("SELECT order_id FROM notifications"), []);
  assert.deepEqual(await query("SELECT id FROM orders WHERE id=$1", [saved.id]), []);
  assert.deepEqual(await query("SELECT id FROM order_items WHERE order_id=$1", [saved.id]), []);
  await assert.rejects(review(saved.id, 1, "verified"), { code: "40001" });
  await assert.rejects(claim(saved.id), { code: "42501" });
  await db.exec("RESET ROLE");
  await query("UPDATE menu_items SET name='Changed', price=19 WHERE id=1");
  await query("UPDATE stalls SET is_open=false WHERE id=1");
  await as(customer);
  assert.deepEqual(await reserve(), saved);
  const submitted = await claim(saved.id);
  assert.equal(submitted.payment_status, "submitted");
  assert.equal(submitted.total_amount, 25);
  assert.deepEqual(await claim(saved.id), submitted);
  assert.deepEqual(await query("SELECT name FROM storage.objects"), []);
  assert.equal(await queue(), 1);

  await as(otherVendor);
  assert.deepEqual(await query("SELECT message FROM notifications"), []);
  assert.deepEqual(await query("SELECT id FROM orders WHERE id=$1", [saved.id]), []);
  await assert.rejects(review(saved.id, 1, "verified"), { code: "42501" });
  await as(vendor);
  assert.equal((await query("SELECT message FROM notifications")).length, 1);
  await assert.rejects(query("UPDATE orders SET order_status='confirmed' WHERE id=$1", [saved.id]), { code: "42501" });
  await review(saved.id, 1, "failed");
  await assert.rejects(review(saved.id, 1, "verified"), { code: "40001" });
  await upload(nextQr, vendor);
  await save(nextQr, qr, "Bank: Fixture Bank", "Fixture Vendor");
  await assert.rejects(save(qr, null), /QR changed/);
  await as(customer);
  assert.deepEqual(await query("SELECT name FROM storage.objects"), []);
  assert.deepEqual(await query("SELECT order_status,payment_status FROM orders WHERE id=$1", [saved.id]),
    [{ order_status: "pending_payment", payment_status: "failed" }]);
  assert.match((await query("SELECT message FROM notifications"))[0].message, /could not be verified/);
  assert.equal(await queue(), 1);

  await as(otherCustomer);
  await assert.rejects(recheck(saved.id, 1), { code: "42501" });
  await as(customer);
  await recheck(saved.id, 1);
  await assert.rejects(recheck(saved.id, 1), { code: "40001" });
  await as(vendor);
  assert.equal((await query("SELECT message FROM notifications")).length, 2);
  await assert.rejects(review(saved.id, 1, "verified"), { code: "40001" });
  await review(saved.id, 2, "verified");
  await assert.rejects(review(saved.id, 2, "verified"), { code: "40001" });
  assert.equal(await queue(), 2);
  await query("UPDATE orders SET order_status='preparing' WHERE id=$1", [saved.id]);
  await query("UPDATE orders SET order_status='ready' WHERE id=$1", [saved.id]);
  await query("UPDATE orders SET order_status='completed' WHERE id=$1", [saved.id]);
  await as(customer);
  assert.deepEqual(await reserve(), { ...saved, payment_status: "verified", order_status: "completed" });
  const notices = await query("SELECT message FROM notifications");
  assert.equal(notices.filter(n => n.message.includes("Payment confirmed")).length, 1);
});

test("finished checkout keeps the original payee after reassignment and a new checkout uses the replacement", async t => {
  const { as, db, orderArgs, query, review, save, reserve, claim, upload } = await setupPaymentSchema(t);
  const pointer = () => query("SELECT payment_qr_path,payment_qr_provider,payment_qr_recipient_name FROM stalls WHERE id=1");
  const paths = () => query("SELECT name FROM storage.objects ORDER BY name");
  const reserveWith = (requestId, path) => reserve([...orderArgs.slice(0, 4), requestId, path, 25]);
  const replacementRequest = "00000000-0000-4000-8000-000000000006";

  await as(vendor);
  await upload(qr, vendor);
  await save(qr, null);
  await as(customer);
  const original = await reserve();

  await db.exec("RESET ROLE");
  await query("UPDATE stalls SET vendor_id=vendor_id, description='Updated' WHERE id=1");
  assert.deepEqual(await pointer(), [{ payment_qr_path: qr, payment_qr_provider: "GCash", payment_qr_recipient_name: "Fixture Vendor" }]);
  // Clearing the pointer wins over a write to both columns in the same statement.
  await query("UPDATE stalls SET vendor_id=$1, payment_qr_path=$2 WHERE id=1", [otherVendor, qr]);
  assert.deepEqual(await pointer(), [{ payment_qr_path: null, payment_qr_provider: null, payment_qr_recipient_name: null }]);
  assert.deepEqual(await paths(), [{ name: qr }]);

  await as(customer);
  assert.deepEqual(await paths(), []);
  await assert.rejects(reserveWith(replacementRequest, qr), /Payment QR unavailable/);
  await assert.rejects(reserveWith(replacementRequest, null), /Payment QR unavailable/);
  assert.deepEqual(await reserve(), original);
  const originalClaim = await claim(original.id);
  assert.equal(originalClaim.payment_status, "submitted");
  assert.equal(originalClaim.needs_reconciliation, true);
  assert.deepEqual(await claim(original.id), originalClaim);
  assert.deepEqual(await query("SELECT payment_qr_path FROM orders WHERE id=$1", [original.id]), [{ payment_qr_path: qr }]);

  await as(vendor);
  assert.deepEqual(await paths(), []);
  await assert.rejects(upload(nextQr, vendor), { code: "42501" });
  await assert.rejects(save(qr, null), { code: "42501" });
  await as(otherVendor);
  assert.deepEqual(await paths(), []);
  await assert.rejects(save(qr, null), /Upload a new QR/);
  await upload(nextQr, otherVendor);
  await save(nextQr, null, "Maya", "Replacement Vendor");
  await assert.rejects(review(original.id, 1, "verified"), { code: "42501" });
  await as(customer);
  assert.deepEqual(await paths(), []);
  await assert.rejects(reserveWith(replacementRequest, qr), /Payment QR unavailable/);
  const replacementOrder = await reserveWith(replacementRequest, nextQr);
  assert.deepEqual(await paths(), [{ name: nextQr }]);
  assert.equal((await claim(replacementOrder.id)).needs_reconciliation, false);
  assert.equal(replacementOrder.order_status, "pending_payment");
  assert.deepEqual(await query("SELECT payment_qr_path,payment_qr_provider,payment_qr_recipient_name FROM orders WHERE id=$1", [replacementOrder.id]),
    [{ payment_qr_path: nextQr, payment_qr_provider: "Maya", payment_qr_recipient_name: "Replacement Vendor" }]);

  await as(vendor);
  assert.deepEqual(await query("SELECT order_id FROM notifications"), [{ order_id: original.id }]);
  await assert.rejects(review(replacementOrder.id, 1, "verified"), { code: "42501" });
  await as(otherVendor);
  assert.deepEqual(await query("SELECT order_id FROM notifications"), [{ order_id: replacementOrder.id }]);
  await review(replacementOrder.id, 1, "verified");
  await as(customer);
  assert.match((await query("SELECT message FROM notifications WHERE order_id=$1", [replacementOrder.id]))[0].message,
    /Payment confirmed/);

  await db.exec("RESET ROLE");
  await query("UPDATE stalls SET vendor_id=NULL WHERE id=1");
  assert.deepEqual(await pointer(), [{ payment_qr_path: null, payment_qr_provider: null, payment_qr_recipient_name: null }]);
  await query("UPDATE stalls SET vendor_id=$1 WHERE id=1", [vendor]);
  await as(vendor);
  await assert.rejects(save(qr, null), /Upload a new QR/);
  await db.exec("RESET ROLE");
  assert.deepEqual(await paths(), [{ name: qr }, { name: nextQr }]);
  assert.deepEqual(await query("SELECT payment_qr_path FROM orders WHERE id IN ($1,$2) ORDER BY id",
    [original.id, replacementOrder.id]), [{ payment_qr_path: qr }, { payment_qr_path: nextQr }]);
});
