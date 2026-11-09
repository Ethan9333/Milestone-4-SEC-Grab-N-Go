document.addEventListener("DOMContentLoaded", function () { const db = window.supabaseClient; const $ = id => document.getElementById(id);
if (!db) { console.error("Supabase is not configured."); return; }
let cachedMenus = {};
function money(value) { return "₱" + Number(value).toFixed(2); }
async function loadMenus() { const { data, error } = await db .from("menu_items") .select("id, stall_id, name, price, is_available, stalls(name)") .order("id");
if (error) {
  console.error("Menu loading failed:", error.message);
  return;
}

cachedMenus = {};

data.forEach(item => {
  const stallName = item.stalls?.name;

  if (!stallName) return;

  if (!cachedMenus[stallName]) {
    cachedMenus[stallName] = [];
  }

  if (item.is_available) {
    cachedMenus[stallName].push(item);
  }
});

console.log("Supabase menus loaded:", cachedMenus);
}
async function showDatabaseMenu(stallName) { await loadMenus();

    const container = $("menuItems");
const message = $("menuMessage");

if (!container || !message) return;

const items = cachedMenus[stallName] || [];

container.replaceChildren();

if (!items.length) {
  message.textContent =
    "No available menu items for this stall.";
  return;
}

message.textContent = "";

items.forEach(item => {
  const row = document.createElement("div");
  row.className = "menu-item";

  const info = document.createElement("div");
  info.className = "menu-item-info";

  const name = document.createElement("strong");
  name.textContent = item.name;

  const price = document.createElement("small");
  price.textContent = money(item.price);

  info.append(name, price);

  const add = document.createElement("button");
  add.className = "add-btn";
  add.textContent = "ADD";

  add.addEventListener("click", () => {
    message.textContent =
      "Database item selected: " + item.name +
      ". Cart integration is the next step.";
  });

  row.append(info, add);
  container.append(row);
});
}
document.querySelectorAll(".stall-card").forEach(card => { card.addEventListener("click", async function () { const stallName = card.dataset.stall;
    await showDatabaseMenu(stallName);
});
});
loadMenus(); });