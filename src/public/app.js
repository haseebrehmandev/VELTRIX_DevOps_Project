
const $ = (id) => document.getElementById(id);

const statuses = ["Todo", "In Progress", "Completed"];
const projectStatuses = ["Planning", "Active", "On Hold", "Completed"];

let currentUser = null;
let authMode = "login";
let editingProjectId = null;
let isSubmittingProject = false;
let isSubmittingTask = false;

// ======================================
// API REQUEST HANDLER
// ======================================

async function request(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options
  });

  if (response.status === 204) return null;

  const text = await response.text();
  let data = {};

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }

  if (!response.ok) {
    throw new Error(
      data.error || `Request failed: ${response.status}`
    );
  }

  return data;
}

// ======================================
// SECURITY / HTML
// ======================================

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}

function normalizeText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

function setMessage(id, message, isError = false) {
  const element = $(id);

  if (!element) return;

  element.textContent = message;
  element.classList.toggle("error-message", isError);
  element.classList.toggle("success-message", !isError);
}

function setButtonLoading(button, loading, originalText) {
  if (!button) return;

  button.disabled = loading;
  button.textContent = loading ? "Please wait..." : originalText;
}

// ======================================
// VALIDATION HELPERS
// ======================================

function validateName(value) {
  const name = normalizeText(value);

  if (name.length < 2 || name.length > 80) {
    return "Name must be between 2 and 80 characters.";
  }

  if (!/\p{L}/u.test(name)) {
    return "Name must contain at least one letter.";
  }

  return null;
}

function validateEmail(value) {
  const email = String(value ?? "").trim().toLowerCase();

  if (!email || email.length > 254) {
    return "Enter a valid email address.";
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Enter a valid email address.";
  }

  return null;
}

function validatePassword(value) {
  if (typeof value !== "string" || value.length < 8) {
    return "Password must be at least 8 characters.";
  }

  if (value.length > 72) {
    return "Password must not exceed 72 characters.";
  }

  return null;
}

function validateProjectName(value) {
  const name = normalizeText(value);

  if (name.length < 3 || name.length > 100) {
    return "Project name must be 3 to 100 characters.";
  }

  if (!/\p{L}/u.test(name)) {
    return "Project name must contain at least one letter.";
  }

  return null;
}

function validateProjectDates(startDate, endDate) {
  function validDate(value) {
    if (!value) return true;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }

    const date = new Date(value + "T00:00:00.000Z");

    return !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value;
  }

  if (!validDate(startDate) || !validDate(endDate)) {
    return "Please enter valid project dates.";
  }

  if (startDate && endDate && endDate < startDate) {
    return "End date cannot be before start date.";
  }

  return null;
}

function validateProjectPayload(payload) {
  const nameError = validateProjectName(payload.name);
  if (nameError) return nameError;

  if (payload.description.length > 500) {
    return "Description cannot exceed 500 characters.";
  }

  if (!projectStatuses.includes(payload.status)) {
    return "Please select a valid project status.";
  }

  return validateProjectDates(
    payload.startDate,
    payload.endDate
  );
}

// ======================================
// AUTHENTICATION
// ======================================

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

  setMessage("auth-message", "");
}

function showWorkspace(user) {
  currentUser = user;

  $("auth-screen").hidden = true;
  $("workspace").hidden = false;

  $("user-name").textContent = user.name;
  $("user-email").textContent = user.email;

  Promise.allSettled([
    loadTasks(),
    loadProjects()
  ]).then(results => {
    if (results[0].status === "rejected") {
      $("task-list").textContent = "Unable to load tasks.";
    }

    if (results[1].status === "rejected") {
      $("project-list").textContent = "Unable to load projects.";
    }
  });
}

$("switch-auth").addEventListener("click", () => {
  showAuth(authMode === "login" ? "signup" : "login");
});

// ======================================
// SIGNUP
// ======================================

