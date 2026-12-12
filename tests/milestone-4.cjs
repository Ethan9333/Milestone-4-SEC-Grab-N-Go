const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { resolve, sep } = require("node:path");
const { after, before, test } = require("node:test");
const { chromium } = require("playwright");
const QRCode = require("qrcode");
const { PNG } = require("pngjs");
const jsQR = require("jsqr");

const www = resolve(__dirname, "../www");
const supabase = "https://sec-grabngo-fixture.invalid";
const customer = { id: "customer-1", email: "customer@my.xu.edu.ph", role: "customer" };
const second = { id: "customer-2", email: "second@my.xu.edu.ph", role: "customer" };
const vendor = { id: "vendor-1", email: "vendor@my.xu.edu.ph", role: "vendor" };
const replacementVendor = { id: "vendor-2", email: "replacement@my.xu.edu.ph", role: "vendor" };
const admin = { id: "admin-1", email: "admin@my.xu.edu.ph", role: "admin" };
const users = [customer, second, vendor, replacementVendor, admin];
const stall = { id: 7, name: "Fixture Kitchen", description: "Meals", is_open: true };
const meal = { id: 91, name: "Rice Bowl", price: "82.55" };
const secondStall = { id: 8, name: "Fixture Bakery", description: "Bread" };
const qrPath = id => id + "/00000000-0000-4000-8000-000000000001.png";
function fixturePaymentPayload(id, amount = "") {
  // Sample EMV data, with a dummy recipient and reference. No real payment account.
  const payload = "00020101021126200011ph.ppmi.p2m0101" + (id % 10) +
    "520400005303608" + amount + "5802PH5914FIXTURE VENDOR6006MANILA6304";
  let crc = 0xffff;
  for (const byte of Buffer.from(payload)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return payload + crc.toString(16).toUpperCase().padStart(4, "0");
}

const fixtureQr = (id, payload = fixturePaymentPayload(id)) => QRCode.toBuffer(payload, { width: 320 });

function readPngQr(buffer) {
  const png = PNG.sync.read(buffer);
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data;
}

const assignmentStart = "2026-11-15T00:00:00Z";


function order(id, fields = {}) {
  return {
    id, customer_id: customer.id, stall_id: stall.id,
    order_status: "ready", payment_status: "paid", total_amount: "165.10",
    pickup_name: "Fixture Customer", pickup_time: "17:05:00", created_at: "2026-11-15T05:30:00Z",
    payment_qr_provider: "GCash", payment_qr_recipient_name: "Fixture Vendor",
    payment_vendor_id: vendor.id, payment_assignment_started_at: assignmentStart,
    stalls: { name: stall.name, vendor_id: vendor.id, payment_qr_assignment_started_at: assignmentStart }, ...fields
  };
}

function fixture() {
  return {
    orders: [order(42), order(41, { order_status: "confirmed" })],
    items: [ { quantity: "2", unit_price: "82.55", menu_items: { name: meal.name } } ],
    closed: false, roleSuspended: false, noVendorRows: false, submittedIds: [],
    pendingIds: [], committedIds: new Map(), requests: [], problems: [],
    notices: [{ id: 5, order_id: 42, message: "Ready for pickup", is_read: false }],
    publishedQrs: new Map([[7, qrPath(7)], [8, qrPath(8)]]),
    paymentDetails: new Map([[7, { payment_qr_provider: "GCash", payment_qr_recipient_name: "Fixture Vendor" }],
      [8, { payment_qr_provider: "Maya", payment_qr_recipient_name: "Fixture Bakery Recipient" }]]),
    assignedVendorId: vendor.id, assignmentStart, uploadedQrs: new Map(), uploadedImages: new Map(),
    vendorNotices: [], reviewDecisions: []

  };
}

let browser;
let origin;
let server;
before(async () => {
  server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (path === "/cordova.js" || path === "/js/supabase-config.js") {
      response.setHeader("content-type", "application/javascript");
      response.end(path === "/cordova.js" ? "" : `
        window.supabaseClient = window.createSupabaseClient(
          "${supabase}", "sb_publishable_browser_fixture"
        );
      `);
      return;
    }
    const file = resolve(www, "." + (path === "/" ? "/index.html" : path));
    if (!file.startsWith(www + sep)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const content = await readFile(file);
      if (path.endsWith(".js")) response.setHeader("content-type", "application/javascript");
      if (path.endsWith(".css")) response.setHeader("content-type", "text/css");
      if (path.endsWith(".html") || path === "/") response.setHeader("content-type", "text/html");
      response.end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((done, reject) => server.listen(0, "127.0.0.1", done).once("error", reject));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
});

after(async () => {
  await browser?.close();
  await new Promise(done => server?.close(done) || done());
});

async function api(route, state) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  const filters = url.searchParams;
  const path = url.pathname;
  const cors = {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET, POST, PATCH, OPTIONS"
  };
  const reply = (json, status = 200) => route.fulfill({ json, status, headers: cors });
  if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });

  state.requests.push({ method, path, filters });
  if (path === "/auth/v1/token" || path === "/auth/v1/signup") {
    const user = users.find(person => person.email === request.postDataJSON().email);
    assert.ok(user, "only fixture accounts may sign in");
    state.user = user;
    return reply({ access_token: "fixture-token", refresh_token: "fixture-refresh",
      expires_in: 3600, token_type: "bearer", user });
  }
  const user = state.user;
  if (path === "/auth/v1/user") {
    assert.ok(user, "getUser requires fixture authentication");
    return reply(user);
  }
  if (path === "/auth/v1/logout") {
    state.user = null;
    return route.fulfill({ status: 204, headers: cors });
  }
  if (path === "/rest/v1/profiles") {
    assert.equal(filters.get("id"), "eq." + user.id);
    return reply({ role: user.role, is_suspended: state.roleSuspended });
  }
  if (path === "/rest/v1/stalls") {
    const current = {
      ...stall, is_open: !state.closed, payment_qr_path: state.publishedQrs.get(stall.id) ?? null,
      vendor_id: state.assignedVendorId, payment_qr_assignment_started_at: state.assignmentStart,
      ...state.paymentDetails.get(stall.id)
    };
    const alternate = state.openSecondStall
      ? { ...secondStall, is_open: true, payment_qr_path: state.publishedQrs.get(secondStall.id) ?? null,
        vendor_id: state.assignedVendorId, payment_qr_assignment_started_at: state.assignmentStart,
        ...state.paymentDetails.get(secondStall.id) }
      : { id: 8, name: "Closed Fixture Stall", is_open: false };
    if (filters.has("vendor_id")) {
      assert.equal(filters.get("vendor_id"), "eq." + user.id);
      if (user.id !== state.assignedVendorId) return reply([]);
      if (!filters.has("id") && state.beforeVendorStalls) await state.beforeVendorStalls;
      if (!filters.has("id") && state.vendorStallsError) return reply({ message: "Fixture stall lookup error" }, 400);
      return reply(filters.has("id") ? (filters.get("id") === "eq.7" ? current : []) : [current]);
    }
    assert.notEqual(user.role, "vendor", "vendors must skip the customer directory");
    return reply(filters.has("id")
      ? (filters.get("id") === "eq.8" ? alternate : current) : [current, alternate]);
  }
  if (path === "/rest/v1/rpc/get_stall_queue_counts") {
    return reply([{ stall_name: stall.name, queue_count: 2 }]);
  }
  if (path === "/rest/v1/menu_items") {
    const stallId = filters.get("stall_id");
    assert.ok(stallId === "eq.7" || (state.openSecondStall && stallId === "eq.8"));
    assert.equal(filters.get("is_available"), "eq.true");
    const currentMeal = filters.has("id") && state.changedPrice ? { ...meal, price: state.changedPrice } : meal;
    return reply([stallId === "eq.7" ? currentMeal : { ...currentMeal, id: 92 }]);
  }
  if (path === "/rest/v1/orders") {
    if (user.role === "vendor") {
      assert.equal(filters.get("stall_id"), "eq.7");
      const vendorOrders = state.vendorOrders || state.orders.filter(order => order.id >= 42 && (order.payment_status !== "pending" || !order.payment_qr_path));
      if (method === "PATCH") {
        const vendorOrder = vendorOrders.find(order => filters.get("id") === "eq." + order.id);
        assert.ok(vendorOrder, "vendor order must be assigned to the selected stall");
        if (state.beforeVendorUpdate) await state.beforeVendorUpdate(vendorOrder.id);
        assert.equal(filters.get("order_status"), "eq." + vendorOrder.order_status);
        if (state.noVendorRows) return reply([]);
        vendorOrder.order_status = request.postDataJSON().order_status;
        return reply([{ id: vendorOrder.id }]);
      }
      return reply(vendorOrders);
    }

    assert.equal(filters.get("customer_id"), "eq." + user.id);
    const owned = state.orders.filter(record => record.customer_id === user.id);
    if (!filters.has("id")) return reply(owned);
    const detail = owned.find(record => "eq." + record.id === filters.get("id"));
    if (state.delayDetail) await state.delayDetail(detail);
    return reply(detail ? [{ ...detail, stalls: {
      ...detail.stalls, vendor_id: state.assignedVendorId, payment_qr_assignment_started_at: state.assignmentStart
    } }] : []);
  }
  if (path === "/rest/v1/order_items") {
    assert.ok(filters.get("order_id")?.startsWith("eq."));
    return state.itemError ? reply({ message: "Fixture item lookup error" }, 400) : reply(state.items);
  }
  if (path === "/rest/v1/notifications") {
    assert.equal(filters.get("user_id"), "eq." + user.id);
    if (method === "PATCH") {
      assert.equal(filters.get("id"), "eq.5");
      assert.deepEqual(request.postDataJSON(), { is_read: true });
      state.notices[0].is_read = true;
      return reply([{ id: 5 }]);
    }
    return reply(user.id === customer.id ? state.notices : state.vendorNotices.filter(notice => notice.user_id === user.id));
  }
  if (path.startsWith("/storage/v1/object/")) {
    const key = path.split("stall-payment-qr/")[1];
    const stallId = Number(key.split("/")[0]);
    if (method === "POST") {
      assert.equal(user.id, state.assignedVendorId);
      assert.equal(stallId, stall.id);
      assert.ok(!state.uploadedQrs.has(key));
      state.uploadedQrs.set(key, user.id);
      const form = await new Response(request.postDataBuffer(), {
        headers: { "content-type": request.headers()["content-type"] }
      }).formData();
      const image = Array.from(form.values()).find(value => value instanceof Blob);
      assert.ok(image, "upload contains the normalized PNG");
      state.uploadedImages.set(key, Buffer.from(await image.arrayBuffer()));
      return reply({ Key: "stall-payment-qr/" + key });
    }
    assert.equal(method, "GET");
    assert.equal(key, state.publishedQrs.get(stallId));
    if (user.role === "customer") {
      assert.ok(state.orders.some(order => order.customer_id === user.id && order.payment_qr_path === key &&
        order.payment_status === "pending"), "customer needs a saved unpaid order before loading a QR");
    }
    if (state.beforeQrDownload) await state.beforeQrDownload(stallId);
    const body = state.invalidQrImage ? Buffer.from("unreadable") :
      (state.uploadedImages.get(key) || await fixtureQr(stallId, state.qrPayload));
    return route.fulfill({ body, headers: { ...cors, "content-type": "image/png" } });
  }
  if (path === "/rest/v1/rpc/set_stall_payment_qr") {
    const body = request.postDataJSON();
    assert.equal(user.id, state.assignedVendorId);
    assert.equal(body.p_stall_id, stall.id);
    assert.equal(body.p_previous_path, state.publishedQrs.get(stall.id) ?? null);
    assert.equal(state.uploadedQrs.get(body.p_path), user.id);
    state.publishedQrs.set(stall.id, body.p_path);
    assert.ok(["GCash", "Maya", "Bank: Fixture Bank"].includes(body.p_provider));
    assert.ok(body.p_recipient_name.trim());
    state.paymentDetails.set(stall.id, {
      payment_qr_provider: body.p_provider, payment_qr_recipient_name: body.p_recipient_name
    });
    return reply(null);
  }
  if (path === "/rest/v1/rpc/review_qr_payment") {
    const body = request.postDataJSON();
    const record = state.orders.find(({ id }) => id === body.p_order_id);
    assert.equal(user.id, state.assignedVendorId);
    assert.equal(record.stall_id, stall.id);
    assert.equal(record.order_status, "pending_payment");
    assert.equal(record.payment_status, "submitted");
    assert.equal(record.payment_review_attempt, body.p_attempt);
    assert.ok(["verified", "failed"].includes(body.p_decision));
    state.reviewDecisions.push(body.p_decision);
    record.payment_status = body.p_decision;
    if (body.p_decision === "verified") record.order_status = "confirmed";
    state.notices.push({ id: 11 + body.p_attempt, order_id: record.id,
      message: body.p_decision === "verified" ? "Payment confirmed" : "Payment could not be verified" });
    return reply(null);
  }
  if (path === "/rest/v1/rpc/request_qr_payment_recheck") {
    const body = request.postDataJSON();
    const record = state.orders.find(({ id }) => id === body.p_order_id);
    assert.equal(user.id, record.customer_id);
    assert.equal(record.payment_status, "failed");
    assert.equal(record.payment_review_attempt++, body.p_attempt);
    record.payment_status = "submitted";
    return reply(null);
  }
  if (path === "/rest/v1/rpc/create_customer_order") {
    const body = request.postDataJSON();
    assert.ok([stall.id, secondStall.id].includes(body.p_stall_id));
    assert.equal(body.p_pickup_name, "Ana O’Reyes");
    assert.equal(body.p_pickup_time, "18:30");
    const quantity = state.checkoutQuantity ?? 1;
    const itemId = body.p_stall_id === stall.id ? meal.id : 92;
    assert.deepEqual(body.p_items, [{ menu_item_id: itemId, quantity }]);
    assert.equal(body.p_expected_total, Number((Number(meal.price) * quantity).toFixed(2)));
    assert.match(body.p_client_request_id, /^[a-f0-9-]{36}$/);
    state.pendingIds.push(body.p_client_request_id);
    let id = state.committedIds.get(body.p_client_request_id);
    if (!id) {
      if (body.p_qr_path !== state.publishedQrs.get(body.p_stall_id)) {
        return reply({ code: "P0001", message: "Payment QR unavailable or changed. Return to checkout." }, 400);
      }
      if (state.closedDuringWrite) {
        return reply({ code: "P0001", message: "This stall is currently closed." }, 400);
      }
      id = 43 + state.committedIds.size;
      state.committedIds.set(body.p_client_request_id, id);
      state.orders.push(order(id, {
        stall_id: body.p_stall_id,
        payment_stall_name: body.p_stall_id === stall.id ? stall.name : secondStall.name,
        order_status: "pending_payment", payment_status: "pending", payment_review_attempt: 0,
        total_amount: body.p_expected_total, payment_qr_path: body.p_qr_path, client_request_id: body.p_client_request_id,
        ...state.paymentDetails.get(body.p_stall_id), payment_vendor_id: state.assignedVendorId,
        payment_assignment_started_at: state.assignmentStart
      }));
      if (state.loseReservationResponse) {
        state.loseReservationResponse = false;
        return route.abort();
      }
    }
    return reply(state.orders.find(order => order.id === id));
  }
  if (path === "/rest/v1/rpc/submit_qr_payment") {
    const { p_order_id: id } = request.postDataJSON();
    const record = state.orders.find(order => order.id === id && order.customer_id === user.id);
    assert.ok(record && record.payment_qr_path, "claim updates an owned reserved order");
    state.submittedIds.push(id);
    if (record.payment_status === "pending") {
      record.payment_status = "submitted";
      record.payment_review_attempt = 1;
      state.vendorNotices.push({ id: 100 + id, order_id: id, user_id: record.payment_vendor_id,
        message: "Payment verification requested for SEC-" + id + "." });
    }
    if (state.loseClaimResponse) {
      state.loseClaimResponse = false;
      return route.abort();
    }
    if (state.beforeConfirmation) await state.beforeConfirmation();
    return reply({ ...record, needs_reconciliation: record.payment_vendor_id !== state.assignedVendorId ||
      record.payment_assignment_started_at !== state.assignmentStart });
  }
  if (path === "/rest/v1/rpc/submit_vendor_application") {
    assert.equal(user.role, "customer");
    assert.deepEqual(request.postDataJSON(), {
      p_stall_name: "Fixture Pop-up", p_stall_description: "Test description"
    });
    return reply(8);
  }
  assert.equal(user.role, "admin", "admin mocks require the admin fixture");
  if (path === "/rest/v1/vendor_applications") return reply(state.applications || []);
  if (path === "/rest/v1/rpc/admin_list_users") return reply(state.managedUsers || []);
  if (path === "/rest/v1/rpc/admin_list_stalls") return reply(state.managedStalls || []);
  if (path === "/rest/v1/rpc/review_vendor_application") {
    const { p_application_id, p_decision, p_admin_notes } = request.postDataJSON();
    const application = state.applications.find(entry => entry.id === p_application_id);
    assert.equal(application.status, "pending");
    assert.ok(["approved", "rejected"].includes(p_decision));
    assert.equal(p_admin_notes, null);
    if (state.beforeApplicationReview) await state.beforeApplicationReview(application.id);
    application.status = p_decision;
    return reply(true);
  }
  if (path === "/rest/v1/rpc/set_account_suspension") {
    const { p_user_id, p_suspend } = request.postDataJSON();
    const account = state.managedUsers.find(entry => entry.user_id === p_user_id);
    assert.equal(p_suspend, !account.is_suspended);
    account.is_suspended = p_suspend;
    return reply(true);
  }
  if (path === "/rest/v1/rpc/admin_update_stall_description") {
    const { p_stall_id, p_description } = request.postDataJSON();
    const updated = state.managedStalls.find(entry => entry.stall_id === p_stall_id);
    updated.stall_description = p_description;
    if (state.beforeDescriptionResponse) await state.beforeDescriptionResponse;
    return reply(true);
  }
  if (path === "/rest/v1/rpc/admin_set_stall_status") {
    const { p_stall_id, p_is_open } = request.postDataJSON();
    const updated = state.managedStalls.find(entry => entry.stall_id === p_stall_id);
    assert.equal(p_is_open, !updated.is_open);
    updated.is_open = p_is_open;
    return reply(true);
  }
  if (path === "/rest/v1/rpc/admin_get_system_overview") {
    return reply({
      total_users: "12", total_customers: 10, total_vendors: 2, suspended_accounts: null,
      total_stalls: 2, open_stalls: 0, closed_stalls: 2, pending_applications: 0,
      total_orders: 18, completed_orders: 16
    });
  }
  throw new Error("Unexpected fixture request: " + method + " " + path);
}

