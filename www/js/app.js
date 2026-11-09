document.addEventListener("DOMContentLoaded", function () {
  const menus = {
    "Stall A": [{name:"Chicken Rice Meal",price:85},{name:"Pork Rice Meal",price:95},{name:"French Fries",price:45}],
    "Stall B": [{name:"Iced Coffee",price:65},{name:"Milk Tea",price:75},{name:"Chocolate Cake",price:80}],
    "Stall C": [{name:"Ham Sandwich",price:60},{name:"Tuna Sandwich",price:70},{name:"Club Sandwich",price:95}]
  };
  let cart = [];
  let selectedStall = null;
  let orders = [];
  let nextOrderNumber = 1001;
  let activeOrderId = null;
  let checkoutDetails = null;
  let customerEmail = "";
  const $ = id => document.getElementById(id);
  const supabase = window.supabaseClient;
  const money = value => "₱" + value.toFixed(2);
  const cartTotal = () => cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  async function loadNotificationsFromSupabase() {
const container = document.getElementById("notificationsList");
const message = document.getElementById("notificationsMessage");

container.replaceChildren();
message.textContent = "Loading notifications...";

try {
const db = window.supabaseClient;

const { data: userData, error: userError } =
await db.auth.getUser();

if (userError) throw userError;

if (!userData.user) {
message.textContent = "Please log in first.";
return;
}

const { data: notifications, error } = await db
.from("notifications")
.select("id, order_id, message, is_read, created_at")
.eq("user_id", userData.user.id)
.order("created_at", { ascending: false });

if (error) throw error;

if (!notifications || notifications.length === 0) {
message.textContent = "No notifications yet.";
return;
}

message.textContent = "";

notifications.forEach(notification => {
const card = document.createElement("div");
card.className = "stall-card";

const title = document.createElement("strong");
title.textContent = "Order #" + notification.order_id;

const text = document.createElement("p");
text.textContent = notification.message;

const status = document.createElement("small");
status.textContent = notification.is_read
? "Read"
: "Unread";

card.append(title, text, status);

if (!notification.is_read) {
const markReadButton = document.createElement("button");
markReadButton.className = "outline-btn";
markReadButton.textContent = "MARK AS READ";

markReadButton.addEventListener("click", async () => {
markReadButton.disabled = true;

try {
const { data, error } = await db
.from("notifications")
.update({ is_read: true })
.eq("id", notification.id)
.eq("user_id", userData.user.id)
.select("id");

if (error) throw error;

if (!data || data.length === 0) {
throw new Error("Notification was not updated.");
}

await loadNotificationsFromSupabase();

} catch (error) {
alert("Unable to mark as read: " + error.message);
markReadButton.disabled = false;
}
});

card.append(markReadButton);
}

container.append(card);
});

} catch (error) {
console.error("Notifications error:", error);
message.textContent =
"Unable to load notifications: " + error.message;
}
}
async function loadStallQueueCounts() {
const queueElements = {
"Stall A": "queueStallA",
"Stall B": "queueStallB",
"Stall C": "queueStallC"
};

Object.values(queueElements).forEach(id => {
const element = document.getElementById(id);
if (element) element.textContent = "Queue: Loading...";
});

try {
const db = window.supabaseClient;

const { data, error } = await db.rpc(
"get_stall_queue_counts"
);

if (error) throw error;

data.forEach(stall => {
const elementId = queueElements[stall.stall_name];
const element = document.getElementById(elementId);

if (element) {
element.textContent =
"Queue: " + stall.queue_count + " order(s)";
}
});

} catch (error) {
console.error("Queue loading error:", error);

Object.values(queueElements).forEach(id => {
const element = document.getElementById(id);

if (element) {
element.textContent = "Queue unavailable";
}
});
}
}
  async function showScreen(id) {
    const target = $(id);
    if (id === "vendorScreen") {
const userCheck = await window.supabaseClient.auth.getUser();

if (userCheck.error || !userCheck.data.user) {
alert("Please log in first.");
return;
}

const { data: profile, error } = await window.supabaseClient
.from("profiles")
.select("role")
.eq("id", userCheck.data.user.id)
.single();

if (error || profile?.role !== "vendor") {
alert("Access denied. Vendor accounts only.");
return;
}
}
    if (!target) { console.error("Screen not found:", id); return; }
    document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
    target.classList.add("active");
    if (id === "customerHomeScreen") loadStallQueueCounts();
    if (id === "ordersScreen") loadOrdersFromSupabase();
    if (id === "notificationsScreen") loadNotificationsFromSupabase();
    if (id === "vendorScreen") renderVendorOrders();
    if (id === "profileScreen") $("profileEmail").textContent = customerEmail || "Not signed in";
    window.scrollTo(0, 0);
  }
  document.querySelectorAll("[data-go]").forEach(btn => btn.addEventListener("click", () => showScreen(btn.dataset.go)));
  $("getStartedBtn").addEventListener("click", () => showScreen("loginScreen"));
  $("registerLink").addEventListener("click", e => { e.preventDefault(); showScreen("registerScreen"); });
  $("backToLoginBtn").addEventListener("click", () => showScreen("loginScreen"));
  $("registerForm").addEventListener("submit", e => { e.preventDefault(); $("registerMessage").textContent = "Registration is a UI demo; no account was created."; });
  $("loginForm").addEventListener("submit", e => { e.preventDefault(); customerEmail = $("loginEmail").value.trim(); showScreen("customerHomeScreen"); });
  $("signOutBtn").addEventListener("click", () => { customerEmail = ""; $("loginForm").reset(); showScreen("loginScreen"); });
  $("openVendorDemoBtn").addEventListener("click", async () => {
try {
const db = window.supabaseClient;

const { data: userData, error: userError } =
await db.auth.getUser();

if (userError) throw userError;

if (!userData.user) {
alert("Please log in first.");
return;
}

const { data: profile, error: profileError } =
await db
.from("profiles")
.select("role")
.eq("id", userData.user.id)
.single();

if (profileError) throw profileError;

if (profile.role !== "vendor") {
alert("Access denied. Vendor accounts only.");
return;
}

showScreen("vendorScreen");

} catch (error) {
alert("Unable to verify account role: " + error.message);
}
});

  const stallCards = document.querySelectorAll(".stall-card");
  $("stallSearch").addEventListener("input", function () {
    let visible = 0;
    stallCards.forEach(card => { const match = card.textContent.toLowerCase().includes(this.value.trim().toLowerCase()); card.style.display = match ? "flex" : "none"; if (match) visible++; });
    $("stallMessage").textContent = visible ? "" : "No stalls found.";
  });
  stallCards.forEach(card => card.addEventListener("click", () => openStall(card.dataset.stall)));
  async function openStall(stall) {
    if (cart.length && selectedStall && selectedStall !== stall) {
      if (!window.confirm("Your cart contains items from " + selectedStall + ". Clear the cart and switch to " + stall + "?")) return;
      cart = [];
    }
    selectedStall = stall;
    $("selectedStallName").textContent = stall;
    $("menuMessage").textContent = "";
    const container = $("menuItems"); container.replaceChildren();
    const { data: dbItems, error } = await window.supabaseClient
  .from("menu_items")
  .select("id, name, price")
  .eq("stall_id", (
    await window.supabaseClient
      .from("stalls")
      .select("id")
      .eq("name", stall)
      .single()
  ).data?.id)
  .eq("is_available", true);

if (error) {
  $("menuMessage").textContent = "Unable to load menu.";
  console.error(error);
  return;
}

dbItems.forEach(item => {
      const row = document.createElement("div"); row.className = "menu-item";
      const info = document.createElement("div"); info.className = "menu-item-info";
      const name = document.createElement("strong"); name.textContent = item.name;
      const price = document.createElement("small"); price.textContent = money(item.price);
      info.append(name, price);
      const add = document.createElement("button"); add.className = "add-btn"; add.textContent = "ADD";
      add.addEventListener("click", () => {
        const existing = cart.find(x => x.name === item.name);
        if (existing) existing.quantity++;
        else cart.push({
  menu_item_id: item.id,
  stall: stall,
  name: item.name,
  price: Number(item.price),
  quantity: 1
});
        $("menuMessage").textContent = item.name + " added to cart!";
      });
      row.append(info, add); container.append(row);
    });
    showScreen("stallMenuScreen");
  }
  $("menuCartBtn").addEventListener("click", () => { renderCart(); showScreen("cartScreen"); });
  $("cartMenuBtn").addEventListener("click", () => showScreen(selectedStall ? "stallMenuScreen" : "customerHomeScreen"));
  $("backToMenuBtn").addEventListener("click", () => showScreen(selectedStall ? "stallMenuScreen" : "customerHomeScreen"));
  function renderCart() {
    const container = $("cartItems"); container.replaceChildren();
    cart.forEach((item, index) => {
      const row = document.createElement("div"); row.className = "cart-item";
      const info = document.createElement("div"); info.className = "cart-item-info";
      const name = document.createElement("strong"); name.textContent = item.name;
      const price = document.createElement("small"); price.textContent = money(item.price) + " × " + item.quantity;
      info.append(name, price);
      const controls = document.createElement("div"); controls.className = "cart-controls";
      const minus = document.createElement("button"); minus.className = "quantity-btn"; minus.textContent = "−"; minus.setAttribute("aria-label", "Decrease " + item.name);
      minus.addEventListener("click", () => { if (item.quantity > 1) item.quantity--; else cart.splice(index, 1); renderCart(); });
      const quantity = document.createElement("span"); quantity.textContent = item.quantity;
      const plus = document.createElement("button"); plus.className = "quantity-btn"; plus.textContent = "+"; plus.setAttribute("aria-label", "Increase " + item.name);
      plus.addEventListener("click", () => { item.quantity++; renderCart(); });
      const remove = document.createElement("button"); remove.className = "remove-btn"; remove.textContent = "Remove";
      remove.addEventListener("click", () => { cart.splice(index, 1); renderCart(); });
      controls.append(minus, quantity, plus, remove); row.append(info, controls); container.append(row);
    });
    $("cartTotal").textContent = money(cartTotal());
    $("emptyCartMessage").hidden = cart.length !== 0;
    $("checkoutBtn").disabled = cart.length === 0;
  }
  $("checkoutBtn").addEventListener("click", () => { if (!cart.length) return; renderCheckout(); showScreen("checkoutScreen"); });
  $("backToCartBtn").addEventListener("click", () => { renderCart(); showScreen("cartScreen"); });
  function renderCheckout() {
    $("checkoutStall").textContent = "Ordering from: " + selectedStall;
    const container = $("checkoutItems"); container.replaceChildren();
    cart.forEach(item => {
      const row = document.createElement("div"); row.className = "checkout-item";
      const description = document.createElement("span"); description.textContent = item.name + " × " + item.quantity;
      const amount = document.createElement("strong"); amount.textContent = money(item.price * item.quantity);
      row.append(description, amount); container.append(row);
    });
    $("checkoutTotal").textContent = money(cartTotal());
  }
  $("checkoutForm").addEventListener("submit", e => {
    e.preventDefault(); if (!cart.length || !selectedStall) return;
    checkoutDetails = {name:$("pickupName").value.trim(), pickupTime:$("pickupTime").value};
    $("paymentStall").textContent = "Pay to: " + selectedStall;
    $("paymentTotal").textContent = money(cartTotal());
    $("paymentMessage").textContent = "";
    showScreen("paymentScreen");
  });
  $("demoFailedBtn").addEventListener("click", () => { $("paymentMessage").textContent = "Demo payment failed. Order not confirmed or sent to vendor."; });
  $("demoPaidBtn").addEventListener("click", async () => {
if (!cart.length || !selectedStall || !checkoutDetails) return;

const button = $("demoPaidBtn");
button.disabled = true;

try {
const db = window.supabaseClient;

// Find the selected stall in Supabase
const { data: stallData, error: stallError } = await db
.from("stalls")
.select("id")
.eq("name", selectedStall)
.single();

if (stallError) throw stallError;

// Prepare the order items
const items = cart.map(item => ({
menu_item_id: item.menu_item_id,
quantity: item.quantity
}));

if (items.some(item => !item.menu_item_id)) {
throw new Error("An item is missing its database ID.");
}

// Save the order in Supabase
const { data: orderId, error: orderError } = await db.rpc(
"create_customer_order",
{
p_stall_id: stallData.id,
p_items: items,
p_pickup_name: checkoutDetails.name,
p_pickup_time: checkoutDetails.pickupTime
}
);

if (orderError) throw orderError;

// Display the confirmation
const order = {
id: "SEC-" + orderId,
stall: selectedStall,
items: cart.map(item => ({ ...item })),
total: cartTotal(),
name: checkoutDetails.name,
pickupTime: checkoutDetails.pickupTime,
status: "Confirmed",
payment: "Simulated",
createdAt: new Date().toLocaleString()
};

orders.push(order);
activeOrderId = order.id;
cart = [];
checkoutDetails = null;

$("checkoutForm").reset();
renderConfirmation(order);
showScreen("confirmationScreen");

} catch (error) {
console.error("Order saving failed:", error);
$("paymentMessage").textContent =
"Unable to save order: " + (error.message || "Unknown error");
} finally {
button.disabled = false;
}
});
  function addDetailLine(container, label, value) {
    const p = document.createElement("p");
    const strong = document.createElement("strong"); strong.textContent = label + ": ";
    p.append(strong, document.createTextNode(String(value))); container.append(p);
  }
  function renderConfirmation(order) {
    const box = $("confirmationDetails"); box.replaceChildren();
    addDetailLine(box,"Order Number",order.id); addDetailLine(box,"Stall",order.stall);
    addDetailLine(box,"Customer",order.name); addDetailLine(box,"Pickup Time",order.pickupTime);
    addDetailLine(box,"Total",money(order.total)); addDetailLine(box,"Status",order.status);
    addDetailLine(box,"Payment","SIMULATED — not a real transaction");
  }



  async function loadOrdersFromSupabase() {
const container = $("ordersList");
container.replaceChildren();

const loading = document.createElement("p");
loading.className = "note";
loading.textContent = "Loading your orders...";
container.append(loading);

try {
const db = window.supabaseClient;

const { data: userData, error: userError } =
await db.auth.getUser();

if (userError) throw userError;

if (!userData.user) {
throw new Error("Please log in to view your orders.");
}

const { data, error } = await db
.from("orders")
.select(`
id,
customer_id,
total_amount,
payment_status,
order_status,
pickup_name,
pickup_time,
created_at,
stalls(name),
order_items(
quantity,
unit_price,
menu_items(name)
)
`)
.eq("customer_id", userData.user.id)
.order("id", { ascending: false });

if (error) throw error;

orders.length = 0;

data.forEach(record => {
orders.push({
id: "SEC-" + record.id,
stall: record.stalls?.name || "Unknown Stall",
name: record.pickup_name,
pickupTime: record.pickup_time,
total: Number(record.total_amount),
status: record.order_status,
payment: record.payment_status,
createdAt: record.created_at
? new Date(record.created_at).toLocaleString()
: "",
items: (record.order_items || []).map(item => ({
name: item.menu_items?.name || "Menu Item",
price: Number(item.unit_price),
quantity: item.quantity
}))
});
});

renderOrders();

} catch (error) {
console.error("Unable to load orders:", error);

container.replaceChildren();

const message = document.createElement("p");
message.className = "note";
message.textContent =
"Unable to load orders: " + error.message;

container.append(message);
}
}
  async function renderOrders() {
const container = $("ordersList");
container.replaceChildren();

const message = document.createElement("p");
message.className = "note";
message.textContent = "Loading your orders...";
container.append(message);

try {
const { data: authData, error: authError } =
await window.supabaseClient.auth.getUser();

if (authError) throw authError;

if (!authData.user) {
message.textContent = "Please log in to view your orders.";
return;
}

const { data, error } = await window.supabaseClient
.from("orders")
.select(`
id,
stall_id,
order_status,
total_amount,
created_at,
stalls(name)
`)
.eq("customer_id", authData.user.id)
.order("id", { ascending: false });

if (error) throw error;

container.replaceChildren();

if (!data || data.length === 0) {
message.textContent = "No orders found for your account.";
container.append(message);
return;
}

data.forEach(order => {
const button = document.createElement("button");
button.className = "order-card";

const title = document.createElement("strong");
title.textContent =
"Order #" + order.id + " — " +
(order.stalls?.name || "Stall " + order.stall_id);

const status = document.createElement("span");
status.className = "status";
status.textContent = "Status: " + order.order_status;

const amount = document.createElement("small");
amount.textContent =
money(Number(order.total_amount)) +
" • " +
(order.created_at
? new Date(order.created_at).toLocaleString()
: "");

button.append(title, status, amount);

button.addEventListener("click", () => {
  activeOrderId = order.id;
  renderOrderDetail(order);
  showScreen("orderDetailScreen");
});

container.append(button);
});

} catch (error) {
console.error("Unable to load customer orders:", error);
message.textContent =
"Unable to load orders: " + error.message;
container.replaceChildren();
container.append(message);
}
}
  async function renderOrderDetail(order) {
    alert("Order Details function is running!");
const box = $("orderDetailContent");
console.log("ORDER PASSED TO DETAILS:", order);
box.replaceChildren();

const db = window.supabaseClient;

if (!db) {
box.textContent = "Supabase connection unavailable.";
return;
}

const { data: currentOrder, error } = await db
.from("orders")
.select(`
id,
stall_id,
customer_id,
order_status,
payment_status,
total_amount,
stalls(name)
`)
.eq("id", order.id)
.single();

if (error || !currentOrder) {
box.textContent = "Unable to load order details.";
console.error(error);
return;
}

addDetailLine(box, "Order Number", currentOrder.id);
addDetailLine(box, "Stall", currentOrder.stalls?.name || "Unknown");
addDetailLine(box, "Status", currentOrder.order_status);
addDetailLine(box, "Total", money(currentOrder.total_amount));
addDetailLine(box, "Payment Status", currentOrder.payment_status);

const { data: items, error: itemsError } = await db
.from("order_items")
.select("quantity, unit_price, menu_items(name)")
.eq("order_id", currentOrder.id);

if (itemsError) {
console.error(itemsError);
addDetailLine(box, "Items", "Unable to load items");
return;
}

(items || []).forEach(item => {
addDetailLine(
box,
item.menu_items?.name || "Item",
item.quantity + " × " + money(item.unit_price)
);
});
}
  $("vendorStall").addEventListener("change", renderVendorOrders);
  async function renderVendorOrders() {
const stall = $("vendorStall").value;
const container = $("vendorOrders");
container.replaceChildren();

const message = document.createElement("p");
message.className = "note";
message.textContent = "Loading orders...";
container.append(message);

try {
const db = window.supabaseClient;

const { data: stalls, error: stallError } = await db
.from("stalls")
.select("id, name")
.eq("name", stall)
.limit(1);

if (stallError) throw stallError;

if (!stalls || stalls.length === 0) {
message.textContent = "Stall not found.";
return;
}

const stallId = stalls[0].id;

const { data: orders, error: ordersError } = await db
.from("orders")
.select("id, stall_id, order_status, payment_status, total_amount, pickup_name, pickup_time")
.eq("stall_id", stallId)
.order("id", { ascending: false });

if (ordersError) throw ordersError;

container.replaceChildren();

if (!orders || orders.length === 0) {
message.textContent = "No orders for " + stall + ".";
container.append(message);
return;
}

for (const order of orders) {
const card = document.createElement("div");
card.className = "detail-panel";

addDetailLine(card, "Order", order.id);
addDetailLine(card, "Customer", order.pickup_name || "Customer");
addDetailLine(card, "Pickup", order.pickup_time || "Not specified");
addDetailLine(card, "Status", order.order_status);
addDetailLine(card, "Payment", order.payment_status);

const { data: items, error: itemsError } = await db
.from("order_items")
.select("quantity, unit_price, menu_items(name)")
.eq("order_id", order.id);

if (itemsError) throw itemsError;

(items || []).forEach(item => {
addDetailLine(
card,
item.menu_items?.name || "Menu item",
item.quantity + " × " + money(item.unit_price)
);
});

addDetailLine(card, "Total", money(order.total_amount));

const next = {
confirmed: "preparing",
preparing: "ready",
ready: "completed"
}[order.order_status?.toLowerCase()];

if (next) {
const actions = document.createElement("div");
actions.className = "vendor-actions";

const button = document.createElement("button");
button.textContent = "MARK " + next.toUpperCase();

button.addEventListener("click", async () => {
button.disabled = true;

const { error } = await db
.from("orders")
.update({ order_status: next })
.eq("id", order.id)
.eq("stall_id", stallId);

if (error) {
alert("Unable to update order: " + error.message);
button.disabled = false;
return;
}

await renderVendorOrders();
});

actions.append(button);
card.append(actions);
}

container.append(card);
}
} catch (error) {
container.replaceChildren();
const p = document.createElement("p");
p.className = "note";
p.textContent = "Unable to load vendor orders: " + error.message;
container.append(p);
console.error("Vendor orders error:", error);
}
}
});
