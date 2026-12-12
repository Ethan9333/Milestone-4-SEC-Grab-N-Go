document.addEventListener("DOMContentLoaded", function () {
  let cart = [];
  let selectedStall = null;
  let selectedStallId = null;
  let activeOrderId = null;
  let ordersRequestId = 0;
  let orderDetailRequestId = 0;
  let notificationRequestId = 0;
  let navigationRequestId = 0;
  let vendorOrdersRequestId = 0;
  let menuRequestId = 0;
  let sessionVersion = 0;
  let paymentView = null;
  let vendorQrState;
  let customerEmail = "";
  let profileRequestId = 0;



  const $ = id => document.getElementById(id);
  const supabase = window.supabaseClient;
  const qrStorage = supabase?.storage.from("stall-payment-qr");
  const customerNav = $("customerNav");
  const customerTabs = Array.from(customerNav.querySelectorAll("[data-go]"));
  const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
  const orderDate = new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila"
  });

  function amountInCents(value) {
    if ((typeof value !== "number" && typeof value !== "string") ||
        (typeof value === "string" && !value.trim())) return null;
    const cents = Math.round(Number(value) * 100);
    return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
  }

  function money(value) {
    const cents = amountInCents(value);
    return cents === null ? "Unavailable" : currency.format(cents / 100);
  }

  function orderNumber(id) {
    return "SEC-" + id;
  }

  function orderStatus(value) {
    switch (String(value ?? "").trim().toLowerCase()) {
      case "pending_payment": return "Pending payment verification";
      case "confirmed": return "Confirmed";
      case "preparing": return "Preparing";
      case "ready": return "Ready for pickup";
      case "completed": return "Completed";
      case "cancelled":
      case "canceled": return "Cancelled";
      default: return "Status unavailable";
    }
  }

  function paymentLabel(order) {
    switch (order.payment_status) {
      case "submitted": return order.order_status === "pending_payment"
        ? "Submitted — awaiting vendor verification" : "Submitted";
      case "verified": return "Vendor confirmed payment";
      case "failed": return "Payment not received";
      case "pending": return "Awaiting payment";
      case "paid":
      case "simulated":
      case "success":
      case "simulated_paid":
      case "simulated_success": return "Previous payment simulation — Success";
      case "simulated_failed": return "Previous payment simulation — Failed";
      case "unpaid": return "Unpaid";
      default: return "Payment status unavailable";
    }
  }

  function providerLabel(provider) {
    return provider.startsWith("Bank: ") ? provider.slice(6) : provider;
  }

  function setQrImage(id, source) {
    const image = $(id);
    image.hidden = !source;
    if (source) image.src = source;
    else image.removeAttribute("src");
  }

  async function readPaymentQr(path, stallId) {
    if (typeof path !== "string" || path.split("/")[0] !== String(stallId)) {
      throw new Error("Payment QR unavailable");
    }
    const { data, error } = await qrStorage.download(path, {}, { cache: "no-store" });
    if (error) throw error;
    return window.inspectPaymentQr(data);
  }

  function placedAt(value) {
    const date = new Date(value || "");
    return Number.isNaN(date.getTime())
      ? "Unavailable"
      : orderDate.format(date) + " (Philippine time)";
  }

  function pickupTimeLabel(value) {
    const time = String(value ?? "").trim();
    const match = /^(\d{2}):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(time);
    if (!match || Number(match[1]) > 23) return time || "Not specified";
    const hour = Number(match[1]);
    return (hour % 12 || 12) + ":" + match[2] + (hour < 12 ? " AM" : " PM");
  }

  function stallLabel(order) {
    return order.payment_stall_name || order.stalls?.name || (order.stall_id == null ? "Unknown stall" : "Stall " + order.stall_id);
  }
  const cartTotal = () => cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  async function loadProfileEmail() {
  const requestId = ++profileRequestId;

  $("profileEmail").textContent = "Loading...";

  try {
    const { data, error } = await supabase.auth.getUser();

    if (requestId !== profileRequestId) return;
    if (error) throw error;

    customerEmail = data?.user?.email || "";

    $("profileEmail").textContent =
      customerEmail || "Not signed in";

  } catch (error) {
    if (requestId !== profileRequestId) return;

    console.error("Profile loading error:", error);

    customerEmail = "";

    $("profileEmail").textContent =
      "Unable to load profile. Please try again.";
  }
}
  async function loadNotificationsFromSupabase() {
    const requestId = ++notificationRequestId;
    const container = $("notificationsList");
    const message = $("notificationsMessage");
    const isCurrent = () => requestId === notificationRequestId &&
      $("notificationsScreen").classList.contains("active");

    container.replaceChildren();
    message.textContent = "Loading notifications...";

    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (!isCurrent()) return;
      if (authError) throw authError;
      const user = authData?.user;
      if (!user) {
        message.textContent = "Please sign in to view notifications.";
        return;
      }

      const { data: notifications, error } = await supabase
        .from("notifications")
        .select("id, order_id, message, is_read, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (!isCurrent()) return;
      if (error) throw error;
      message.textContent = notifications?.length ? "" : "No notifications yet.";

      for (const notification of notifications || []) {
        const card = document.createElement("div");
        card.className = "stall-card";

        const title = document.createElement("strong");
        title.textContent = notification.order_id == null
          ? "Notification" : orderNumber(notification.order_id);
        const text = document.createElement("p");
        text.textContent = notification.message;
        const status = document.createElement("small");
        status.textContent = notification.is_read ? "Read" : "Unread";
        card.append(title, text, status);

        if (!notification.is_read) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "outline-btn";
          button.textContent = "MARK AS READ";
          button.addEventListener("click", async () => {
            if (!isCurrent()) return;
            button.disabled = true;
            message.textContent = "";

            try {
              const { data, error } = await supabase
                .from("notifications")
                .update({ is_read: true })
                .eq("id", notification.id)
                .eq("user_id", user.id)
                .select("id");

              if (!isCurrent()) return;
              if (error || !data?.length) throw new Error("Notification was not updated.");
              status.textContent = "Read";
              button.remove();
            } catch (error) {
              if (!isCurrent()) return;
              message.textContent = "Unable to mark this notification as read. Please try again.";
              button.disabled = false;
            }
          });
          card.append(button);
        }
        container.append(card);
      }
    } catch (error) {
      if (isCurrent()) message.textContent = "Unable to load notifications. Please try again.";
    }
  }

  // Queue counts use the stall names returned by the existing Supabase RPC.
  // No hard-coded Stall A/B/C element IDs are required.
  async function loadStallQueueCounts(requestId) {
    const cards = Array.from(
      $("customerStallList").querySelectorAll(".stall-card[data-stall-id]")
    );

    try {
      const { data, error } = await supabase.rpc("get_stall_queue_counts");
      if (error) throw error;
      if (requestId !== stallListRequest) return;

      const counts = new Map(
        (data || []).map(item => [item.stall_name, item.queue_count])
      );

      cards.forEach(card => {
        const label = card.querySelector(".queue-count");
        if (!label) return;
        const count = counts.get(card.dataset.stall);
        label.textContent = count == null
          ? "Queue: Unavailable"
          : "Queue: " + count + " order(s)";
      });
    } catch (error) {
      if (requestId !== stallListRequest) return;
      console.error("Queue loading error:", error);
      cards.forEach(card => {
        const label = card.querySelector(".queue-count");
        if (label) label.textContent = "Queue unavailable";
      });
    }
  }
  function showScreen(id, { focusOrderId } = {}) {
    const target = $(id);
    if (!target) return;
    const vendorScreen = id === "vendorScreen";
    const vendorAccount = document.body.dataset.accountRole === "vendor";
    if (vendorScreen !== vendorAccount) return;

    const navigationId = ++navigationRequestId;
    if (id !== "paymentScreen") {
      paymentView = null;
      setQrImage("paymentQrImage", null);
      $("paymentPaidBtn").disabled = true;
      $("savePaymentQrBtn").hidden = true;
      $("startNewPaymentBtn").hidden = true;
    }
    const navItem = customerTabs.find(tab => tab.dataset.go === id);
    const navHadFocus = customerNav.contains(document.activeElement);
    if (id !== "orderDetailScreen") {
      orderDetailRequestId++;
      activeOrderId = null;
      document.removeEventListener("backbutton", backToOrders);
    }
    document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
    target.classList.add("active");
    window.scrollTo(0, 0);
    if (navItem) {
      if (customerNav.parentElement !== target) target.append(customerNav);
      for (const tab of customerTabs) {
        tab.classList.toggle("selected", tab === navItem);
        if (tab === navItem) tab.setAttribute("aria-current", "page");
        else tab.removeAttribute("aria-current");
      }
      if (navHadFocus) navItem.focus({ preventScroll: true });
    }
    if (id === "customerHomeScreen") loadStallDirectory();
    if (id === "ordersScreen") loadOrdersFromSupabase(focusOrderId);
    if (id === "notificationsScreen") loadNotificationsFromSupabase();
    if (vendorScreen) loadVendorDashboard(navigationId);
    if (id === "profileScreen") loadProfileEmail();
  }

  window.addEventListener("secgrabngo:navigate", event => showScreen(event.detail));

  window.addEventListener("secgrabngo:signed-out", () => {
    profileRequestId++;
    ordersRequestId++;
    orderDetailRequestId++;
    notificationRequestId++;
    navigationRequestId++;
    vendorOrdersRequestId++;
    menuRequestId++;
    sessionVersion++;
    stallListRequest++;
    document.removeEventListener("backbutton", backToOrders);

    customerEmail = "";
    cart = [];
    selectedStall = null;
    selectedStallId = null;
    activeOrderId = null;
    paymentView = null;
    resetVendorQr();

    $("profileEmail").textContent = "Not signed in";
    $("selectedStallName").textContent = "Stall Menu";
    $("orderDetailMessage").textContent = "";
    $("ordersMessage").textContent = "";
    $("notificationsMessage").textContent = "";
    $("vendorOrdersMessage").textContent = "";
    $("vendorStall").replaceChildren();
    $("vendorStall").disabled = true;
    $("refreshVendorOrdersBtn").disabled = true;

    $("customerStallList").replaceChildren();
    $("menuItems").replaceChildren();
    $("ordersList").replaceChildren();
    $("orderDetailContent").replaceChildren();
    $("notificationsList").replaceChildren();
    $("vendorOrders").replaceChildren();
    $("vendorPayments").replaceChildren();
    $("vendorPaymentNotices").replaceChildren();
    $("vendorPaymentsMessage").textContent = "";
    $("confirmationDetails").replaceChildren();

    $("checkoutForm").reset();
    $("paymentMessage").textContent = "";
    $("backToCheckoutBtn").disabled = false;

    $("stallSearch").value = "";
    $("stallSearch").dispatchEvent(new Event("input"));

    renderCart();
  });

  document.querySelectorAll("[data-go]").forEach(btn => btn.addEventListener("click", () => showScreen(btn.dataset.go)));
  $("getStartedBtn").addEventListener("click", () => showScreen("loginScreen"));
  $("registerLink").addEventListener("click", e => { e.preventDefault(); showScreen("registerScreen"); });
  $("backToLoginBtn").addEventListener("click", () => showScreen("loginScreen"));

  // CUSTOMER STALL DIRECTORY — load registered stalls, descriptions,
  // and availability from Supabase instead of hard-coded HTML cards.
  const customerHome = $("customerHomeScreen");
  const customerStallList = $("customerStallList");
  let stallListRequest = 0;

  function filterCustomerStalls() {
    const query = $("stallSearch").value.trim().toLowerCase();
    const cards = customerStallList.querySelectorAll(
      ".stall-card[data-stall-id]"
    );
    let visible = 0;

    cards.forEach(card => {
      const match = card.dataset.searchText.includes(query);
      card.style.display = match ? "flex" : "none";
      if (match) visible++;
    });

    $("stallMessage").textContent = cards.length && !visible
      ? "No stalls found."
      : "";
  }

  async function loadStallDirectory() {
    const requestId = ++stallListRequest;
    customerStallList.replaceChildren();
    $("stallMessage").textContent = "Loading registered stalls...";

    try {
      const { data, error } = await supabase
        .from("stalls")
        .select("id, name, description, is_open")
        .order("id", { ascending: true });

      if (error) throw error;
      if (requestId !== stallListRequest ||
          !customerHome.classList.contains("active")) return;

      customerStallList.replaceChildren();
      const stalls = data || [];

      if (stalls.length === 0) {
        $("stallMessage").textContent = "No registered stalls found.";
        return;
      }

      const fragment = document.createDocumentFragment();

      stalls.forEach(stall => {
        const isOpen = stall.is_open === true;
        const name = stall.name || "Unnamed Stall";

        const card = document.createElement("button");
        card.type = "button";
        card.className = "stall-card";
        card.dataset.stallId = String(stall.id);
        card.dataset.stall = name;
        card.dataset.searchText = (
          name + " " + (stall.description || "")
        ).toLowerCase();
        card.disabled = !isOpen;
        card.style.opacity = isOpen ? "1" : "0.65";

        const title = document.createElement("strong");
        title.textContent = name;

        const description = document.createElement("small");
        description.textContent = stall.description || "No description yet";

        const queue = document.createElement("small");
        queue.className = "queue-count";
        queue.textContent = "Queue: Loading...";

        const status = document.createElement("small");
        status.className = "stall-status";
        status.textContent = "Status: " + (isOpen ? "OPEN" : "CLOSED");

        card.append(title, description, queue, status);
        card.addEventListener("click", () => openStall(stall.id, name));
        fragment.appendChild(card);
      });

      customerStallList.appendChild(fragment);
      filterCustomerStalls();
      loadStallQueueCounts(requestId);

    } catch (error) {
      if (requestId !== stallListRequest) return;
      console.error("Unable to load stall directory:", error);
      customerStallList.replaceChildren();
      $("stallMessage").textContent =
        "Unable to load stalls from Supabase. Please try again.";
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && customerHome.classList.contains("active")) {
      loadStallDirectory();
    }
  });

  $("stallSearch").addEventListener("input", filterCustomerStalls);

  async function openStall(stallId, stallName) {
    const requestId = ++menuRequestId;
    const navigationId = navigationRequestId;
    const isCurrent = () => requestId === menuRequestId &&
      navigationId === navigationRequestId && customerHome.classList.contains("active");

    try {
      const { data: stallData, error: stallError } = await supabase
        .from("stalls")
        .select("id, is_open")
        .eq("id", stallId)
        .single();

      if (!isCurrent()) return;
      if (stallError) throw stallError;
      if (stallData?.is_open !== true) {
        await loadStallDirectory();
        if (isCurrent()) {
          $("stallMessage").textContent =
            "This stall is currently closed. Please choose another stall.";
        }
        return;
      }

      const { data: dbItems, error: menuError } = await supabase
        .from("menu_items")
        .select("id, name, price")
        .eq("stall_id", stallData.id)
        .eq("is_available", true);

      if (!isCurrent()) return;
      if (menuError) throw menuError;

      if (cart.length && selectedStallId != null &&
          String(selectedStallId) !== String(stallId)) {
        if (!window.confirm(
          "Your cart contains items from " + selectedStall +
          ". Clear the cart and switch to " + stallName + "?"
        )) return;
        cart = [];
      }

      selectedStall = stallName;
      selectedStallId = stallData.id;
      $("selectedStallName").textContent = stallName;
      $("menuMessage").textContent = "";
      const container = $("menuItems");
      container.replaceChildren();

      (dbItems || []).forEach(item => {
        const row = document.createElement("div"); row.className = "menu-item";
        const info = document.createElement("div"); info.className = "menu-item-info";
        const name = document.createElement("strong"); name.textContent = item.name;
        const price = document.createElement("small"); price.textContent = money(Number(item.price));
        info.append(name, price);
        const add = document.createElement("button"); add.className = "add-btn"; add.textContent = "ADD";
        add.addEventListener("click", () => {
          const existing = cart.find(x => x.menu_item_id === item.id);
          if (existing) existing.quantity++;
          else cart.push({
            menu_item_id: item.id,
            stall_id: stallData.id,
            stall: stallName,
            name: item.name,
            price: Number(item.price),
            quantity: 1
          });
          $("menuMessage").textContent = item.name + " added to cart!";
        });
        row.append(info, add);
        container.append(row);
      });

      if (!dbItems || dbItems.length === 0) {
        $("menuMessage").textContent =
          "This stall has no available menu items yet.";
      }
      showScreen("stallMenuScreen");
    } catch (error) {
      if (isCurrent()) {
        $("stallMessage").textContent =
          "Unable to check the stall or load its menu. Please try again.";
      }
    }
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
  $("checkoutForm").addEventListener("submit", async e => {
  e.preventDefault();

  const message = $("checkoutMessage");
  message.textContent = "";

  if (!cart.length || !selectedStall) {
    message.textContent =
      "Your cart is empty. Please add items before checkout.";
    return;
  }

  const invalidItem = cart.some(item =>
    !item.menu_item_id ||
    item.stall !== selectedStall ||
    String(item.stall_id) !== String(selectedStallId) ||
    !Number.isInteger(item.quantity) ||
    item.quantity <= 0 ||
    !Number.isFinite(item.price) ||
    item.price <= 0
  );

  if (invalidItem || !Number.isFinite(cartTotal())) {
    message.textContent =
      "Your cart contains invalid items. Please review your cart.";
    return;
  }

  const name = $("pickupName").value.trim();
  const pickupTime = $("pickupTime").value;

  // Validate customer name
  const validName = /^[\p{L}][\p{L}\p{M} .'\u2019-]*$/u.test(name);

  if (!validName) {
    message.textContent = "Please enter a valid pickup name using letters and name punctuation.";
    $("pickupName").focus();
    return;
  }

  if (!pickupTime) {
  message.textContent = "Please select a pickup time.";
  $("pickupTime").focus();
  return;
}

const now = new Date();

const [hours, minutes] = pickupTime.split(":").map(Number);

const selectedPickup = new Date(
  now.getFullYear(),
  now.getMonth(),
  now.getDate(),
  hours,
  minutes
);

if (
  Number.isNaN(selectedPickup.getTime()) ||
  selectedPickup <= now
) {
  message.textContent =
    "Please select a valid future pickup time.";

  $("pickupTime").focus();
  return;
}






  const next = e.currentTarget.querySelector("button[type=submit]");
  if (next.disabled) return;
  const navigation = navigationRequestId;
  const session = sessionVersion;
  const isCurrent = () => navigation === navigationRequestId && session === sessionVersion;
  const stallId = selectedStallId;
  const cartLines = cart.map(item => ({ ...item }));
  const items = cartLines.map(({ menu_item_id, quantity }) => ({ menu_item_id, quantity }));
  const signature = JSON.stringify({ stallId, items, pickupName: name, pickupTime });
  let storageKey;
  let pendingRequest;

  next.disabled = true;
  message.textContent = "Saving your unpaid order…";
  try {
    const { data, error: authError } = await supabase.auth.getUser();
    if (authError || !data?.user) throw new Error("Please sign in again.");
    if (!isCurrent()) return;
    storageKey = pendingPaymentStorageKey(data.user.id);
    pendingRequest = readPendingOrders(storageKey).find(entry => entry?.signature === signature);
    if (!pendingRequest?.path) {
      const { data: stall, error } = await fetchPaymentStall(stallId);
      if (error) throw error;
      if (!stall?.is_open) throw new Error("This stall is currently closed. Please choose another stall.");
      if (!stall.payment_qr_path || !stall.payment_qr_provider || !stall.payment_qr_recipient_name) {
        throw new Error("Payment QR unavailable");
      }
      const { data: currentItems, error: menuError } = await supabase.from("menu_items")
        .select("id, price").eq("stall_id", stallId).eq("is_available", true)
        .in("id", items.map(item => item.menu_item_id));
      if (menuError) throw new Error("Unable to check current prices. Please try again.");
      const prices = new Map((currentItems || []).map(item => [String(item.id), amountInCents(item.price)]));
      if (cartLines.some(item => prices.get(String(item.menu_item_id)) !== amountInCents(item.price))) {
        throw new Error("Menu availability or pricing changed. Review the menu and add your items again.");
      }
      const total = cartLines.reduce((sum, item) => sum + prices.get(String(item.menu_item_id)) * item.quantity, 0) / 100;
      if (!Number.isFinite(total) || total <= 0) throw new Error("Unable to calculate the amount due.");
      if (!isCurrent()) return;

      // Check again after the network reads in case another checkout already saved a request.
      const pendingOrders = readPendingOrders(storageKey);
      const saved = pendingOrders.find(entry => entry?.signature === signature);
      pendingRequest = saved?.path ? saved : { id: saved?.id ?? generateOrderRequestId(), signature, path: stall.payment_qr_path, total };
      localStorage.setItem(storageKey, JSON.stringify([
        ...pendingOrders.filter(entry => entry?.signature !== signature), pendingRequest
      ]));
    }

    const { data: order, error } = await supabase.rpc("create_customer_order", {
      p_stall_id: stallId, p_items: items, p_pickup_name: name, p_pickup_time: pickupTime,
      p_client_request_id: pendingRequest.id, p_qr_path: pendingRequest.path, p_expected_total: pendingRequest.total
    });
    if (error) throw error;
    if (order?.id == null) throw new Error("Order number missing from the response.");
    if (!isCurrent()) return;
    if (!isUnpaidPaymentOrder(order)) {
      clearPendingPayment(storageKey, pendingRequest.id);
      openOrderDetail(order.id);
      return;
    }
    openSavedPayment(order, storageKey, "checkoutScreen");
  } catch (error) {
    if (!isCurrent()) return;
    const detail = String(error?.message || "");
    if (/stall is currently closed|payment QR unavailable|order total changed|item unavailable/i.test(detail) && error.code === "P0001") {
      if (pendingRequest) clearPendingPayment(storageKey, pendingRequest.id);
    }
    message.textContent = /current prices|amount due|pricing changed|stall is currently closed|payment QR unavailable|order total changed|item unavailable|sign in again/i.test(detail)
      ? detail : "Unable to confirm whether your unpaid order was saved. Check My Orders or retry this checkout.";
  } finally {
    next.disabled = false;
  }
});
$("checkoutForm").addEventListener("input", () => {
  $("checkoutMessage").textContent = "";
});

  function generateOrderRequestId() {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20)
  ].join("-");
}
  