async function run(t, state) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Manila" });
  t.after(async () => {
    await context.close();
    assert.deepEqual(state.problems, []);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", error => state.problems.push(error.message));
  page.on("dialog", async dialog => {
    if (state.acceptConfirm && dialog.type() === "confirm") {
      await dialog.accept();
      return;
    }
    state.problems.push("Unexpected dialog: " + dialog.message());
    await dialog.dismiss();
  });
  await page.clock.setFixedTime(new Date("2026-11-15T01:00:00Z"));
  await page.route("**/*", async route => {
    const requestOrigin = new URL(route.request().url()).origin;
    if (requestOrigin === origin) return route.continue();
    try {
      assert.equal(requestOrigin, supabase, "production requests are forbidden");
      await api(route, state);
    } catch (error) {
      state.problems.push(error.message);
      await route.abort();
    }
  });
  await page.goto(origin);
  return page;
}

async function logIn(page, user) {
  if (await page.locator("#welcomeScreen").isVisible()) {
    await page.locator("#getStartedBtn").click();
  }
  await page.locator("#loginEmail").fill(user.email);
  await page.locator("#loginPassword").fill("fixture-only");
  await page.locator("#loginForm button[type=submit]").click();
  const screen = { admin: "adminDashboardScreen", vendor: "vendorScreen", customer: "customerHomeScreen" };
  await page.locator("#" + screen[user.role] + ".active").waitFor();
}

async function clickVisible(page, selector) {
  await page.locator(selector + ":visible").click();
}

async function hasText(page, selector, text) {
  await page.locator(selector).getByText(text).first().waitFor();
}

test("customer details, current status, item fallback, Back and account switch", async t => {
  const state = fixture();
  const page = await run(t, state);
  await logIn(page, customer);
  await clickVisible(page, '[data-go="ordersScreen"]');
  await page.getByRole("button", { name: /SEC-42/ }).click();
  assert.equal(state.requests.filter(({ path, filters }) => path === "/rest/v1/orders" && !filters.has("id")).length, 1);
  for (const text of [
    "SEC-42", "Fixture Kitchen", "Ready for pickup", "Fixture Customer", "5:05 PM",
    "Previous payment simulation — Success", "₱165.10", "2 × ₱82.55 = ₱165.10"
  ]) await hasText(page, "#orderDetailContent", text);
  assert.match(await page.locator("#orderDetailContent").textContent(), /1:30 PM \(Philippine time\)/);

  state.orders[0].order_status = "completed";
  state.itemError = true;
  await page.locator("#refreshOrderDetailBtn").click();
  await hasText(page, "#orderDetailContent", "Completed");
  await page.getByText(/Unable to load order items/).waitFor();
  assert.ok(await page.locator("#orderDetailContent").isVisible());
  state.itemError = false;
  state.items = [{ quantity: 1, unit_price: null, menu_items: null }];
  await page.locator("#refreshOrderDetailBtn").click();
  await hasText(page, "#orderDetailContent", "1 × Unavailable = Unavailable");

  await page.locator("#backToOrdersBtn").click();
  await page.locator("#ordersList button:focus").filter({ hasText: "SEC-42" }).waitFor();

  let release;
  const delayed = new Promise(done => { release = done; });
  state.delayDetail = async record => { if (record?.id === 42) await delayed; };
  const requested = page.waitForRequest(request => request.url().includes("id=eq.42"));
  await page.getByRole("button", { name: /SEC-42/ }).click();
  await requested;
  await page.evaluate(() => document.dispatchEvent(new Event("backbutton")));
  await page.getByRole("button", { name: /SEC-41/ }).click();
  await hasText(page, "#orderDetailContent", "SEC-41");
  const resuming = page.waitForResponse(response => response.url().includes("id=eq.42"));
  release();
  await (await resuming).finished();
  assert.doesNotMatch(await page.locator("#orderDetailContent").textContent(), /SEC-42/);

  await page.locator("#backToOrdersBtn").click();
  await clickVisible(page, '[data-go="profileScreen"]');
  await page.locator("#signOutBtn").click();
  await page.locator("#loginScreen.active").waitFor();
  assert.equal(await page.locator("#orderDetailContent").textContent(), "");
  await logIn(page, second);
  await clickVisible(page, '[data-go="ordersScreen"]');
  await page.getByText("No orders found for your account.").waitFor();
});

test("customer cart, QR checkout, closure checks, idempotent retry and notifications", async t => {
  const state = fixture();
  state.checkoutQuantity = 3;
  const page = await run(t, state);
  await logIn(page, customer);
  await page.getByText("Queue: 2 order(s)").waitFor();
  assert.ok(await page.getByRole("button", { name: /Closed Fixture Stall/ }).isDisabled());
  await page.locator("#stallSearch").fill("no result");
  await page.getByText("No stalls found.").waitFor();
  await page.locator("#stallSearch").clear();
  await page.getByRole("button", { name: /Fixture Kitchen/ }).click();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "ADD", exact: true }).click();
  await page.locator("#menuCartBtn").click();
  await page.locator("#checkoutBtn").click();
  await page.locator("#pickupName").fill("Invalid 123");
  await page.locator("#pickupTime").fill("18:30");
  await clickVisible(page, '#checkoutForm button[type="submit"]');
  await page.getByText(/valid pickup name/).waitFor();
  await page.locator("#pickupName").fill("Ana O’Reyes");
  await page.locator("#pickupTime").fill("07:30");
  await clickVisible(page, '#checkoutForm button[type="submit"]');
  await page.getByText(/valid future pickup time/).waitFor();
  await page.locator("#pickupTime").fill("18:30");
  state.closedDuringWrite = true;
  await clickVisible(page, '#checkoutForm button[type="submit"]');
  await page.getByText(/stall is currently closed/).waitFor();
  assert.equal(await page.locator("#paymentQrImage").getAttribute("src"), null);
  assert.equal(state.committedIds.size, 0);
  assert.equal(state.pendingIds.length, 1);

  state.closedDuringWrite = false;
  state.pendingIds = [];
  state.loseReservationResponse = true;
  await clickVisible(page, '#checkoutForm button[type="submit"]');
  await page.getByText(/Unable to confirm whether your unpaid order was saved/).waitFor();
  assert.equal(state.committedIds.size, 1);
  assert.equal(await page.locator("#paymentQrImage").getAttribute("src"), null);
  await clickVisible(page, '#checkoutForm button[type="submit"]');
  await page.locator("#paymentQrImage").waitFor();
  assert.equal(state.orders.find(order => order.id === 43).payment_status, "pending");
  assert.deepEqual(state.vendorNotices, []);
  assert.equal(state.pendingIds.length, 2);
  assert.equal(state.pendingIds[0], state.pendingIds[1]);

  state.loseClaimResponse = true;
  await page.locator("#paymentPaidBtn").click();
  await page.getByText(/Unable to confirm whether your claim was submitted/).waitFor();
  assert.equal(await page.locator("#paymentQrImage").getAttribute("src"), null);
  let confirmOrder;
  const confirmationGate = new Promise(done => { confirmOrder = done; });
  state.beforeConfirmation = () => confirmationGate;
  const confirming = page.waitForRequest(request => request.url().endsWith("/submit_qr_payment"));
  await page.locator("#paymentPaidBtn").click();
  await confirming;
  assert.ok(await page.locator("#backToCheckoutBtn").isDisabled());
  assert.ok(await page.locator("#paymentPaidBtn").isDisabled());
  const otherRequest = { id: "other", signature: "another order" };
  await page.evaluate(other => {
    const key = "secgrabngo:pending-orders:customer-1";
    const pending = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify([...pending, other]));
  }, otherRequest);
  confirmOrder();
  await hasText(page, "#confirmationDetails", "SEC-43");
  await hasText(page, "#confirmationMessage", "Payment submitted — awaiting vendor verification.");
  assert.equal(state.vendorNotices.length, 1);
  assert.deepEqual(state.submittedIds, [43, 43]);
  assert.equal(state.committedIds.size, 1);
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem("secgrabngo:pending-orders:customer-1"))),
    [otherRequest]
  );

  await clickVisible(page, '[data-go="customerHomeScreen"]');
  await clickVisible(page, '[data-go="notificationsScreen"]');
  await hasText(page, "#notificationsList", "SEC-42");
  await page.getByRole("button", { name: "MARK AS READ" }).click();
  await hasText(page, "#notificationsList", "Read");
  assert.ok(state.notices[0].is_read);
});