$("signup-form").addEventListener("submit", async e => {
  e.preventDefault();

  const name = normalizeText($("signup-name").value);
  const email = $("signup-email").value.trim().toLowerCase();
  const password = $("signup-password").value;

  const nameError = validateName(name);
  if (nameError) {
    setMessage("auth-message", nameError, true);
    return;
  }

  const emailError = validateEmail(email);
  if (emailError) {
    setMessage("auth-message", emailError, true);
    return;
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    setMessage("auth-message", passwordError, true);
    return;
  }

  const button = $("signup-form").querySelector(
    "button[type=submit]"
  );

  setButtonLoading(button, true, "Sign Up");
  setMessage("auth-message", "Creating account...");

  try {
    const data = await request("/api/auth/signup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        name,
        email,
        password
      })
    });

    if (!data.user) {
      throw new Error("Invalid server response.");
    }

    $("signup-form").reset();
    showWorkspace(data.user);

  } catch (err) {
    setMessage("auth-message", err.message, true);
  } finally {
    setButtonLoading(button, false, "Sign Up");
  }
});

// ======================================
// LOGIN
// ======================================

$("login-form").addEventListener("submit", async e => {
  e.preventDefault();

  const email = $("login-email").value.trim().toLowerCase();
  const password = $("login-password").value;

  const emailError = validateEmail(email);
  if (emailError) {
    setMessage("auth-message", emailError, true);
    return;
  }

  if (!password) {
    setMessage("auth-message", "Please enter your password.", true);
    return;
  }

  const button = $("login-form").querySelector(
    "button[type=submit]"
  );

  setButtonLoading(button, true, "Login");
  setMessage("auth-message", "Logging in...");

  try {
    const data = await request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email,
        password
      })
    });

    if (!data.user) {
      throw new Error("Invalid server response.");
    }

    $("login-form").reset();
    showWorkspace(data.user);

  } catch (err) {
    setMessage("auth-message", err.message, true);
  } finally {
    setButtonLoading(button, false, "Login");
  }
});

// ======================================
// LOGOUT
// ======================================

$("logout-button").addEventListener("click", async () => {
  const button = $("logout-button");
  button.disabled = true;

  try {
    await request("/api/auth/logout", {
      method: "POST"
    });

    currentUser = null;

    resetProjectForm();
    $("task-form").reset();

    showAuth("login");

  } catch (err) {
    alert(err.message);
  } finally {
    button.disabled = false;
  }
});

// ======================================
// LOAD TASKS
// ======================================

async function loadTasks() {
  const tasks = await request("/api/tasks");

  if (!Array.isArray(tasks)) {
    throw new Error("Invalid tasks response.");
  }

  $("total").textContent = tasks.length;

  $("todo").textContent =
    tasks.filter(t => t.status === "Todo").length;

  $("progress").textContent =
    tasks.filter(t => t.status === "In Progress").length;

  $("completed").textContent =
    tasks.filter(t => t.status === "Completed").length;

  $("task-list").innerHTML = tasks.length
    ? tasks.map(t => {
        const taskStatus = statuses.includes(t.status)
          ? t.status
          : "Todo";

        return `
          <div class="task-row">
            <div class="task-info">
              <b>${escapeHtml(t.title)}</b>

              <small>
                Assigned to: ${escapeHtml(t.assignee || "Unassigned")}
              </small>

              ${t.projectName
                ? `<small>Project: ${escapeHtml(t.projectName)}</small>`
                : ""}
            </div>

            <select
              aria-label="Task status"
              data-id="${escapeHtml(t.id)}"
              data-previous="${escapeHtml(taskStatus)}"
            >
              ${statuses.map(s => `
                <option value="${escapeHtml(s)}"
                  ${s === taskStatus ? "selected" : ""}>
                  ${escapeHtml(s)}
                </option>
              `).join("")}
            </select>

            <button
              type="button"
              class="delete"
              data-delete="${escapeHtml(t.id)}">
              Delete
            </button>
          </div>
        `;
      }).join("")
    : '<p class="empty">No tasks yet. Add your first task above.</p>';

  return tasks;
}

// ======================================
// PROJECT MANAGEMENT
// ======================================

// LOAD PROJECTS