function readPendingOrders(storageKey) {
  const pending = JSON.parse(localStorage.getItem(storageKey) || "[]");
  if (!Array.isArray(pending)) throw new Error("Invalid pending order data.");
  return pending;
}

function pendingPaymentStorageKey(userId) {
  return "secgrabngo:pending-orders:" + userId;
}

function isUnpaidPaymentOrder(order) {
  return order.order_status === "pending_payment" && order.payment_status === "pending" && !!order.payment_qr_path;
}

function reportedPaymentKey(view) {
  return view.storageKey + ":reported:" + view.order.id;
}

function fetchPaymentStall(stallId) {
  return supabase.from("stalls")
    .select("id, is_open, vendor_id, payment_qr_assignment_started_at, payment_qr_path, payment_qr_provider, payment_qr_recipient_name")
    .eq("id", stallId).single();
}

async function openSavedPayment(order, storageKey, backScreen) {
  const view = { order, storageKey, backScreen, source: null, unavailable: false };
  paymentView = view;
  $("paymentOrderNumber").textContent = "Saved order: " + orderNumber(order.id);
  $("paymentStall").textContent = "Stall: " + stallLabel(order);
  $("paymentProvider").textContent = "Provider: " + providerLabel(order.payment_qr_provider);
  $("paymentRecipient").textContent = "Recipient (provided by the stall): " + order.payment_qr_recipient_name;
  $("paymentTotal").textContent = money(order.total_amount);
  $("paymentQrFormat").textContent = "";
  $("paymentMessage").textContent = "Loading the QR saved for this order…";
  setQrImage("paymentQrImage", null);
  $("savePaymentQrBtn").hidden = true;
  $("startNewPaymentBtn").hidden = true;
  $("backToCheckoutBtn").textContent = backScreen === "checkoutScreen" ? "← Back to Checkout" : "← Back to Order Details";
  $("backToCheckoutBtn").disabled = false;
  $("paymentPaidBtn").disabled = false;
  showScreen("paymentScreen");

  try {
    if (localStorage.getItem(reportedPaymentKey(view))) {
      $("paymentMessage").textContent =
        "You previously tapped Paid on this device. Retry the claim for this order without sending another payment.";
      return;
    }
    const { data: stall, error } = await fetchPaymentStall(order.stall_id);
    if (error) throw error;
    if (!stall?.is_open || stall.payment_qr_path !== order.payment_qr_path || !samePaymentAssignment(order, stall)) {
      throw new Error("Payment QR unavailable");
    }
    const { source, format } = await readPaymentQr(order.payment_qr_path, order.stall_id);
    if (paymentView !== view || view.submitting) return;
    view.source = source;
    $("paymentMessage").textContent = "";
    $("paymentQrFormat").textContent = format;
    setQrImage("paymentQrImage", source);
    $("savePaymentQrBtn").hidden = false;
  } catch {
    if (paymentView !== view || view.submitting) return;
    view.unavailable = true;
    $("paymentMessage").textContent =
      "Payment QR unavailable for this saved order. If you already sent money, select Paid on this order. Do not pay again.";
    $("startNewPaymentBtn").hidden = false;
  }
}