test("vendor assignment, zero-row update, fulfillment and suspension", async t => {
  const state = fixture();
  state.orders[0].order_status = "confirmed";
  state.closed = true;
  const page = await run(t, state);
  await logIn(page, vendor);
  await hasText(page, "#vendorOrders", "SEC-42");
  assert.deepEqual(await page.locator("#vendorStall option").allTextContents(), [stall.name]);

  state.noVendorRows = true;
  await page.getByRole("button", { name: "MARK PREPARING" }).click();
  await page.getByText(/order changed or is no longer available/).waitFor();
  assert.equal(state.orders[0].order_status, "confirmed");
  state.noVendorRows = false;
  await page.locator("#refreshVendorOrdersBtn").click();
  for (const [next, label] of [["preparing", "Preparing"], ["ready", "Ready for pickup"]]) {
    await page.getByRole("button", { name: "MARK " + next.toUpperCase() }).click();
    await hasText(page, "#vendorOrders", "Status: " + label);
  }

  state.roleSuspended = true;
  await page.getByRole("button", { name: "MARK COMPLETED" }).click();
  await page.getByText(/Unable to update the order/).waitFor();
  assert.equal(state.orders[0].order_status, "ready");
  state.roleSuspended = false;
  await page.getByRole("button", { name: "MARK COMPLETED" }).click();
  await hasText(page, "#vendorOrders", "Status: Completed");
  assert.equal(await page.locator("#vendorOrders button").count(), 0);
});