async function loadProjects() {
  const projects = await request("/api/projects");

  if (!Array.isArray(projects)) {
    throw new Error("Invalid projects response.");
  }

  $("project-count").textContent =
    `${projects.length} project${projects.length === 1 ? "" : "s"}`;

  $("project-list").innerHTML = projects.length
    ? projects.map(project => {
        const status = projectStatuses.includes(project.status)
          ? project.status
          : "Planning";

        const statusClass = status
          .toLowerCase()
          .replace(/\s+/g, "-");

        const progress = Math.max(
          0,
          Math.min(100, Number(project.progress) || 0)
        );

        return `
          <article class="project-card">

            <div class="project-card-top">

              <span class="status-tag ${statusClass}">
                ${escapeHtml(status)}
              </span>

              <div class="project-actions">

                <button
                  type="button"
                  class="edit-button"
                  data-edit-project="${escapeHtml(project.id)}">
                  Edit
                </button>

                <button
                  type="button"
                  class="delete"
                  data-delete-project="${escapeHtml(project.id)}">
                  Delete
                </button>

              </div>
            </div>

            <h3>${escapeHtml(project.name)}</h3>

            <p class="project-description">
              ${escapeHtml(
                project.description || "No description provided."
              )}
            </p>

            <div class="project-dates">
              <span>
                Start: ${escapeHtml(project.startDate || "Not set")}
              </span>

              <span>
                End: ${escapeHtml(project.endDate || "Not set")}
              </span>
            </div>

            <div class="progress-label">
              <span>Project progress</span>
              <strong>${progress}%</strong>
            </div>

            <div
              class="progress-track"
              role="progressbar"
              aria-valuenow="${progress}"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-label="Project progress">

              <span style="width:${progress}%"></span>

            </div>

            <div class="project-meta">
              <span>${Number(project.totalTasks) || 0} tasks</span>

              <span>
                ${Number(project.completedTasks) || 0} completed
              </span>
            </div>

          </article>
        `;
      }).join("")
    : '<p class="empty project-empty">No projects yet. Create your first project above.</p>';

  // UPDATE TASK PROJECT DROPDOWN

  const selector = $("task-project");

  if (selector) {
    const selectedValue = selector.value;

    selector.innerHTML =
      '<option value="">No project</option>' +
      projects.map(project => `
        <option value="${escapeHtml(project.id)}">
          ${escapeHtml(project.name)}
        </option>
      `).join("");

    if (projects.some(p => p.id === selectedValue)) {
      selector.value = selectedValue;
    }
  }

  return projects;
}

// RESET PROJECT FORM

function resetProjectForm() {
  editingProjectId = null;

  $("project-form").reset();

  $("project-form-title").textContent = "Create a project";
  $("project-submit").textContent = "+ Create Project";

  $("project-cancel").hidden = true;

  setMessage("project-message", "");
}

// CREATE / UPDATE PROJECT

