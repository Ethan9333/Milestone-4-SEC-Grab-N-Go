document.addEventListener("DOMContentLoaded", function () {
const db = window.supabaseClient;
const $ = id => document.getElementById(id);

// Role visibility is controlled in one place. The body attribute also lets
// CSS keep vendor-only controls hidden if another script changes `hidden`.
let authActionVersion = 0;

function applyVerifiedRole(role) {
  const allowedRoles = ["customer", "vendor", "admin"];
  const verifiedRole = allowedRoles.includes(role) ? role : "none";

  document.body.dataset.accountRole = verifiedRole;

  const vendorButton = $("openVendorDemoBtn");
  if (vendorButton) {
    vendorButton.hidden = verifiedRole !== "vendor";
  }

  const vendorApplicationButton = $("applyVendorBtn");
  if (vendorApplicationButton) {
    vendorApplicationButton.hidden = verifiedRole !== "customer";
  }
}

if (!db) {
console.error("Supabase client is not configured.");
return;
}

// Hide restricted buttons before the initial session lookup completes.
applyVerifiedRole(null);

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


async function rejectSuspendedSession(expectedVersion) {
  // Ignore outdated login or session checks
  if (expectedVersion !== authActionVersion) return;

  // Prevent other pending authentication checks
  // from overriding this action
  const rejectionVersion = ++authActionVersion;

  applyVerifiedRole(null);

  try {
    const { error } = await db.auth.signOut({
      scope: "local"
    });

    if (error) {
      console.error(
        "Suspended account sign-out error:",
        error
      );
    }

  } catch (error) {
    console.error(
      "Suspended account sign-out error:",
      error
    );
  }

  if (rejectionVersion !== authActionVersion) return;

  // Clear previous account information
  window.dispatchEvent(
    new Event("secgrabngo:signed-out")
  );

  $("loginPassword").value = "";

  navigate("loginScreen");

  $("loginMessage").textContent =
    "Your account has been suspended. " +
    "Please contact an administrator.";
}


// Customer registration
$("registerForm").addEventListener("submit", async function (event) {
event.preventDefault();
event.stopImmediatePropagation();

const registrationPassword =
  document.getElementById("registerPassword").value;

const confirmationPassword =
  document.getElementById("registerConfirmPassword").value;

if (registrationPassword !== confirmationPassword) {
  document.getElementById("registerMessage").textContent =
    "Passwords do not match. Please try again.";

  document.getElementById("registerConfirmPassword").focus();
  return;
}







const name = $("registerName").value.trim();
const email = $("registerEmail").value.trim().toLowerCase();
const password = $("registerPassword").value;
const message = $("registerMessage");

message.textContent = "";

if (!name) {
  message.textContent = "Please enter your full name.";
  return;
}

const normalizedEmail = email.trim().toLowerCase();

if (!normalizedEmail.endsWith("@my.xu.edu.ph")) {
  message.textContent = "Only @my.xu.edu.ph email addresses are allowed.";
  return;
}

if (password.length < 8) {
  message.textContent =
    "Password must contain at least 8 characters.";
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
    "If your registration is eligible, you will receive a confirmation email. " +
    "Please check your inbox and spam folder. " +
    "If you already have an account, please log in instead.";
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
const loginMessage = $("loginMessage");

loginMessage.textContent = "";

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  loginMessage.textContent =
    "Please enter a valid email address.";
  return;
}

if (!password) {
  loginMessage.textContent =
    "Please enter your password.";
  return;
}

// Any old session-restoration result must not override this login.
const loginVersion = ++authActionVersion;
applyVerifiedRole(null);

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
.select("role, is_suspended")
.eq("id", result.data.user.id)
.single();


if (loginVersion !== authActionVersion) return;

if (profileError) throw profileError;

// Prevent suspended accounts from logging in
if (profile?.is_suspended === true) {
  await rejectSuspendedSession(loginVersion);
  return;
}

// Apply the verified account role
applyVerifiedRole(profile?.role);


// Navigate based on the authenticated user's role
if (profile?.role === "admin") {
  navigate("adminDashboardScreen");
} else {
  navigate("customerHomeScreen");
}


} catch (error) {
  console.error("Login error:", error);

  $("loginMessage").textContent =
    error.message || "Unable to log in. Please try again.";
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

// Invalidate any in-flight session lookup and clear role-specific UI.
++authActionVersion;
applyVerifiedRole(null);
$("loginForm").reset();
$("registerForm").reset();
$("registerMessage").textContent = "";

window.dispatchEvent(
  new Event("secgrabngo:signed-out")
);
$("applyVendorBtn").hidden = true;
navigate("loginScreen");

} catch (error) {
alert(error.message || "Sign out failed.");
}
}, true);

// Restore existing session
async function restoreSession() {
const restoreVersion = authActionVersion;
try {
const result = await db.auth.getSession();
if (restoreVersion !== authActionVersion) return;

if (result.error) {
throw result.error;
}

if (result.data.session) {
const { data: profile, error: profileError } = await db
  .from("profiles")
  .select("role, is_suspended")
  .eq("id", result.data.session.user.id)
  .single();


if (restoreVersion !== authActionVersion) return;

if (profileError) throw profileError;

// Prevent suspended accounts from restoring sessions
if (profile?.is_suspended === true) {
  await rejectSuspendedSession(restoreVersion);
  return;
}

// Restore the verified account role
applyVerifiedRole(profile?.role);


// Restore the appropriate dashboard
if (profile?.role === "admin") {
  navigate("adminDashboardScreen");
} else {
  navigate("customerHomeScreen");
}

} else if (restoreVersion === authActionVersion) {
  applyVerifiedRole(null);
}
} catch (error) {
console.error("Session restoration failed:", error.message);
}
}

const adminLogoutButton = $("adminLogoutBtn");

if (adminLogoutButton) {
  adminLogoutButton.addEventListener("click", function (event) {
    event.preventDefault();
    $("signOutBtn").click();
  });
}

// ADMIN VENDOR APPLICATIONS

const adminVendorsBtn = $("adminVendorsBtn");
const adminVendorBackBtn = $("adminVendorBackBtn");

if (adminVendorsBtn) {
  adminVendorsBtn.addEventListener("click", async () => {

    navigate("adminVendorApplicationsScreen");

    const list = $("adminApplicationsList");
    const message = $("adminApplicationsMessage");

    list.replaceChildren();
    message.textContent = "Loading vendor applications...";

    try {
      const { data, error } = await db
        .from("vendor_applications")
        .select(`
          id,
          applicant_name,
          applicant_email,
          requested_stall_name,
          stall_description,
          status,
          created_at
        `)
        .order("created_at", { ascending: false });

      if (error) throw error;

      const applications = data || [];

      list.replaceChildren();

      if (applications.length === 0) {
        message.textContent =
          "No vendor applications yet.";
        return;
      }

      message.textContent =
        applications.length + " application(s) found.";

      applications.forEach(application => {

        const card = document.createElement("div");
        card.className = "detail-panel";

        const title = document.createElement("strong");
        title.textContent =
          application.requested_stall_name;

        card.appendChild(title);

        const fields = [
          ["Applicant", application.applicant_name],
          ["Email", application.applicant_email],
          ["Description", application.stall_description],
          ["Status", application.status]
        ];

        fields.forEach(([label, value]) => {
          const paragraph = document.createElement("p");

          paragraph.textContent =
            label + ": " + (value || "N/A");

          card.appendChild(paragraph);
        });

// Show action buttons only for pending applications
if (application.status === "pending") {

  const actions = document.createElement("div");
  actions.style.display = "flex";
  actions.style.gap = "10px";
  actions.style.marginTop = "15px";
  actions.style.flexWrap = "wrap";

  const approveBtn = document.createElement("button");
  approveBtn.type = "button";
  approveBtn.className = "primary-btn";
  approveBtn.textContent = "APPROVE";

  const rejectBtn = document.createElement("button");
  rejectBtn.type = "button";
  rejectBtn.className = "outline-btn";
  rejectBtn.textContent = "REJECT";

  async function reviewApplication(decision) {

    const action =
      decision === "approved" ? "approve" : "reject";

    const confirmed = window.confirm(
      "Are you sure you want to " + action +
      " the application for " +
      application.requested_stall_name + "?"
    );

    if (!confirmed) return;

    approveBtn.disabled = true;
    rejectBtn.disabled = true;

    message.textContent = "Processing application...";

    try {
      const { error } = await db.rpc(
        "review_vendor_application",
        {
          p_application_id: application.id,
          p_decision: decision,
          p_admin_notes: null
        }
      );

      if (error) throw error;

      // Reload the applications from Supabase
      adminVendorsBtn.click();

    } catch (error) {
      console.error("Application review failed:", error);

      message.textContent =
        error.message ||
        "Unable to review application. Please try again.";

      approveBtn.disabled = false;
      rejectBtn.disabled = false;
    }
  }

  approveBtn.addEventListener("click", () => {
    reviewApplication("approved");
  });

  rejectBtn.addEventListener("click", () => {
    reviewApplication("rejected");
  });

  actions.appendChild(approveBtn);
  actions.appendChild(rejectBtn);
  card.appendChild(actions);
}

        list.appendChild(card);
      });

    } catch (error) {
      console.error("Vendor application error:", error);

      message.textContent =
        "Unable to load vendor applications. Please try again.";
    }
  });
}

if (adminVendorBackBtn) {
  adminVendorBackBtn.addEventListener("click", () => {
    navigate("adminDashboardScreen");
  });
}

// VENDOR APPLICATION

const applyVendorBtn = $("applyVendorBtn");
const vendorApplicationBackBtn = $("vendorApplicationBackBtn");
const vendorApplicationForm = $("vendorApplicationForm");

if (applyVendorBtn) {
  applyVendorBtn.addEventListener("click", () => {
    $("vendorApplicationMessage").textContent = "";
    navigate("vendorApplicationScreen");
  });
}

if (vendorApplicationBackBtn) {
  vendorApplicationBackBtn.addEventListener("click", () => {
    navigate("customerHomeScreen");
  });
}

if (vendorApplicationForm) {
  vendorApplicationForm.addEventListener("submit", async event => {
    event.preventDefault();

    const message = $("vendorApplicationMessage");
    const button = $("submitVendorApplicationBtn");

    if (button.disabled) return;

    const stallName = $("requestedStallName").value.trim();
    const description = $("stallDescription").value.trim();

    message.textContent = "";

    if (stallName.length < 2 || stallName.length > 100) {
      message.textContent =
        "Stall name must contain 2 to 100 characters.";
      return;
    }

    if (description.length > 500) {
      message.textContent =
        "Stall description cannot exceed 500 characters.";
      return;
    }

    button.disabled = true;
    message.textContent = "Submitting application...";

    try {
      const { data, error } = await db.rpc(
        "submit_vendor_application",
        {
          p_stall_name: stallName,
          p_stall_description: description
        }
      );

      if (error) throw error;

      vendorApplicationForm.reset();

      message.textContent =
        "Application #" + data +
        " submitted successfully! " +
        "Please wait for administrator approval.";

    } catch (error) {
      console.error("Vendor application error:", error);

      message.textContent =
        error.message ||
        "Unable to submit your application. Please try again.";

    } finally {
      button.disabled = false;
    }
  });
}

// ADMIN USER MANAGEMENT


const adminUsersBtn = $("adminUsersBtn");
const adminUsersBackBtn = $("adminUsersBackBtn");

if (adminUsersBtn) {
  adminUsersBtn.addEventListener("click", async () => {

    navigate("adminUserManagementScreen");

    const list = $("adminUsersList");
    const message = $("adminUsersMessage");

    list.replaceChildren();
    message.textContent = "Loading registered users...";

    try {
      // Retrieve users through the secure admin function
      const { data, error } = await db.rpc(
        "admin_list_users"
      );

      if (error) throw error;

      const users = data || [];

      list.replaceChildren();

      if (users.length === 0) {
        message.textContent =
          "No registered customers or vendors found.";
        return;
      }

      message.textContent =
        users.length + " registered account(s) found.";

      users.forEach(user => {

        const card = document.createElement("div");
        card.className = "detail-panel";

        // Display user's name
        const name = document.createElement("strong");
        name.textContent = user.full_name || "Unnamed User";

        card.appendChild(name);

        // Account information
        const fields = [
          ["Role", user.account_role],
          [
            "Account Status",
            user.is_suspended ? "Suspended" : "Active"
          ],
          [
            "Registered",
            user.created_at
              ? new Date(user.created_at).toLocaleDateString()
              : "Unknown"
          ]
        ];

        fields.forEach(([label, value]) => {
          const paragraph = document.createElement("p");

          paragraph.textContent =
            label + ": " + (value || "N/A");

          card.appendChild(paragraph);
        });

        // Suspend or Reactivate Account
        const actionButton = document.createElement("button");

        actionButton.type = "button";

        actionButton.className = user.is_suspended
          ? "primary-btn"
          : "outline-btn";

        actionButton.textContent = user.is_suspended
          ? "REACTIVATE ACCOUNT"
          : "SUSPEND ACCOUNT";

        actionButton.addEventListener("click", async () => {

          const suspend = !user.is_suspended;

          const action = suspend
            ? "suspend"
            : "reactivate";

          const confirmed = window.confirm(
            "Are you sure you want to " +
            action + " " + user.full_name + "'s account?"
          );

          if (!confirmed) return;

          actionButton.disabled = true;

          message.textContent =
            "Updating account status...";

          try {
            const { error } = await db.rpc(
              "set_account_suspension",
              {
                p_user_id: user.user_id,
                p_suspend: suspend
              }
            );

            if (error) throw error;

            message.textContent =
              "Account status updated successfully.";

            // Refresh the user list
            adminUsersBtn.click();

          } catch (error) {
            console.error(
              "Account status update failed:",
              error
            );

            message.textContent =
              error.message ||
              "Unable to update account status.";

            actionButton.disabled = false;
          }
        });

        card.appendChild(actionButton);

        list.appendChild(card);
      });

    } catch (error) {
      console.error("User loading error:", error);

      list.replaceChildren();

      message.textContent =
        "Unable to load registered users. " +
        "Please try again.";
    }

  });
}


if (adminUsersBackBtn) {
  adminUsersBackBtn.addEventListener("click", () => {
    navigate("adminDashboardScreen");
  });
}

restoreSession();
});