test("admin navigation and overview distinguish unavailable counts from zero", async t => {
  const page = await run(t, fixture());
  await logIn(page, admin);
  assert.equal(await page.locator("#customerNav").isVisible(), false);
  assert.equal(await page.locator("#applyVendorBtn").isVisible(), false);
  for (const [button, text, back] of [
    ["#adminVendorsBtn", "No vendor applications yet.", "#adminVendorBackBtn"],
    ["#adminUsersBtn", "No registered customers or vendors found.", "#adminUsersBackBtn"],
    ["#adminStallsBtn", "No registered stalls found.", "#adminStallsBackBtn"]
  ]) {
    await page.locator(button).click();
    await page.getByText(text, { exact: true }).waitFor();
    await page.locator(back).click();
  }
  await page.locator("#adminOverviewBtn").click();
  await hasText(page, "#adminOverviewStats .detail-panel", "TOTAL REGISTERED USERS");
  const value = name => page.locator("#adminOverviewStats .detail-panel").filter({ hasText: name }).locator("h2");
  assert.equal(await value("TOTAL REGISTERED USERS").textContent(), "12");
  assert.equal(await value("SUSPENDED ACCOUNTS").textContent(), "Unavailable");
  assert.equal(await value("OPEN STALLS").textContent(), "0");
  assert.equal(await page.locator("#adminOverviewStats .detail-panel").count(), 10);
  const refreshed = page.waitForResponse(response => response.url().endsWith("/admin_get_system_overview"));
  await page.locator("#adminOverviewRefreshBtn").click();
  assert.equal((await refreshed).status(), 200);
  await page.locator("#adminOverviewBackBtn").click();
  await page.locator("#adminLogoutBtn").click();
  await page.locator("#loginScreen.active").waitFor();
});

