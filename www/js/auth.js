document.addEventListener("DOMContentLoaded", function () {
const db = window.supabaseClient;
const $ = id => document.getElementById(id);

let authActionVersion = 0;
let screenVisitId = 0;

function applyVerifiedRole(role) {
  const allowedRoles = ["customer", "vendor", "admin"];
  const verifiedRole = allowedRoles.includes(role) ? role : "none";

  document.body.dataset.accountRole = verifiedRole;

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
  const target = $(screenId);
  if (!target) return;
  if (!target.classList.contains("active")) screenVisitId++;

  window.dispatchEvent(new CustomEvent("secgrabngo:navigate", { detail: screenId }));
}

async function openVerifiedSession(userId, version) {
  const { data: profile, error } = await db
    .from("profiles")
    .select("role, is_suspended")
    .eq("id", userId)
    .single();

  if (version !== authActionVersion) return;
  if (error) throw error;
  if (profile?.is_suspended === true) {
    await rejectSuspendedSession(version);
    return;
  }

  const role = profile?.role;
  applyVerifiedRole(role);
  switch (role) {
    case "admin": navigate("adminDashboardScreen"); break;
    case "vendor": navigate("vendorScreen"); break;
    default: navigate("customerHomeScreen");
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

const registerVersion = ++authActionVersion;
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

if (registerVersion !== authActionVersion) return;
if (result.error) {
throw result.error;
}

if (result.data.session) {
await openVerifiedSession(result.data.session.user.id, registerVersion);
} else {
  message.textContent =
    "If your registration is eligible, you will receive a confirmation email. " +
    "Please check your inbox and spam folder. " +
    "If you already have an account, please log in instead.";
}
} catch (error) {
if (registerVersion !== authActionVersion) return;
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

if (loginVersion !== authActionVersion) return;
await openVerifiedSession(result.data.user.id, loginVersion);

} catch (error) {
  if (loginVersion !== authActionVersion) return;
  console.error("Login error:", error);

  $("loginMessage").textContent =
    error.message || "Unable to log in. Please try again.";
}
}, true);

async function signOut(event) {
  const button = event.currentTarget;
  button.disabled = true;

  try {
    const { error } = await db.auth.signOut();
    if (error) throw error;

    // Invalidate any in-flight session lookup and clear role-specific UI.
    ++authActionVersion;
    applyVerifiedRole(null);
    $("loginForm").reset();
    $("registerForm").reset();
    $("registerMessage").textContent = "";

    window.dispatchEvent(new Event("secgrabngo:signed-out"));
    navigate("loginScreen");
  } catch (error) {
    alert(error.message || "Sign out failed.");
  } finally {
    button.disabled = false;
  }
}

for (const id of ["signOutBtn", "vendorLogoutBtn", "adminLogoutBtn"]) {
  $(id).addEventListener("click", signOut);
}

async function restoreSession() {
  const restoreVersion = authActionVersion;
  try {
    const { data, error } = await db.auth.getSession();
    if (restoreVersion !== authActionVersion) return;
    if (error) throw error;

    if (data.session) {
      await openVerifiedSession(data.session.user.id, restoreVersion);
    } else {
      applyVerifiedRole(null);
    }
  } catch (error) {
    console.error("Session restoration failed:", error.message);
  }
}

// ADMIN VENDOR APPLICATIONS

let adminRequestId = 0;

function adminViewRequest(screenId) {
  const requestId = ++adminRequestId;
  const authVersion = authActionVersion;
  const visitId = screenVisitId;
  const isSameVisit = () => visitId === screenVisitId && authVersion === authActionVersion &&
    $(screenId).classList.contains("active");
  return {
    isSameVisit,
    isCurrent: () => requestId === adminRequestId && isSameVisit()
  };
}

const adminVendorsBtn = $("adminVendorsBtn");
const adminVendorBackBtn = $("adminVendorBackBtn");

if (adminVendorsBtn) {
  adminVendorsBtn.addEventListener("click", async () => {

    navigate("adminVendorApplicationsScreen");
    const { isCurrent, isSameVisit } = adminViewRequest("adminVendorApplicationsScreen");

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

      if (!isCurrent()) return;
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
    if (!isCurrent() || approveBtn.disabled) return;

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

      if (!isSameVisit()) return;
      if (error) throw error;

      // Reload the applications from Supabase
      adminVendorsBtn.click();

    } catch (error) {
      if (!isSameVisit()) return;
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
      if (!isCurrent()) return;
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
    if (document.body.dataset.accountRole !== "customer") return;
    $("vendorApplicationMessage").textContent = "";
    navigate("vendorApplicationScreen");
  });
}

if (vendorApplicationBackBtn) {
  vendorApplicationBackBtn.addEventListener("click", () => {
    navigate("profileScreen");
  });
}

if (vendorApplicationForm) {
  vendorApplicationForm.addEventListener("submit", async event => {
    event.preventDefault();

    const message = $("vendorApplicationMessage");
    const button = $("submitVendorApplicationBtn");

    if (button.disabled || document.body.dataset.accountRole !== "customer") return;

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
    const { isCurrent, isSameVisit } = adminViewRequest("adminUserManagementScreen");

    const list = $("adminUsersList");
    const message = $("adminUsersMessage");

    list.replaceChildren();
    message.textContent = "Loading registered users...";

    try {
      // Retrieve users through the secure admin function
      const { data, error } = await db.rpc(
        "admin_list_users"
      );

      if (!isCurrent()) return;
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
          if (!isCurrent() || actionButton.disabled) return;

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

            if (!isSameVisit()) return;
            if (error) throw error;

            message.textContent =
              "Account status updated successfully.";

            // Refresh the user list
            adminUsersBtn.click();

          } catch (error) {
            if (!isSameVisit()) return;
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
      if (!isCurrent()) return;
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

 // ADMIN STALL MANAGEMENT — read-only listing
const adminStallsBtn = $("adminStallsBtn");
const adminStallsBackBtn = $("adminStallsBackBtn");

if (adminStallsBtn) {
  adminStallsBtn.addEventListener("click", async () => {
    navigate("adminStallManagementScreen");
    const { isCurrent, isSameVisit } = adminViewRequest("adminStallManagementScreen");

    const list = $("adminStallsList");
    const message = $("adminStallsMessage");

    list.replaceChildren();
    message.textContent = "Loading registered stalls...";

    try {
      const { data, error } = await db.rpc(
        "admin_list_stalls"
      );

      if (!isCurrent()) return;
      if (error) throw error;

      const stalls = Array.isArray(data) ? data : [];

      list.replaceChildren();

      if (stalls.length === 0) {
        message.textContent = "No registered stalls found.";
        return;
      }

      message.textContent =
        stalls.length + " registered stall(s) found.";

      stalls.forEach(stall => {
        const card = document.createElement("div");
        card.className = "detail-panel";

        const heading = document.createElement("strong");
        heading.textContent =
          stall.stall_name || "Unnamed Stall";

        card.appendChild(heading);

        const vendorName = stall.assigned_vendor_id
          ? (stall.assigned_vendor_name ||
             "Assigned (name unavailable)")
          : "Unassigned";

        const fields = [
          ["Stall ID", stall.stall_id],
          ["Description",
            stall.stall_description || "No description"],
          ["Assigned Vendor", vendorName],
          ["Status", stall.is_open ? "Open" : "Closed"]
        ];

        fields.forEach(([label, value]) => {
          const paragraph = document.createElement("p");
          paragraph.textContent = label + ": " + value;
          card.appendChild(paragraph);
        });

        // EDIT STALL DESCRIPTION
        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "outline-btn";
        editButton.textContent = "EDIT DESCRIPTION";

        const editor = document.createElement("div");
        editor.hidden = true;
        editor.style.marginTop = "12px";

        const descriptionInput = document.createElement("textarea");
        descriptionInput.value = stall.stall_description || "";
        descriptionInput.maxLength = 500;
        descriptionInput.rows = 3;
        descriptionInput.style.width = "100%";
        descriptionInput.setAttribute(
          "aria-label",
          "Description for " + stall.stall_name
        );

        const saveButton = document.createElement("button");
        saveButton.type = "button";
        saveButton.className = "primary-btn";
        saveButton.textContent = "SAVE DESCRIPTION";

        const cancelButton = document.createElement("button");
        cancelButton.type = "button";
        cancelButton.className = "outline-btn";
        cancelButton.textContent = "CANCEL";

        const editMessage = document.createElement("p");
        editMessage.className = "message";
        editMessage.setAttribute("role", "status");

        editor.appendChild(descriptionInput);
        editor.appendChild(saveButton);
        editor.appendChild(cancelButton);
        editor.appendChild(editMessage);

        editButton.addEventListener("click", () => {
          editor.hidden = false;
          editButton.hidden = true;
          descriptionInput.focus();
        });

        cancelButton.addEventListener("click", () => {
          descriptionInput.value =
            stall.stall_description || "";

          editMessage.textContent = "";
          editor.hidden = true;
          editButton.hidden = false;
        });

        saveButton.addEventListener("click", async () => {
          if (!isCurrent() || saveButton.disabled) return;

          const newDescription =
            descriptionInput.value.trim();

          saveButton.disabled = true;
          cancelButton.disabled = true;
          editMessage.textContent = "Saving description...";

          try {
            const { data, error } = await db.rpc(
              "admin_update_stall_description",
              {
                p_stall_id: stall.stall_id,
                p_description: newDescription
              }
            );

            if (!isSameVisit()) return;
            if (error) throw error;

            if (data !== true) {
              throw new Error(
                "The description was not updated."
              );
            }

            // Reload the list to show saved changes
            adminStallsBtn.click();

          } catch (error) {
            if (!isSameVisit()) return;
            console.error(
              "Stall description update failed:",
              error
            );

            const feedback = isCurrent() ? editMessage : message;
            feedback.textContent =
              error.message ||
              "Unable to update the description.";

          } finally {
            saveButton.disabled = false;
            cancelButton.disabled = false;
          }
        });

        card.appendChild(editButton);
        card.appendChild(editor);

        // OPEN / CLOSE STALL
        const statusButton = document.createElement("button");

        statusButton.type = "button";

        statusButton.className = stall.is_open
          ? "outline-btn"
          : "primary-btn";

        statusButton.textContent = stall.is_open
          ? "CLOSE STALL"
          : "OPEN STALL";

        const statusMessage = document.createElement("p");
        statusMessage.className = "message";
        statusMessage.setAttribute("role", "status");

        statusButton.addEventListener("click", async () => {
          if (!isCurrent() || statusButton.disabled) return;

          const newStatus = !stall.is_open;

          const action = newStatus ? "open" : "close";

          const confirmed = window.confirm(
            "Are you sure you want to " +
            action + " " + stall.stall_name + "?"
          );

          if (!confirmed) return;

          statusButton.disabled = true;

          statusMessage.textContent = newStatus
            ? "Opening stall..."
            : "Closing stall...";

          try {
            const { data, error } = await db.rpc(
              "admin_set_stall_status",
              {
                p_stall_id: stall.stall_id,
                p_is_open: newStatus
              }
            );

            if (!isSameVisit()) return;
            if (error) throw error;

            if (data !== true) {
              throw new Error(
                "Stall status was not updated."
              );
            }

            // Reload the list to display the new status
            adminStallsBtn.click();

          } catch (error) {
            if (!isSameVisit()) return;
            console.error(
              "Stall status update failed:",
              error
            );

            const feedback = isCurrent() ? statusMessage : message;
            feedback.textContent =
              error.message ||
              "Unable to update stall status.";

          } finally {
            statusButton.disabled = false;
          }
        });

        card.appendChild(statusButton);
        card.appendChild(statusMessage);



        list.appendChild(card);
      });

    } catch (error) {
      if (!isCurrent()) return;
      console.error(
        "Stall management loading failed:",
        error
      );

      list.replaceChildren();

      message.textContent =
        error.message ||
        "Unable to load stalls. Please try again.";
    }
  });
}

if (adminStallsBackBtn) {
  adminStallsBackBtn.addEventListener("click", () => {
    navigate("adminDashboardScreen");
  });
}

// ADMIN SYSTEM OVERVIEW

const adminOverviewBtn = $("adminOverviewBtn");
const adminOverviewBackBtn = $("adminOverviewBackBtn");
const adminOverviewRefreshBtn = $("adminOverviewRefreshBtn");

// Statistics to display
const overviewStatistics = [
  ["total_users", "TOTAL REGISTERED USERS"],
  ["total_customers", "TOTAL CUSTOMERS"],
  ["total_vendors", "REGISTERED VENDORS"],
  ["suspended_accounts", "SUSPENDED ACCOUNTS"],
  ["total_stalls", "TOTAL REGISTERED STALLS"],
  ["open_stalls", "OPEN STALLS"],
  ["closed_stalls", "CLOSED STALLS"],
  ["pending_applications", "PENDING VENDOR APPLICATIONS"],
  ["total_orders", "TOTAL ORDERS"],
  ["completed_orders", "COMPLETED ORDERS"]
];

async function loadAdminSystemOverview() {
  const { isCurrent } = adminViewRequest("adminSystemOverviewScreen");

  const container = $("adminOverviewStats");
  const message = $("adminOverviewMessage");

  container.replaceChildren();
  message.textContent = "Loading system statistics...";

  if (adminOverviewRefreshBtn) {
    adminOverviewRefreshBtn.disabled = true;
  }

  try {

    // Retrieve statistics through secure Supabase RPC
    const { data, error } = await db.rpc(
      "admin_get_system_overview"
    );

    if (!isCurrent()) return;
    if (error) throw error;

    if (!data || typeof data !== "object") {
      throw new Error("Invalid system statistics.");
    }

    container.replaceChildren();

    overviewStatistics.forEach(([key, label]) => {

      const card = document.createElement("div");
      card.className = "detail-panel";

      const title = document.createElement("strong");
      title.textContent = label;

      const value = document.createElement("h2");

      const rawCount = data[key];
      const count = typeof rawCount === "number" ||
        (typeof rawCount === "string" && rawCount.trim())
        ? Number(rawCount) : NaN;

      value.textContent = Number.isSafeInteger(count) && count >= 0
        ? count.toLocaleString()
        : "Unavailable";

      value.style.marginTop = "10px";
      value.style.marginBottom = "5px";

      card.appendChild(title);
      card.appendChild(value);

      container.appendChild(card);

    });

    message.textContent =
      "System statistics loaded successfully.";

  } catch (error) {
    if (!isCurrent()) return;

    console.error(
      "System overview loading failed:",
      error
    );

    container.replaceChildren();

    message.textContent =
      error.message ||
      "Unable to load system statistics.";

  } finally {

    if (isCurrent() && adminOverviewRefreshBtn) {
      adminOverviewRefreshBtn.disabled = false;
    }

  }
}

// Open System Overview
if (adminOverviewBtn) {

  adminOverviewBtn.addEventListener("click", async () => {

    navigate("adminSystemOverviewScreen");

    await loadAdminSystemOverview();

  });

}

// Refresh statistics
if (adminOverviewRefreshBtn) {

  adminOverviewRefreshBtn.addEventListener("click", async () => {

    await loadAdminSystemOverview();

  });

}

// Return to Admin Dashboard
if (adminOverviewBackBtn) {

  adminOverviewBackBtn.addEventListener("click", () => {

    navigate("adminDashboardScreen");

  });

}

restoreSession();
});