$("project-form").addEventListener("submit", async e => {
  e.preventDefault();

  if (isSubmittingProject) return;

  const payload = {
    name: normalizeText($("project-name").value),
    description: $("project-description").value.trim(),
    startDate: $("project-start").value || null,
    endDate: $("project-end").value || null,
    status: $("project-status").value
  };

  const validationError = validateProjectPayload(payload);

  if (validationError) {
    setMessage("project-message", validationError, true);
    return;
  }

  const button = $("project-submit");
  const originalText = button.textContent;

  isSubmittingProject = true;
  setButtonLoading(button, true, originalText);

  try {
    const url = editingProjectId
      ? `/api/projects/${encodeURIComponent(editingProjectId)}`
      : "/api/projects";

    await request(url, {
      method: editingProjectId ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    resetProjectForm();

    await loadProjects();
    await loadTasks();

    setMessage("project-message", "Project saved successfully.");

  } catch (err) {
    setMessage("project-message", err.message, true);
  } finally {
    isSubmittingProject = false;
    button.disabled = false;

    if (!editingProjectId) {
      button.textContent = "+ Create Project";
    } else {
      button.textContent = originalText;
    }
  }
});

// CANCEL PROJECT EDIT

$("project-cancel").addEventListener("click", resetProjectForm);

// PROJECT EDIT / DELETE

$("project-list").addEventListener("click", async e => {
  const editButton = e.target.closest("[data-edit-project]");
  const deleteButton = e.target.closest("[data-delete-project]");

  // EDIT PROJECT

  if (editButton) {
    try {
      editButton.disabled = true;

      const projects = await request("/api/projects");

      const project = projects.find(
        p => p.id === editButton.dataset.editProject
      );

      if (!project) {
        throw new Error("Project not found.");
      }

      editingProjectId = project.id;

      $("project-name").value = project.name || "";
      $("project-description").value = project.description || "";
      $("project-start").value = project.startDate || "";
      $("project-end").value = project.endDate || "";
      $("project-status").value = project.status || "Planning";

      $("project-form-title").textContent = "Edit project";
      $("project-submit").textContent = "Save Changes";
      $("project-cancel").hidden = false;

      setMessage("project-message", "");

      $("project-form").scrollIntoView({
        behavior: "smooth",
        block: "center"
      });

    } catch (err) {
      alert(err.message);
    } finally {
      editButton.disabled = false;
    }

    return;
  }

  // DELETE PROJECT

  if (deleteButton) {
    if (!confirm(
      "Delete this project? Its tasks will remain, but will no longer be linked to it."
    )) return;

    deleteButton.disabled = true;

    try {
      await request(
        `/api/projects/${encodeURIComponent(
          deleteButton.dataset.deleteProject
        )}`,
        { method: "DELETE" }
      );

      if (
        editingProjectId === deleteButton.dataset.deleteProject
      ) {
        resetProjectForm();
      }

      await Promise.all([
        loadProjects(),
        loadTasks()
      ]);

    } catch (err) {
      alert(err.message);
    } finally {
      deleteButton.disabled = false;
    }
  }
});

// ======================================
// ADD TASK
// ======================================

$("task-form").addEventListener("submit", async e => {
  e.preventDefault();

  if (isSubmittingTask) return;

  const title = normalizeText($("title").value);
  const assignee = normalizeText($("assignee").value);
  const projectId = $("task-project").value || null;

  if (!title) {
    alert("Task title is required.");
    return;
  }

  if (title.length > 200) {
    alert("Task title cannot exceed 200 characters.");
    return;
  }

  if (assignee.length > 100) {
    alert("Assignee name cannot exceed 100 characters.");
    return;
  }

  const button = $("task-form").querySelector(
    "button[type=submit]"
  );

  const originalText = button.textContent;

  isSubmittingTask = true;
  setButtonLoading(button, true, originalText);

  try {
    await request("/api/tasks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        title,
        assignee,
        projectId
      })
    });

    $("task-form").reset();

    await Promise.all([
      loadTasks(),
      loadProjects()
    ]);

  } catch (err) {
    alert(err.message);
  } finally {
    isSubmittingTask = false;
    button.disabled = false;
    button.textContent = originalText;
  }
});

// ======================================
// UPDATE TASK STATUS
// ======================================

$("task-list").addEventListener("change", async e => {
  const select = e.target;

  if (!select.matches("select[data-id]")) return;

  const newStatus = select.value;
  const previousStatus = select.dataset.previous;

  if (!statuses.includes(newStatus)) {
    select.value = previousStatus;
    return;
  }

  select.disabled = true;

  try {
    await request(
      `/api/tasks/${encodeURIComponent(select.dataset.id)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          status: newStatus
        })
      }
    );

    select.dataset.previous = newStatus;

    await Promise.all([
      loadTasks(),
      loadProjects()
    ]);

  } catch (err) {
    select.value = previousStatus;
    alert(err.message);
  } finally {
    select.disabled = false;
  }
});

// ======================================
// DELETE TASK
// ======================================

$("task-list").addEventListener("click", async e => {
  const button = e.target.closest("button[data-delete]");

  if (!button) return;

  if (!confirm("Are you sure you want to delete this task?")) {
    return;
  }

  button.disabled = true;

  try {
    await request(
      `/api/tasks/${encodeURIComponent(button.dataset.delete)}`,
      { method: "DELETE" }
    );

    await Promise.all([
      loadTasks(),
      loadProjects()
    ]);

  } catch (err) {
    alert(err.message);
  } finally {
    button.disabled = false;
  }
});

// ======================================
// APP VERSION
// ======================================

request("/health")
  .then(data => {
    $("version").textContent =
      `App version: ${data.version}`;
  })
  .catch(() => {
    $("version").textContent = "App version unavailable";
  });

// ======================================
// NAVIGATION
// ======================================

document.querySelectorAll(".nav[data-nav]").forEach(link => {
  link.addEventListener("click", () => {
    document.querySelectorAll(".nav[data-nav]").forEach(item => {
      item.classList.remove("active");
    });

    link.classList.add("active");
  });
});

// ======================================
// CHECK EXISTING LOGIN SESSION
// ======================================

async function initializeApp() {
  try {
    const data = await request("/api/auth/me");

    if (!data.user) {
      throw new Error("No active session");
    }

    showWorkspace(data.user);

  } catch {
    showAuth("login");
  }
}

initializeApp();
