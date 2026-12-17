
const $ = (id) => document.getElementById(id);

const statuses = ["Todo", "In Progress", "Completed"];
let currentUser = null;
let authMode = "login";

async function request(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Request failed: ${response.status}`);
  }

  return response.status === 204 ? null : response.json();
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}

function showAuth(mode) {
  authMode = mode;

  $("auth-screen").hidden = false;
  $("workspace").hidden = true;

  $("login-form").hidden = mode !== "login";
  $("signup-form").hidden = mode !== "signup";

  $("auth-title").textContent =
    mode === "login" ? "Welcome back" : "Create your account";

  $("auth-description").textContent =
    mode === "login"
      ? "Login to access your workspace."
      : "Join VELTRIX and manage your work.";

  $("switch-text").textContent =
    mode === "login"
      ? "Don't have an account?"
      : "Already have an account?";

  $("switch-auth").textContent =
    mode === "login" ? "Sign up" : "Login";

  $("auth-message").textContent = "";
}

function showWorkspace(user) {
  currentUser = user;

  $("auth-screen").hidden = true;
  $("workspace").hidden = false;

  $("user-name").textContent = user.name;
  $("user-email").textContent = user.email;

  loadTasks().catch(err => {
    $("task-list").textContent = err.message;
  });
}

$("switch-auth").addEventListener("click", () => {
  showAuth(authMode === "login" ? "signup" : "login");
});

// Signup
$("signup-form").addEventListener("submit", async e => {
  e.preventDefault();

  const button = $("signup-form").querySelector("button[type=submit]");
  button.disabled = true;
  $("auth-message").textContent = "Creating account...";

  try {
    const data = await request("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: $("signup-name").value,
        email: $("signup-email").value,
        password: $("signup-password").value
      })
    });

    $("signup-form").reset();
    showWorkspace(data.user);
  } catch (err) {
    $("auth-message").textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

// Login
$("login-form").addEventListener("submit", async e => {
  e.preventDefault();

  const button = $("login-form").querySelector("button[type=submit]");
  button.disabled = true;
  $("auth-message").textContent = "Logging in...";

  try {
    const data = await request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: $("login-email").value,
        password: $("login-password").value
      })
    });

    $("login-form").reset();
    showWorkspace(data.user);
  } catch (err) {
    $("auth-message").textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

// Logout
$("logout-button").addEventListener("click", async () => {
  try {
    await request("/api/auth/logout", { method: "POST" });
    currentUser = null;
    showAuth("login");
  } catch (err) {
    alert(err.message);
  }
});

// Load tasks
async function loadTasks() {
  const tasks = await request("/api/tasks");

  $("total").textContent = tasks.length;
  $("todo").textContent =
    tasks.filter(t => t.status === "Todo").length;
  $("progress").textContent =
    tasks.filter(t => t.status === "In Progress").length;
  $("completed").textContent =
    tasks.filter(t => t.status === "Completed").length;

  $("task-list").innerHTML = tasks.length
    ? tasks.map(t => `
      <div class="task-row">
        <div class="task-info">
          <b>${escapeHtml(t.title)}</b>
          <small>Assigned to: ${escapeHtml(t.assignee || "Unassigned")}</small>
        </div>
        <select aria-label="Task status" data-id="${escapeHtml(t.id)}">
          ${statuses.map(s =>
            `<option ${s === t.status ? "selected" : ""}>${s}</option>`
          ).join("")}
        </select>
        <button class="delete" data-delete="${escapeHtml(t.id)}">
          Delete
        </button>
      </div>
    `).join("")
    : '<p class="empty">No tasks yet. Add your first task above.</p>';
}

// Add task
$("task-form").addEventListener("submit", async e => {
  e.preventDefault();

  try {
    await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: $("title").value,
        assignee: $("assignee").value
      })
    });

    $("title").value = "";
    $("assignee").value = "";

    await loadTasks();
  } catch (err) {
    alert(err.message);
  }
});

// Update status
$("task-list").addEventListener("change", async e => {
  if (!e.target.matches("select[data-id]")) return;

  try {
    await request(`/api/tasks/${e.target.dataset.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: e.target.value })
    });

    await loadTasks();
  } catch (err) {
    alert(err.message);
  }
});

// Delete task
$("task-list").addEventListener("click", async e => {
  const button = e.target.closest("button[data-delete]");
  if (!button) return;

  try {
    await request(`/api/tasks/${button.dataset.delete}`, {
      method: "DELETE"
    });

    await loadTasks();
  } catch (err) {
    alert(err.message);
  }
});

// App version
request("/health")
  .then(data => {
    $("version").textContent = `App version: ${data.version}`;
  })
  .catch(() => {});

// Check existing login session
async function initializeApp() {
  try {
    const data = await request("/api/auth/me");
    showWorkspace(data.user);
  } catch {
    showAuth("login");
  }
}

initializeApp();