$("backToCheckoutBtn").addEventListener("click", () => {
  if (!paymentView) return;
  if (paymentView.backScreen === "checkoutScreen") showScreen("checkoutScreen");
  else openOrderDetail(paymentView.order.id);
});

$("startNewPaymentBtn").addEventListener("click", () => {
  const view = paymentView;
  if (!view?.unavailable || view.submitting ||
      !window.confirm("Start a new checkout only if you have not sent money for this order. Keep the unpaid order in My Orders?")) return;
  clearPendingPayment(view.storageKey, view.order.client_request_id);
  if (view.backScreen === "checkoutScreen") showScreen("checkoutScreen");
  else showScreen("customerHomeScreen");
});

$("savePaymentQrBtn").addEventListener("click", async () => {
  const view = paymentView;
  if (!view?.source || view.submitting) return;
  const fileName = "SEC-GrabNGo-" + orderNumber(view.order.id) + ".png";
  const base64 = view.source.split(",")[1];
  const bytes = Uint8Array.from(atob(base64), value => value.charCodeAt(0));
  const file = new File([bytes], fileName, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error.name === "AbortError" || paymentView !== view) return;
    }
  }
  const link = document.createElement("a");
  link.href = view.source;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
});

$("paymentPaidBtn").addEventListener("click", async () => {
  const view = paymentView;
  const button = $("paymentPaidBtn");
  if (!view || view.submitting || button.disabled) return;
  const message = $("paymentMessage");
  const back = $("backToCheckoutBtn");
  view.submitting = true;
  button.disabled = true;
  back.disabled = true;
  $("savePaymentQrBtn").hidden = true;
  $("startNewPaymentBtn").hidden = true;
  setQrImage("paymentQrImage", null);
  $("paymentQrFormat").textContent = "";
  message.textContent = "Submitting your payment claim…";

  try {
    localStorage.setItem(reportedPaymentKey(view), "1");
  } catch {
    // An unavailable browser cache must not block submission of a saved order.
  }
  try {
    const { data: result, error } = await supabase.rpc("submit_qr_payment", { p_order_id: view.order.id });
    if (error) throw error;
    if (result?.id == null) throw new Error("Order number missing from the response.");
    if (paymentView !== view) return;
    clearPendingPayment(view.storageKey, view.order.client_request_id);
    try {
      localStorage.removeItem(reportedPaymentKey(view));
    } catch {
      // The database already recorded the claim.
    }

    if (view.backScreen === "checkoutScreen") {
      cart = [];
      $("checkoutForm").reset();
    }
    renderConfirmation({ ...view.order, ...result });
    showScreen("confirmationScreen");
  } catch {
    if (paymentView !== view) return;
    message.textContent = "Unable to confirm whether your claim was submitted. Check this order in My Orders or retry Paid without sending another payment.";
  } finally {
    if (paymentView === view) {
      view.submitting = false;
      back.disabled = false;
      button.disabled = false;
    }
  }
});