test("admin reviews applications, suspends accounts and manages a stall without reopening a departed view", async t => {
  const state = fixture();
  state.acceptConfirm = true;
  state.applications = [
    { id: 1, requested_stall_name: "First Application", status: "pending" },
    { id: 2, requested_stall_name: "Second Application", status: "pending" }
  ];
  state.managedUsers = [
    { user_id: customer.id, full_name: "Fixture Customer", account_role: "customer", is_suspended: false }
  ];
  state.managedStalls = [
    { stall_id: stall.id, stall_name: stall.name, stall_description: stall.description,
      assigned_vendor_id: vendor.id, assigned_vendor_name: "Fixture Vendor", is_open: true }
  ];
  const page = await run(t, state);
  await logIn(page, admin);
  await page.locator("#adminVendorsBtn").click();
  const application = name => page.locator("#adminApplicationsList .detail-panel").filter({ hasText: name });
  await application("First Application").getByRole("button", { name: "APPROVE", exact: true }).click();
  await application("First Application").getByText("Status: approved").waitFor();
  await application("Second Application").getByRole("button", { name: "REJECT", exact: true }).click();
  await application("Second Application").getByText("Status: rejected").waitFor();
  await page.locator("#adminVendorBackBtn").click();

  await page.locator("#adminUsersBtn").click();
  await page.getByRole("button", { name: "SUSPEND ACCOUNT", exact: true }).click();
  await hasText(page, "#adminUsersList", "Account Status: Suspended");
  await page.getByRole("button", { name: "REACTIVATE ACCOUNT", exact: true }).click();
  await hasText(page, "#adminUsersList", "Account Status: Active");
  await page.locator("#adminUsersBackBtn").click();

  await page.locator("#adminStallsBtn").click();
  await hasText(page, "#adminStallsList", "Assigned Vendor: Fixture Vendor");
  let release;
  state.beforeDescriptionResponse = new Promise(done => { release = done; });
  const request = page.waitForRequest(value => value.url().endsWith("/admin_update_stall_description"));
  await page.getByRole("button", { name: "EDIT DESCRIPTION" }).click();
  await page.getByRole("textbox", { name: /Description for/ }).fill("Updated fixture description");
  await page.getByRole("button", { name: "SAVE DESCRIPTION" }).click();
  await request;
  await page.locator("#adminStallsBackBtn").click();
  const response = page.waitForResponse(value => value.url().endsWith("/admin_update_stall_description"));
  release();
  await (await response).finished();
  assert.ok(await page.locator("#adminDashboardScreen.active").isVisible());
  await page.locator("#adminStallsBtn").click();
  await hasText(page, "#adminStallsList", "Description: Updated fixture description");
  await page.getByRole("button", { name: "CLOSE STALL" }).click();
  await hasText(page, "#adminStallsList", "Status: Closed");
  await page.getByRole("button", { name: "OPEN STALL" }).click();
  await hasText(page, "#adminStallsList", "Status: Open");
});

test("overlapping vendor updates both appear after the slower update completes", async t => {
  const state = fixture();
  state.vendorOrders = [order(42, { order_status: "confirmed" }), order(41)];
  let release;
  const firstUpdate = new Promise(done => { release = done; });
  state.beforeVendorUpdate = id => id === 42 ? firstUpdate : undefined;
  const page = await run(t, state);
  await logIn(page, vendor);
  const card = id => page.locator("#vendorOrders .detail-panel").filter({ hasText: "SEC-" + id });

  try {
    const first = page.waitForRequest(request => request.method() === "PATCH" && request.url().includes("id=eq.42"));
    await card(42).getByRole("button", { name: "MARK PREPARING" }).click();
    await first;
    await card(41).getByRole("button", { name: "MARK COMPLETED" }).click();
    await card(41).getByText("Status: Completed").waitFor();
  } finally {
    release();
  }

  await card(42).getByText("Status: Preparing").waitFor();
  await card(41).getByText("Status: Completed").waitFor();
});

