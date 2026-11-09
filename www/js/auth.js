document.addEventListener("DOMContentLoaded", function () {
const db = window.supabaseClient;
const $ = id => document.getElementById(id);

if (!db) {
console.error("Supabase client is not configured.");
return;
}

function navigate(screenId) {
document.querySelectorAll(".screen").forEach(screen => {
screen.classList.remove("active");
});

const target = $(screenId);

if (target) {
target.classList.add("active");
window.scrollTo(0, 0);
}
}

// Customer registration
$("registerForm").addEventListener("submit", async function (event) {
event.preventDefault();
event.stopImmediatePropagation();

const name = $("registerName").value.trim();
const email = $("registerEmail").value.trim().toLowerCase();
const password = $("registerPassword").value;
const message = $("registerMessage");

message.textContent = "";

if (!name || !email || password.length < 8) {
message.textContent =
"Enter your name, email, and a password of at least 8 characters.";
return;
}

try {
const result = await db.auth.signUp({
email: email,
password: password,
options: {
data: {
full_name: name
}
}
});

if (result.error) {
throw result.error;
}

if (result.data.session) {
navigate("customerHomeScreen");
} else {
message.textContent =
"Registration submitted. Check your email to confirm your account.";
}
} catch (error) {
message.textContent = error.message || "Registration failed.";
}
}, true);

// Customer login
$("loginForm").addEventListener("submit", async function (event) {
event.preventDefault();
event.stopImmediatePropagation();

const email = $("loginEmail").value.trim().toLowerCase();
const password = $("loginPassword").value;

try {
const result = await db.auth.signInWithPassword({
email: email,
password: password
});

if (result.error) {
throw result.error;
}

// Get the logged-in user's role from Supabase
const { data: profile, error: profileError } = await db
.from("profiles")
.select("role")
.eq("id", result.data.user.id)
.single();

if (profileError) {
throw profileError;
}

// Show Vendor Dashboard button only for vendors
const vendorButton = document.getElementById("openVendorDemoBtn");

if (vendorButton) {
vendorButton.hidden = profile.role !== "vendor";
}

navigate("customerHomeScreen");

} catch (error) {
alert(error.message || "Login failed.");
}
}, true);

// Customer sign out
$("signOutBtn").addEventListener("click", async function (event) {
event.preventDefault();
event.stopImmediatePropagation();

try {
const result = await db.auth.signOut();

if (result.error) {
throw result.error;
}

const vendorButton = document.getElementById("openVendorDemoBtn");

if (vendorButton) {
vendorButton.hidden = true;
}

navigate("loginScreen");

} catch (error) {
alert(error.message || "Sign out failed.");
}
}, true);

// Restore existing session
async function restoreSession() {
try {
const result = await db.auth.getSession();

if (result.error) {
throw result.error;
}

if (result.data.session) {
const { data: profile, error: profileError } = await db
  .from("profiles")
  .select("role")
  .eq("id", result.data.session.user.id)
  .single();

if (profileError) throw profileError;

const vendorButton = document.getElementById("openVendorDemoBtn");

if (vendorButton) {
  vendorButton.hidden = profile.role !== "vendor";
}

navigate("customerHomeScreen");
}
} catch (error) {
console.error("Session restoration failed:", error.message);
}
}

restoreSession();
});