function clearPendingPayment(storageKey, id) {
  try {
    const remaining = readPendingOrders(storageKey).filter(entry => entry?.id !== id);
    localStorage.setItem(storageKey, JSON.stringify(remaining));
  } catch {
    console.warn("Unable to clear the saved order from retry storage.");
  }
}

  function addDetailLine(container, label, value) {
    const p = document.createElement("p");
    const strong = document.createElement("strong"); strong.textContent = label + ": ";
    p.append(strong, document.createTextNode(String(value))); container.append(p);
  }
  function renderConfirmation(order) {
    const box = $("confirmationDetails"); box.replaceChildren();
    $("confirmationMessage").textContent = order.needs_reconciliation
      ? "Payment claim recorded. Contact the stall to reconcile the original payment. Do not pay again."
      : order.order_status === "pending_payment" && order.payment_status === "submitted"
        ? "Payment submitted — awaiting vendor verification." : "View My Orders for the latest payment status.";
    addDetailLine(box,"Order Number",orderNumber(order.id)); addDetailLine(box,"Stall",stallLabel(order));
    addDetailLine(box,"Customer",order.pickup_name); addDetailLine(box,"Pickup Time",pickupTimeLabel(order.pickup_time));
    addDetailLine(box,"Total",money(order.total_amount)); addDetailLine(box,"Status",orderStatus(order.order_status));
    addDetailLine(box,"Payment",paymentLabel(order));
  }



  async function loadOrdersFromSupabase(focusOrderId) {
    const requestId = ++ordersRequestId;
    const container = $("ordersList");
    const message = $("ordersMessage");
    container.replaceChildren();
    message.textContent = "Loading your orders...";

    const heading = $("ordersHeading");
    if (focusOrderId != null) heading.focus();

    const isCurrent = () => requestId === ordersRequestId &&
      $("ordersScreen").classList.contains("active");

    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (!isCurrent()) return;
      if (authError) throw authError;
      if (!authData?.user) {
        message.textContent = "Please sign in to view your orders.";
        return;
      }

      const { data, error } = await supabase
        .from("orders")
        .select("id, stall_id, order_status, payment_status, payment_stall_name, total_amount, created_at, stalls(name)")
        .eq("customer_id", authData.user.id)
        .order("id", { ascending: false });

      if (!isCurrent()) return;
      if (error) throw error;
      if (!data?.length) {
        message.textContent = "No orders found for your account.";
        return;
      }

      message.textContent = "";
      const cards = document.createDocumentFragment();
      let returnTarget;
      data.forEach(order => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "order-card";

        const title = document.createElement("strong");
        title.textContent = orderNumber(order.id) + " — " + stallLabel(order);
        const status = document.createElement("span");
        status.className = "status";
        status.textContent = order.order_status === "pending_payment" ? paymentLabel(order) : orderStatus(order.order_status);
        const amount = document.createElement("small");
        amount.textContent = money(order.total_amount) + " • " + placedAt(order.created_at);
        button.append(title, status, amount);
        button.addEventListener("click", () => openOrderDetail(order.id));
        if (order.id === focusOrderId) returnTarget = button;
        cards.append(button);
      });
      container.append(cards);
      if (document.activeElement === heading) returnTarget?.focus();

    } catch (error) {
      if (!isCurrent()) return;
      message.textContent = "Unable to load orders. Please try again.";
    }
  }

  function openOrderDetail(orderId) {
    showScreen("orderDetailScreen");
    activeOrderId = orderId;
    $("orderDetailHeading").focus();
    document.addEventListener("backbutton", backToOrders);
    renderOrderDetail(orderId);
  }

  function backToOrders() {
    showScreen("ordersScreen", { focusOrderId: activeOrderId });
  }

  $("backToOrdersBtn").addEventListener("click", backToOrders);
  $("refreshOrderDetailBtn").addEventListener("click", () => {
    if (activeOrderId != null) renderOrderDetail(activeOrderId);
  });

  async function renderOrderDetail(orderId) {
    const requestId = ++orderDetailRequestId;
    const box = $("orderDetailContent");
    const message = $("orderDetailMessage");
    box.replaceChildren();
    box.hidden = true;
    message.textContent = "Loading order details...";

    const isCurrent = () => requestId === orderDetailRequestId &&
      $("orderDetailScreen").classList.contains("active");

    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (!isCurrent()) return;
      if (authError) throw authError;
      if (!authData?.user) {
        message.textContent = "Please sign in to view order details.";
        return;
      }

      const { data: order, error } = await supabase
        .from("orders")
        .select("id, stall_id, order_status, payment_status, payment_review_attempt, payment_qr_path, payment_qr_provider, payment_qr_recipient_name, payment_stall_name, payment_vendor_id, payment_assignment_started_at, client_request_id, total_amount, pickup_name, pickup_time, created_at, stalls(name,vendor_id,payment_qr_assignment_started_at)")
        .eq("id", orderId)
        .eq("customer_id", authData.user.id)
        .maybeSingle();

      if (!isCurrent()) return;
      if (error) throw error;
      if (!order) {
        message.textContent = "This order is unavailable for your account.";
        return;
      }

      addDetailLine(box, "Order Number", orderNumber(order.id));
      addDetailLine(box, "Stall", stallLabel(order));
      addDetailLine(box, "Status", orderStatus(order.order_status));
      addDetailLine(box, "Placed", placedAt(order.created_at));
      addDetailLine(box, "Pickup Name", order.pickup_name?.trim() || "Not specified");
      addDetailLine(box, "Pickup Time", pickupTimeLabel(order.pickup_time));
      addDetailLine(box, "Payment", paymentLabel(order));
      if (order.payment_qr_recipient_name) {
        addDetailLine(box, "Payment Recipient", order.payment_qr_recipient_name + " (" + providerLabel(order.payment_qr_provider) + ")");
      }
      if (isUnpaidPaymentOrder(order)) {
        const resume = document.createElement("button");
        resume.type = "button";
        resume.className = "outline-btn";
        resume.textContent = "RESUME PAYMENT";
        resume.addEventListener("click", () => {
          if (isCurrent()) openSavedPayment(order, pendingPaymentStorageKey(authData.user.id), "orderDetailScreen");
        });
        box.append(resume);
      }
      const pendingPayment = order.order_status === "pending_payment" && order.payment_review_attempt > 0;
      const assignmentChanged = pendingPayment && !samePaymentAssignment(order, order.stalls);
      if (assignmentChanged) {
        const note = document.createElement("p");
        note.textContent = "The stall’s payment recipient changed. Contact the stall to reconcile the original payment. Do not pay again.";
        box.append(note);
      }
      if (pendingPayment && !assignmentChanged && order.payment_status === "failed") {
        const note = document.createElement("p");
        note.textContent = "If your payment was missed, request another check on this order. Do not pay again.";
        const recheck = document.createElement("button");
        recheck.type = "button";
        recheck.className = "outline-btn";
        recheck.textContent = "REQUEST ANOTHER CHECK";
        recheck.addEventListener("click", async () => {
          if (!isCurrent() || recheck.disabled) return;
          recheck.disabled = true;
          try {
            const { error } = await supabase.rpc("request_qr_payment_recheck", {
              p_order_id: order.id, p_attempt: order.payment_review_attempt
            });
            if (error) throw error;
            if (isCurrent()) await renderOrderDetail(orderId);
          } catch {
            if (!isCurrent()) return;
            message.textContent = "Unable to request another check. Refresh this order before trying again.";
            recheck.disabled = false;
          }
        });
        box.append(note, recheck);
      }
      addDetailLine(box, "Order Total", money(order.total_amount));
      box.hidden = false;

      message.textContent = "Loading order items...";
      const { data: items, error: itemsError } = await supabase
        .from("order_items")
        .select("quantity, unit_price, item_name, menu_items(name)")
        .eq("order_id", order.id);

      if (!isCurrent()) return;
      if (itemsError) throw itemsError;
      if (!items?.length) {
        message.textContent = "No item details are available for this order.";
        return;
      }

      const heading = document.createElement("h4");
      heading.textContent = "Items";
      const list = document.createElement("ul");
      for (const item of items) {
        const row = document.createElement("li");
        const unitCents = amountInCents(item.unit_price);
        const quantity = Number(item.quantity);
        const validQuantity = Number.isSafeInteger(quantity) && quantity > 0;
        const lineCents = unitCents !== null && validQuantity ? unitCents * quantity : null;
        const lineTotal = Number.isSafeInteger(lineCents)
          ? currency.format(lineCents / 100)
          : "Unavailable";

        addDetailLine(row, item.item_name || item.menu_items?.name || "Menu item",
          (validQuantity ? quantity : "?") + " × " + money(item.unit_price) + " = " + lineTotal);
        list.append(row);
      }
      box.append(heading, list);
      message.textContent = "";

    } catch (error) {
      if (!isCurrent()) return;
      message.textContent = box.hidden
        ? "Unable to load order details. Choose Refresh to try again."
        : "Unable to load order items. Choose Refresh to try again.";
    }
  }

  // Keep client checks aligned with the existing Supabase authorization policies.
  async function getActiveVendor() {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    const user = authData?.user;
    if (authError || !user) throw new Error("Please sign in first.");

    const { data: profile, error } = await supabase
      .from("profiles")
      .select("role, is_suspended")
      .eq("id", user.id)
      .single();
    if (error || profile?.role !== "vendor" || profile.is_suspended === true) {
      throw new Error("Your account does not have active vendor access.");
    }
    return user;
  }

  const vendorNextStatus = new Map([
    ["confirmed", "preparing"],
    ["preparing", "ready"],
    ["ready", "completed"]
  ]);

  $("vendorStall").addEventListener("change", () => {
    resetVendorQr();
    renderVendorOrders();
  });
  $("refreshVendorOrdersBtn").addEventListener("click", () => {
    if (!$("vendorScreen").classList.contains("active")) return;
    if ($("vendorStall").value) renderVendorOrders();
    else loadVendorDashboard(navigationRequestId);
  });

  async function loadVendorDashboard(navigationId) {
    const select = $("vendorStall");
    const message = $("vendorOrdersMessage");
    const refresh = $("refreshVendorOrdersBtn");
    select.disabled = true;
    refresh.disabled = true;
    select.replaceChildren(new Option("Loading assigned stalls...", ""));
    $("vendorOrders").replaceChildren();
    $("vendorPayments").replaceChildren();
    $("vendorPaymentNotices").replaceChildren();
    $("vendorPaymentsMessage").textContent = "";
    resetVendorQr();
    message.textContent = "Loading your assigned stalls...";

    try {
      const user = await getActiveVendor();
      if (navigationId !== navigationRequestId) return;
      const { data: stalls, error } = await supabase
        .from("stalls")
        .select("id, name")
        .eq("vendor_id", user.id)
        .order("name", { ascending: true });

      if (navigationId !== navigationRequestId) return;
      if (error) throw error;
      select.replaceChildren();
      if (!stalls?.length) {
        select.add(new Option("No assigned stalls", ""));
        await loadVendorPaymentNotices(user, () => navigationId === navigationRequestId);
        if (navigationId !== navigationRequestId) return;
        message.textContent = "No stalls are currently assigned to your vendor account.";
        return;
      }

      stalls.forEach(stall => select.add(new Option(stall.name, String(stall.id))));
      select.disabled = false;
      await renderVendorOrders(user);

    } catch (error) {
      if (navigationId !== navigationRequestId) return;
      select.replaceChildren(new Option("Stalls unavailable", ""));
      message.textContent = "Unable to load your assigned stalls. Check your access and choose Refresh Orders to try again.";
    } finally {
      if (navigationId === navigationRequestId) refresh.disabled = false;
    }
  }

  function resetVendorQr() {
    vendorQrState = null;
    $("vendorQrFile").value = "";
    $("vendorQrFile").disabled = true;
    $("saveVendorQrBtn").disabled = true;
    $("vendorQrProvider").value = "";
    $("vendorQrRecipient").value = "";
    $("vendorQrProvider").disabled = true;
    $("vendorQrRecipient").disabled = true;
    $("vendorQrBank").value = "";
    updateVendorBankField();
    $("vendorQrMessage").textContent = "";
    setQrImage("vendorQrImage", null);
  }

  function currentVendorQr(state) {
    return !!state && vendorQrState === state && $("vendorStall").value === String(state.stallId)
      && $("vendorScreen").classList.contains("active");
  }

  function updateVendorBankField() {
    const provider = $("vendorQrProvider");
    const isBank = provider.value === "Bank";
    $("vendorQrBankField").hidden = !isBank;
    $("vendorQrBank").disabled = provider.disabled || !isBank;
  }

  $("vendorQrProvider").addEventListener("change", updateVendorBankField);

  async function loadVendorQr(stall) {
    if (vendorQrState?.stallId === stall.id && vendorQrState.path === stall.payment_qr_path) return;
    resetVendorQr();
    const state = { stallId: stall.id, path: stall.payment_qr_path, selection: 0, draft: null };
    vendorQrState = state;
    const savedProvider = stall.payment_qr_provider || "";
    const isBank = savedProvider.startsWith("Bank: ");
    $("vendorQrProvider").value = isBank ? "Bank" : savedProvider;
    $("vendorQrRecipient").value = stall.payment_qr_recipient_name || "";
    $("vendorQrBank").value = isBank ? providerLabel(savedProvider) : "";
    $("vendorQrProvider").disabled = false;
    $("vendorQrRecipient").disabled = false;
    updateVendorBankField();
    $("vendorQrFile").disabled = false;
    $("vendorQrMessage").textContent = state.path ? "Loading saved payment QR…" : "Payment QR unavailable";
    try {
      if (!state.path) return;
      const { source } = await readPaymentQr(state.path, state.stallId);
      if (!currentVendorQr(state) || state.selection) return;
      state.saved = source;
      setQrImage("vendorQrImage", source);
      $("vendorQrMessage").textContent = "Saved payment QR";
    } catch {
      if (currentVendorQr(state) && !state.selection) $("vendorQrMessage").textContent = "Payment QR unavailable";
    }
  }

  $("vendorQrFile").addEventListener("change", async event => {
    const state = vendorQrState;
    if (!currentVendorQr(state)) return;
    const selection = ++state.selection;
    const file = event.currentTarget.files[0];
    state.draft = null;
    $("saveVendorQrBtn").disabled = true;
    setQrImage("vendorQrImage", state.saved);
    if (!file) return;
    const isCurrent = () => currentVendorQr(state) && selection === state.selection;
    try {
      $("vendorQrMessage").textContent = "Checking payment QR…";
      const { source, format } = await window.inspectPaymentQr(file);
      if (!isCurrent()) return;
      state.draft = { source, path: state.stallId + "/" + generateOrderRequestId() + ".png" };
      setQrImage("vendorQrImage", source);
      $("vendorQrMessage").textContent = "Preview ready to save. " + format;
      $("saveVendorQrBtn").disabled = false;
    } catch (error) {
      if (isCurrent()) $("vendorQrMessage").textContent = error.message || "Unable to read this QR image.";
    }
  });

  $("saveVendorQrBtn").addEventListener("click", async () => {
    const state = vendorQrState;
    const button = $("saveVendorQrBtn");
    if (!currentVendorQr(state) || button.disabled || !state.draft) return;
    const draft = state.draft;
    const file = $("vendorQrFile");
    const provider = $("vendorQrProvider");
    const recipient = $("vendorQrRecipient");
    const bank = $("vendorQrBank");
    const bankName = bank.value.trim();
    const providerName = provider.value === "Bank" ? "Bank: " + bankName : provider.value;
    const recipientName = recipient.value.trim();
    if (!provider.value || (provider.value === "Bank" && (!bankName || bankName.length > 80)) ||
        !recipientName || recipientName.length > 100) {
      $("vendorQrMessage").textContent = "Enter the provider, bank name if applicable, and recipient name.";
      return;
    }
    button.disabled = true;
    const fields = [file, provider, bank, recipient];
    fields.forEach(field => { field.disabled = true; });
    $("vendorQrMessage").textContent = "Saving payment QR…";
    try {
      if (!draft.uploaded) {
        const image = await (await fetch(draft.source)).blob();
        if (!currentVendorQr(state)) return;
        const { error } = await qrStorage.upload(draft.path, image, { contentType: "image/png", upsert: false });
        if (error) throw error;
        draft.uploaded = true;
      }
      if (!currentVendorQr(state)) return;
      const { error } = await supabase.rpc("set_stall_payment_qr", {
        p_stall_id: state.stallId, p_path: draft.path, p_previous_path: state.path,
        p_provider: providerName, p_recipient_name: recipientName
      });
      if (error) throw error;
      if (!currentVendorQr(state)) return;
      state.path = draft.path;
      state.saved = draft.source;
      state.draft = null;
      file.value = "";
      $("vendorQrMessage").textContent = "Saved payment QR";
    } catch {
      if (currentVendorQr(state)) {
        $("vendorQrMessage").textContent = "Unable to save the payment QR. Refresh and try again.";
        button.disabled = false;
      }
    } finally {
      if (currentVendorQr(state)) {
        fields.forEach(field => { field.disabled = false; });
        updateVendorBankField();
      }
    }
  });

  async function loadVendorPaymentNotices(user, isCurrent) {
    const { data, error } = await supabase.from("notifications")
      .select("id, message").eq("user_id", user.id).order("id", { ascending: false }).limit(5);
    if (!isCurrent() || error) return;
    const list = $("vendorPaymentNotices");
    list.replaceChildren();
    if (!data?.length) return;
    const heading = document.createElement("h4");
    heading.textContent = "Recent notifications";
    list.append(heading);
    for (const notification of data) {
      const text = document.createElement("p");
      text.textContent = notification.message;
      list.append(text);
    }
  }

  function addPaymentReviewActions(card, order, user, isCurrent, isSameStallView) {
    const actions = document.createElement("div");
    actions.className = "vendor-actions";
    const message = $("vendorPaymentsMessage");
    for (const [decision, label] of [["verified", "Confirm Payment"], ["failed", "Payment Not Received"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", async () => {
        if (!isCurrent() || button.disabled) return;
        const confirmText = decision === "verified"
          ? "Confirm only if your GCash, Maya, or bank history shows the correct incoming payment for this order."
          : "Mark this payment as not received? The customer can request another check on the same order.";
        if (!window.confirm(confirmText)) return;
        const controls = Array.from(actions.children);
        controls.forEach(control => { control.disabled = true; });
        message.textContent = "";
        try {
          const currentUser = await getActiveVendor();
          if (!isSameStallView()) return;
          if (currentUser.id !== user.id) throw new Error("The vendor session changed.");
          const { error } = await supabase.rpc("review_qr_payment", {
            p_order_id: order.id, p_attempt: order.payment_review_attempt, p_decision: decision
          });
          if (error) throw error;
          if (isSameStallView()) await renderVendorOrders(currentUser);
        } catch {
          if (!isSameStallView()) return;
          message.textContent = "Unable to save the decision. Refresh to see the current payment status.";
          controls.forEach(control => { control.disabled = false; });
        }
      });
      actions.append(button);
    }
    card.append(actions);
  }

  function samePaymentAssignment(order, stall) {
    return !!stall && !!order.payment_vendor_id && order.payment_vendor_id === stall.vendor_id &&
      order.payment_assignment_started_at === stall.payment_qr_assignment_started_at;
  }

  async function renderVendorOrders(verifiedUser) {
    const requestId = ++vendorOrdersRequestId;
    const navigationId = navigationRequestId;
    const select = $("vendorStall");
    const stallId = select.value;
    const container = $("vendorOrders");
    const message = $("vendorOrdersMessage");
    const isSameStallView = () => navigationId === navigationRequestId &&
      select.value === stallId && $("vendorScreen").classList.contains("active");
    const isCurrent = () => requestId === vendorOrdersRequestId && isSameStallView();

    container.replaceChildren();
    const payments = $("vendorPayments");
    const paymentsMessage = $("vendorPaymentsMessage");
    payments.replaceChildren();
    paymentsMessage.textContent = "Loading payment requests…";
    message.textContent = "Loading orders...";
    if (!/^[1-9]\d*$/.test(stallId)) {
      message.textContent = "Please select an assigned stall.";
      paymentsMessage.textContent = "";
      return;
    }

    try {
      const user = verifiedUser || await getActiveVendor();
      if (!isCurrent()) return;

      const { data: assignedStall, error: stallError } = await supabase
        .from("stalls")
        .select("id, name, vendor_id, payment_qr_assignment_started_at, payment_qr_path, payment_qr_provider, payment_qr_recipient_name")
        .eq("id", stallId)
        .eq("vendor_id", user.id)
        .maybeSingle();
      if (!isCurrent()) return;
      if (stallError) throw stallError;
      if (!assignedStall) {
        message.textContent = "This stall is no longer assigned to your account.";
        paymentsMessage.textContent = "";
        resetVendorQr();
        return;
      }

      loadVendorQr(assignedStall);
      const { data: orders, error } = await supabase
        .from("orders")
        .select("id, stall_id, order_status, payment_status, payment_review_attempt, payment_qr_provider, payment_qr_recipient_name, payment_vendor_id, payment_assignment_started_at, total_amount, pickup_name, pickup_time")
        .eq("stall_id", stallId)
        .order("id", { ascending: false });
      if (!isCurrent()) return;
      if (error) throw error;
      const cards = document.createDocumentFragment();
      const reviewCards = document.createDocumentFragment();
      for (const order of orders || []) {
        const pending = order.order_status === "pending_payment";
        if (pending && (order.payment_status !== "submitted" || !order.payment_review_attempt ||
            !samePaymentAssignment(order, assignedStall))) continue;
        const { data: items, error: itemsError } = await supabase
          .from("order_items")
          .select("quantity, unit_price, item_name, menu_items(name)")
          .eq("order_id", order.id);
        if (!isCurrent()) return;
        if (itemsError) throw itemsError;

        const card = document.createElement("div");
        card.className = "detail-panel";
        addDetailLine(card, "Order", orderNumber(order.id));
        addDetailLine(card, "Customer", order.pickup_name || "Customer");
        addDetailLine(card, "Pickup", pickupTimeLabel(order.pickup_time));
        addDetailLine(card, "Status", orderStatus(order.order_status));
        addDetailLine(card, "Payment", paymentLabel(order));
        (items || []).forEach(item => {
          addDetailLine(card, item.item_name || item.menu_items?.name || "Menu item",
            item.quantity + " × " + money(item.unit_price));
        });
        addDetailLine(card, "Total", money(order.total_amount));

        if (pending) {
          addDetailLine(card, "Payment Recipient", order.payment_qr_recipient_name + " (" + providerLabel(order.payment_qr_provider) + ")");
          addPaymentReviewActions(card, order, user, isCurrent, isSameStallView);
          reviewCards.append(card);
          continue;
        }
        const next = vendorNextStatus.get(order.order_status?.toLowerCase());

        if (next) {
          const actions = document.createElement("div");
          actions.className = "vendor-actions";
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "MARK " + next.toUpperCase();

          button.addEventListener("click", async () => {
            if (!isCurrent()) return;
            button.disabled = true;
            message.textContent = "";

            try {
              const currentUser = await getActiveVendor();
              if (!isSameStallView()) return;
              if (currentUser.id !== user.id) {
                message.textContent = "Your session changed. Refresh your orders.";
                return;
              }

              // Only advance the status displayed on this card. RLS also checks assignment.
              const { data: updatedOrders, error } = await supabase
                .from("orders")
                .update({ order_status: next })
                .eq("id", order.id)
                .eq("stall_id", stallId)
                .eq("order_status", order.order_status)
                .select("id");

              if (!isSameStallView()) return;
              if (error) throw error;
              if (!updatedOrders?.length) {
                message.textContent =
                  "The order changed or is no longer available to your account. Refresh your orders.";
                return;
              }
              await renderVendorOrders(currentUser);
            } catch (error) {
              if (!isSameStallView()) return;
              message.textContent = "Unable to update the order. Check your access and refresh.";
              button.disabled = false;
            }
          });
          actions.append(button);
          card.append(actions);
        }
        cards.append(card);
      }
      container.append(cards);
      payments.append(reviewCards);
      message.textContent = container.childElementCount ? "" : "No fulfillment orders for " + assignedStall.name + ".";
      paymentsMessage.textContent = payments.childElementCount ? "" : "No payments awaiting verification.";
      await loadVendorPaymentNotices(user, isCurrent);

    } catch (error) {
      if (isCurrent()) {
        paymentsMessage.textContent = "";
        message.textContent = "Unable to load vendor orders. Check your access and refresh.";
      }
    }
  }
});