test("vendor login and refresh open the dashboard and load only assigned stalls and orders", async t => {
  const state = fixture();
  const page = await run(t, state);
  await logIn(page, vendor);
  await hasText(page, "#vendorOrders", "SEC-42");
  assert.deepEqual(await page.locator("#vendorStall option").allTextContents(), [stall.name]);
  assert.equal(await page.locator("#openVendorDemoBtn").count(), 0);
  assert.equal(await page.locator("#customerHomeScreen").isVisible(), false);
  assert.equal(await page.locator("#customerNav").isVisible(), false);
  assert.equal(await page.locator("#applyVendorBtn").isVisible(), false);
  assert.equal(await page.locator("#vendorScreen [data-go]").count(), 0);

  state.requests = [];
  await page.reload();
  await page.locator("#vendorScreen.active").waitFor();
  await hasText(page, "#vendorOrders", "SEC-42");
  assert.deepEqual(await page.locator("#vendorStall option").allTextContents(), [stall.name]);
  assert.equal(await page.locator("#customerHomeScreen").isVisible(), false);
  assert.equal(await page.locator("#customerNav").isVisible(), false);
  assert.ok(state.requests.some(({ path, filters }) =>
    path === "/rest/v1/stalls" && filters.get("vendor_id") === "eq." + vendor.id));
  assert.ok(state.requests.some(({ path, filters }) => path === "/rest/v1/orders" && filters.get("stall_id") === "eq.7"));
  assert.ok(state.requests.every(({ path }) => path !== "/auth/v1/token"));
});

test("vendor can retry a stall load and sign out while a dashboard request is pending", async t => {
  const state = fixture();
  state.vendorStallsError = true;
  const page = await run(t, state);
  await logIn(page, vendor);
  await page.getByText(/Unable to load your assigned stalls/).waitFor();

  state.vendorStallsError = false;
  let release;
  state.beforeVendorStalls = new Promise(done => { release = done; });
  const assignedStalls = request => {
    const url = new URL(request.url());
    return url.pathname === "/rest/v1/stalls" && url.searchParams.has("vendor_id") && !url.searchParams.has("id");
  };
  try {
    const requested = page.waitForRequest(assignedStalls);
    await page.locator("#refreshVendorOrdersBtn").click();
    await requested;
    await page.locator("#vendorScreen").getByRole("button", { name: "SIGN OUT" }).click();
    await page.locator("#loginScreen.active").waitFor();
    const returning = page.waitForResponse(response => assignedStalls(response.request()));
    release();
    await (await returning).finished();
    assert.equal(state.user, null);
    assert.equal(await page.locator("#vendorScreen").isVisible(), false);
    assert.equal(await page.locator("#vendorStall option").count(), 0);
    assert.equal(await page.locator("#vendorOrders").textContent(), "");
    assert.ok(state.requests.some(({ path }) => path === "/auth/v1/logout"));
  } finally {
    release();
  }
  await page.reload();
  await page.locator("#welcomeScreen.active").waitFor();
  assert.equal(await page.locator("#vendorScreen").isVisible(), false);
});

test("customer Home keeps applications in Profile and the form returns to Profile", async t => {
  const page = await run(t, fixture());
  await logIn(page, customer);
  await page.locator("#customerHomeScreen.active").waitFor();
  assert.equal(await page.locator("#applyVendorBtn").isVisible(), false);
  await page.locator("#customerNav").getByRole("button", { name: "Profile" }).click();
  const profile = page.locator("#profileScreen.active");
  assert.deepEqual(await profile.locator(".page-content button").allTextContents(), [
    "BECOME A VENDOR", "SIGN OUT"
  ]);
  await profile.getByRole("button", { name: "BECOME A VENDOR" }).click();
  await page.locator("#requestedStallName").fill(" A ");
  await page.locator("#submitVendorApplicationBtn").click();
  await page.getByText("Stall name must contain 2 to 100 characters.").waitFor();
  await page.locator("#requestedStallName").fill("Fixture Pop-up");
  await page.locator("#stallDescription").fill("Test description");
  await page.locator("#submitVendorApplicationBtn").click();
  await page.getByText(/Application #8 submitted successfully!/).waitFor();
  await page.getByRole("button", { name: /Back to Profile/ }).click();
  await profile.getByRole("button", { name: "BECOME A VENDOR" }).waitFor();
  assert.equal(await page.locator('#customerNav [aria-current="page"]').textContent(), "Profile");
});

test("customer main screens share four clickable tabs and highlight the active screen", async t => {
  const page = await run(t, fixture());
  await page.setViewportSize({ width: 320, height: 640 });
  await logIn(page, customer);
  const screens = {
    Home: "customerHomeScreen", Orders: "ordersScreen",
    Notifications: "notificationsScreen", Profile: "profileScreen"
  };
  const tabs = Object.keys(screens);
  const nav = page.getByRole("navigation", { name: "Customer navigation" });
  const tab = name => nav.getByRole("button", { name, exact: true });

  for (const from of tabs) {
    await tab(from).click();
    for (const to of tabs) {
      assert.deepEqual(await nav.getByRole("button").allTextContents(), tabs);
      assert.equal(await nav.locator(".selected[aria-current=page]").textContent(), from);
      await tab(to).click();
      await page.locator("#" + screens[to] + ".active").waitFor();
      assert.equal(await nav.locator(".selected[aria-current=page]").textContent(), to);
      await tab(from).click();
    }
  }
  assert.equal(await nav.evaluate(element => element.scrollWidth > element.clientWidth), false);
});

test("a customer registered with an immediate session can access the application from Profile", async t => {
  const page = await run(t, fixture());
  await page.locator("#getStartedBtn").click();
  await page.locator("#registerLink").click();
  await page.locator("#registerName").fill("Fixture Customer");
  await page.locator("#registerEmail").fill(customer.email);
  await page.locator("#registerPassword").fill("fixture-only");
  await page.locator("#registerConfirmPassword").fill("fixture-only");
  await page.locator("#registerForm button[type=submit]").click();
  await page.locator("#customerHomeScreen.active").waitFor();
  await page.locator("#customerNav").getByRole("button", { name: "Profile" }).click();
  await page.getByRole("button", { name: "BECOME A VENDOR" }).waitFor();
});

test("overlapping admin reviews both appear after the slower review completes", async t => {
  const state = fixture();
  state.acceptConfirm = true;
  state.applications = [
    { id: 1, requested_stall_name: "First Application", status: "pending" },
    { id: 2, requested_stall_name: "Second Application", status: "pending" }
  ];
  let release;
  const firstReview = new Promise(done => { release = done; });
  state.beforeApplicationReview = id => id === 1 ? firstReview : undefined;
  const page = await run(t, state);
  await logIn(page, admin);
  await page.locator("#adminVendorsBtn").click();
  const card = name => page.locator("#adminApplicationsList .detail-panel").filter({ hasText: name });

  try {
    const first = page.waitForRequest(request => request.url().endsWith("/review_vendor_application") &&
      request.postDataJSON().p_application_id === 1);
    await card("First Application").getByRole("button", { name: "APPROVE", exact: true }).click();
    await first;
    await card("Second Application").getByRole("button", { name: "REJECT", exact: true }).click();
    await card("Second Application").getByText("Status: rejected").waitFor();
  } finally {
    release();
  }

  await card("First Application").getByText("Status: approved").waitFor();
  await card("Second Application").getByText("Status: rejected").waitFor();
});

async function prepareFixtureCheckout(page, stallName) {
  await page.getByRole("button", { name: new RegExp(stallName) }).click();
  await page.getByRole("button", { name: "ADD", exact: true }).click();
  await page.locator("#menuCartBtn").click();
  await page.locator("#checkoutBtn").click();
  await page.locator("#pickupName").fill("Ana O’Reyes");
  await page.locator("#pickupTime").fill("18:30");
  await clickVisible(page, '#checkoutForm button[type="submit"]');
}

test("vendor replaces an assigned stall payment QR while preserving the uploaded payload", async t => {
  const state = fixture();
  const page = await run(t, state);
  await logIn(page, vendor);
  const message = page.locator("#vendorQrMessage");
  const input = page.locator("#vendorQrFile");
  const save = page.locator("#saveVendorQrBtn");
  await message.getByText("Saved payment QR", { exact: true }).waitFor();
  await input.setInputFiles({ name: "fixed-amount.png", mimeType: "image/png",
    buffer: await fixtureQr(7, fixturePaymentPayload(7, "540510.00")) });
  await message.getByText("Use a reusable payment QR without a preset amount.").waitFor();
  assert.ok(await save.isDisabled());
  await input.setInputFiles({ name: "oversize.png", mimeType: "image/png", buffer: Buffer.alloc(1048577) });
  await message.getByText("Choose a PNG or JPEG image up to 1 MB.").waitFor();
  const proprietaryPayload = "gcash://pay?recipient=fixture-vendor";
  const png = await fixtureQr(7, proprietaryPayload);
  const jpeg = await page.evaluate(async encoded => {
    const image = new Image();
    image.src = "data:image/png;base64," + encoded;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }, png.toString("base64"));
  await input.setInputFiles({ name: "vendor.jpeg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg, "base64") });
  await message.getByText("Preview ready to save").waitFor();
  assert.ok(await page.locator("#vendorQrImage").isVisible());
  await page.locator("#vendorQrProvider").selectOption("Bank");
  await page.locator("#vendorQrBank").fill("Fixture Bank");
  await save.click();
  await message.getByText("Saved payment QR", { exact: true }).waitFor();
  assert.match(state.publishedQrs.get(7), /^7\/[a-f0-9-]{36}\.png$/);
  assert.notEqual(state.publishedQrs.get(7), qrPath(7));
  assert.equal(state.paymentDetails.get(7).payment_qr_provider, "Bank: Fixture Bank");
  const savedPng = state.uploadedImages.get(state.publishedQrs.get(7));
  assert.equal(readPngQr(savedPng), proprietaryPayload);
  assert.equal(state.publishedQrs.get(8), qrPath(8));
});

test("missing or invalid QR blocks checkout and switching stalls clears the previous QR", async t => {
  const state = fixture();
  state.openSecondStall = true;
  state.acceptConfirm = true;
  state.publishedQrs.delete(7);
  const page = await run(t, state);
  await logIn(page, customer);
  await prepareFixtureCheckout(page, "Fixture Kitchen");
  await page.getByText("Payment QR unavailable", { exact: true }).waitFor();
  assert.equal(await page.locator("#paymentScreen").isVisible(), false);
  assert.equal(await page.locator("#paymentQrImage").getAttribute("src"), null);
  state.publishedQrs.set(7, qrPath(7));
  state.changedPrice = "84.00";
  await clickVisible(page, '#checkoutForm button[type="submit"]');
  await page.getByText(/Menu availability or pricing changed/).waitFor();
  assert.equal(state.committedIds.size, 0);
  assert.equal(await page.locator("#paymentQrImage").getAttribute("src"), null);
  delete state.changedPrice;
  state.invalidQrImage = true;
  await clickVisible(page, '#checkoutForm button[type="submit"]');
  await page.getByText(/Payment QR unavailable for this saved order/).waitFor();
  assert.equal(state.committedIds.size, 1);
  assert.equal(await page.locator("#paymentQrImage").getAttribute("src"), null);
  delete state.invalidQrImage;
  await page.locator("#backToCheckoutBtn").click();
  await clickVisible(page, '#checkoutForm button[type="submit"]');
  const image = page.locator("#paymentQrImage");
  await image.waitFor();
  await page.getByText("QR Ph format detected.", { exact: false }).waitFor();
  await page.getByText("Provider: GCash", { exact: true }).waitFor();
  await page.getByText("Recipient (provided by the stall): Fixture Vendor", { exact: true }).waitFor();
  const firstQr = await image.getAttribute("src");
  assert.equal(readPngQr(Buffer.from(firstQr.split(",")[1], "base64")), fixturePaymentPayload(7));
  await page.locator("#backToCheckoutBtn").click();
  assert.equal(await image.getAttribute("src"), null);
  await page.locator("#backToCartBtn").click();
  await page.locator("#backToMenuBtn").click();
  await clickVisible(page, '#stallMenuScreen .back-btn');
  await prepareFixtureCheckout(page, "Fixture Bakery");
  await image.waitFor();
  await page.getByText("Provider: Maya", { exact: true }).waitFor();
  await page.getByText("Recipient (provided by the stall): Fixture Bakery Recipient", { exact: true }).waitFor();
  const secondQr = await image.getAttribute("src");
  assert.notEqual(secondQr, firstQr);
  assert.equal(readPngQr(Buffer.from(secondQr.split(",")[1], "base64")), fixturePaymentPayload(8));
  const downloads = state.requests.filter(({ path }) => path.includes("/storage/v1/object/"));
  assert.deepEqual(downloads.map(({ path }) => path.split("stall-payment-qr/")[1]), [qrPath(7), qrPath(7), qrPath(8)]);
});

test("payment review stays out of fulfillment until confirmation and a failed claim can be rechecked", async t => {
  const state = fixture();
  state.acceptConfirm = true;
  state.orders.push(order(43, { order_status: "pending_payment", payment_status: "submitted", payment_review_attempt: 1 }));
  const page = await run(t, state);
  await logIn(page, vendor);
  const review = page.locator("#vendorPayments");
  const queue = page.locator("#vendorOrders");
  await review.getByText("SEC-43").waitFor();
  assert.doesNotMatch(await queue.textContent(), /SEC-43/);
  await review.getByRole("button", { name: "Payment Not Received" }).click();
  await page.getByText("No payments awaiting verification.").waitFor();
  assert.doesNotMatch(await queue.textContent(), /SEC-43/);
  await page.locator("#vendorLogoutBtn").click();
  await logIn(page, customer);
  await clickVisible(page, '[data-go="notificationsScreen"]');
  await page.getByText("Payment could not be verified").waitFor();
  await clickVisible(page, '[data-go="ordersScreen"]');
  await page.getByRole("button", { name: /SEC-43/ }).click();
  await page.getByRole("button", { name: "REQUEST ANOTHER CHECK" }).click();
  await page.getByText("Payment: Submitted — awaiting vendor verification").waitFor();
  await page.locator("#backToOrdersBtn").click();
  await clickVisible(page, '[data-go="profileScreen"]');
  await page.locator("#signOutBtn").click();
  await logIn(page, vendor);
  await review.getByRole("button", { name: "Confirm Payment" }).click();
  await queue.getByText("SEC-43").waitFor();
  assert.equal(await queue.getByText("SEC-43").count(), 1);
  assert.doesNotMatch(await review.textContent(), /SEC-43/);
  assert.deepEqual(state.reviewDecisions, ["failed", "verified"]);
});

test("reassignment hides the old QR but retains its saved order and routes claims to the original payee", async t => {
  const state = fixture();
  state.acceptConfirm = true;
  const page = await run(t, state);
  await logIn(page, customer);
  await prepareFixtureCheckout(page, stall.name);
  const paymentImage = page.locator("#paymentQrImage");
  await paymentImage.waitFor();
  const oldPath = state.publishedQrs.get(stall.id);

  // The fixture models the committed database trigger while checkout remains open.
  state.assignedVendorId = replacementVendor.id;
  state.assignmentStart = "2026-11-15T02:00:00Z";
  state.paymentDetails.delete(stall.id);
  state.publishedQrs.delete(stall.id);
  await page.reload();
  await page.locator("#customerHomeScreen.active").waitFor();
  await clickVisible(page, '[data-go="ordersScreen"]');
  await page.getByRole("button", { name: /SEC-43/ }).click();
  await page.getByRole("button", { name: "RESUME PAYMENT" }).click();
  await page.getByText(/Payment QR unavailable for this saved order/).waitFor();
  assert.equal(await paymentImage.getAttribute("src"), null);
  await page.getByText("Recipient (provided by the stall): Fixture Vendor", { exact: true }).waitFor();
  await page.locator("#paymentPaidBtn").click();
  await page.getByText(/Payment claim recorded. Contact the stall/).waitFor();
  assert.equal(state.committedIds.size, 1);
  assert.equal(state.vendorNotices[0].user_id, vendor.id);
  assert.equal(state.orders.find(order => order.id === 43).payment_qr_path, oldPath);
  await clickVisible(page, '[data-go="customerHomeScreen"]');
  await clickVisible(page, '[data-go="profileScreen"]');
  await page.locator("#signOutBtn").click();
  await logIn(page, vendor);
  await page.locator("#vendorPaymentNotices").getByText("Payment verification requested for SEC-43.").waitFor();
  await page.locator("#vendorLogoutBtn").click();
  await logIn(page, replacementVendor);
  await page.locator("#vendorQrMessage").getByText("Payment QR unavailable", { exact: true }).waitFor();
  await page.locator("#vendorQrFile").setInputFiles({
    name: "replacement.png", mimeType: "image/png", buffer: await fixtureQr(stall.id)
  });
  await page.getByText("Preview ready to save").waitFor();
  await page.locator("#vendorQrProvider").selectOption("Maya");
  await page.locator("#vendorQrRecipient").fill("Replacement Vendor");
  await page.locator("#saveVendorQrBtn").click();
  await page.getByText("Saved payment QR", { exact: true }).waitFor();
  const newPath = state.publishedQrs.get(stall.id);
  assert.notEqual(newPath, oldPath);
  assert.equal(state.uploadedQrs.get(newPath), replacementVendor.id);

  await page.locator("#vendorLogoutBtn").click();
  await logIn(page, customer);
  await prepareFixtureCheckout(page, stall.name);
  await paymentImage.waitFor();
  await page.locator("#paymentPaidBtn").click();
  await page.getByText("Payment submitted — awaiting vendor verification.").waitFor();
  assert.equal(state.orders.find(order => order.id === 44).payment_qr_path, newPath);
  assert.equal(state.vendorNotices.length, 2);
  assert.equal(state.vendorNotices[1].user_id, replacementVendor.id);

  await page.reload();
  await page.locator("#customerHomeScreen.active").waitFor();
  await clickVisible(page, '[data-go="profileScreen"]');
  await page.locator("#signOutBtn").click();
  await logIn(page, replacementVendor);
  await page.locator("#vendorPaymentNotices").getByText("Payment verification requested for SEC-44.").waitFor();
  assert.doesNotMatch(await page.locator("#vendorPaymentNotices").textContent(), /SEC-43/);
  await page.locator("#vendorPayments").getByRole("button", { name: "Confirm Payment" }).click();
  await page.locator("#vendorOrders").getByText("SEC-44").waitFor();
  assert.ok(state.notices.some(notice => notice.order_id === 44 && notice.message === "Payment confirmed"));
});

test("a customer can resume an unpaid order after restart and save its original QR image", async t => {
  const state = fixture();
  const page = await run(t, state);
  await logIn(page, customer);
  await prepareFixtureCheckout(page, stall.name);
  await page.locator("#paymentQrImage").waitFor();
  const saved = state.orders.find(order => order.id === 43);
  assert.equal(saved.payment_status, "pending");
  assert.equal(saved.total_amount, 82.55);
  assert.deepEqual(state.vendorNotices, []);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "canShare", { value: () => false });
  });
  await page.reload();
  await page.locator("#customerHomeScreen.active").waitFor();
  await clickVisible(page, '[data-go="ordersScreen"]');
  await page.getByRole("button", { name: /SEC-43/ }).click();
  await page.getByRole("button", { name: "RESUME PAYMENT" }).click();
  await page.getByText("Saved order: SEC-43").waitFor();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save QR Image" }).click();
  const file = await downloaded;
  assert.equal(file.suggestedFilename(), "SEC-GrabNGo-SEC-43.png");
  assert.equal(readPngQr(await readFile(await file.path())), fixturePaymentPayload(7));
  assert.equal(state.committedIds.size, 1);
  assert.deepEqual(state.vendorNotices, []);
  await page.locator("#paymentPaidBtn").click();
  await page.getByText("Payment submitted — awaiting vendor verification.").waitFor();
  assert.deepEqual(state.submittedIds, [43]);
  assert.equal(state.vendorNotices.length, 1);
});
