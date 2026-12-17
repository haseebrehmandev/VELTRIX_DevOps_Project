
const express = require("express");
const path = require("path");
const bcrypt = require("bcryptjs");
const session = require("cookie-session");
const promClient = require("prom-client");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

const { SUPABASE_URL, SUPABASE_SECRET_KEY, SESSION_SECRET } = process.env;

if (require.main === module) {
  for (const name of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SESSION_SECRET"]) {
    if (!process.env[name]) {
      console.error(`Missing environment variable: ${name}`);
      process.exit(1);
    }
  }
}

const db = SUPABASE_URL && SUPABASE_SECRET_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
  : null;

// Runs a Supabase query and throws on error
async function run(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// Express 4 does not catch async errors by itself
const handle = fn => (req, res, next) => fn(req, res, next).catch(next);

const publicUser = user => ({ id: user.id, name: user.name, email: user.email });
const TASK_FIELDS = "id, title, assignee, status, projectId:project_id, createdAt:created_at";
const PROJECT_FIELDS = "id, name, description, status, startDate:start_date, endDate:end_date, createdAt:created_at";
const PROJECT_STATUSES = ["Planning", "Active", "On Hold", "Completed"];
const isUuid = value => /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

app.use(express.json({ limit: "20kb" }));

// The session lives in a signed cookie, so any pod can serve any user.
app.use(session({
  name: "veltrix.sid",
  secret: SESSION_SECRET || "test-only-secret",
  httpOnly: true,
  sameSite: "lax",
  maxAge: 1000 * 60 * 60 * 8
}));

app.use(express.static(path.join(__dirname, "public")));

// Prometheus monitoring
const register = new promClient.Registry();
promClient.collectDefaultMetrics({ register });

const httpRequests = new promClient.Counter({
  name: "veltrix_http_requests_total",
  help: "Total HTTP requests received by VELTRIX",
  labelNames: ["method", "route", "status"],
  registers: [register]
});

const requestDuration = new promClient.Histogram({
  name: "veltrix_http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route"],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2],
  registers: [register]
});

app.use((req, res, next) => {
  const end = requestDuration.startTimer({ method: req.method });

  res.on("finish", () => {
    const route = req.route ? req.route.path : "other";
    end({ route });
    httpRequests.inc({
      method: req.method,
      route,
      status: String(res.statusCode)
    });
  });

  next();
});

function requireLogin(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({
      error: "Please login first"
    });
  }

  next();
}

// Public health and metrics endpoints
app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    app: "VELTRIX",
    version: process.env.APP_VERSION || "1.0.0"
  });
});

app.get("/metrics", async (_req, res) => {
  res.set("Content-Type", register.contentType);
  res.end(await register.metrics());
});

// Signup
app.post("/api/auth/signup", handle(async (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (!name || !email || !password) {
    return res.status(400).json({ error: "All fields are required" });
  }

  if (name.length > 80 || email.length > 254) {
    return res.status(400).json({ error: "Name or email is too long" });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid email address" });
  }

  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: "Password must be 8 to 72 characters" });
  }

  const { data: user, error } = await db.from("app_users")
    .insert({ name, email, password_hash: await bcrypt.hash(password, 12) })
    .select()
    .single();

  if (error?.code === "23505") {
    return res.status(409).json({ error: "This email is already registered" });
  }
  if (error) throw error;

  req.session.userId = user.id;
  res.status(201).json({ user: publicUser(user) });
}));

// Login
app.post("/api/auth/login", handle(async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  const user = await run(db.from("app_users").select().eq("email", email).maybeSingle());

  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  req.session.userId = user.id;
  res.json({ user: publicUser(user) });
}));

// Current logged-in user
app.get("/api/auth/me", handle(async (req, res) => {
  const user = req.session.userId
    ? await run(db.from("app_users").select().eq("id", req.session.userId).maybeSingle())
    : null;

  if (!user) {
    return res.status(401).json({ error: "Not logged in" });
  }

  res.json({ user: publicUser(user) });
}));

// Logout
app.post("/api/auth/logout", (req, res) => {
  req.session = null;
  res.json({ message: "Logged out successfully" });
});

// Returns the project only if it belongs to this user
async function findProject(id, userId) {
  if (!isUuid(String(id))) return null;
  return run(db.from("projects").select("id, name")
    .eq("id", id).eq("owner_id", userId).maybeSingle());
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function parseProject(body) {
  const project = {
    name: String(body.name || "").trim(),
    description: String(body.description || "").trim(),
    start_date: body.startDate || null,
    end_date: body.endDate || null,
    status: body.status || "Planning"
  };

  if (project.name.length < 3 || project.name.length > 100) {
    return { error: "Project name must be 3 to 100 characters" };
  }
  if (project.description.length > 500) {
    return { error: "Description cannot exceed 500 characters" };
  }
  if (!PROJECT_STATUSES.includes(project.status)) {
    return { error: "Invalid project status" };
  }
  if ([project.start_date, project.end_date].some(d => d && !isDate(d))) {
    return { error: "Invalid project date" };
  }
  if (project.start_date && project.end_date && project.end_date < project.start_date) {
    return { error: "End date cannot be before start date" };
  }

  return { project };
}

// Projects
app.get("/api/projects", requireLogin, handle(async (req, res) => {
  const [projects, tasks] = await Promise.all([
    run(db.from("projects").select(PROJECT_FIELDS)
      .eq("owner_id", req.session.userId)
      .order("created_at", { ascending: false })),
    run(db.from("tasks").select("project_id, status").eq("user_id", req.session.userId))
  ]);

  res.json(projects.map(project => {
    const own = tasks.filter(task => task.project_id === project.id);
    const completed = own.filter(task => task.status === "Completed").length;

    return {
      ...project,
      totalTasks: own.length,
      completedTasks: completed,
      progress: own.length ? Math.round((completed / own.length) * 100) : 0
    };
  }));
}));

app.post("/api/projects", requireLogin, handle(async (req, res) => {
  const { project, error } = parseProject(req.body);
  if (error) return res.status(400).json({ error });

  res.status(201).json(await run(db.from("projects")
    .insert({ ...project, owner_id: req.session.userId })
    .select(PROJECT_FIELDS)
    .single()));
}));

app.patch("/api/projects/:id", requireLogin, handle(async (req, res) => {
  const { project, error } = parseProject(req.body);
  if (error) return res.status(400).json({ error });

  const updated = isUuid(req.params.id)
    ? await run(db.from("projects").update(project)
      .eq("id", req.params.id)
      .eq("owner_id", req.session.userId)
      .select(PROJECT_FIELDS)
      .maybeSingle())
    : null;

  if (!updated) return res.status(404).json({ error: "Project not found" });
  res.json(updated);
}));

app.delete("/api/projects/:id", requireLogin, handle(async (req, res) => {
  const deleted = isUuid(req.params.id)
    ? await run(db.from("projects").delete()
      .eq("id", req.params.id)
      .eq("owner_id", req.session.userId)
      .select("id"))
    : [];

  if (!deleted.length) return res.status(404).json({ error: "Project not found" });
  res.status(204).end();
}));

// All task endpoints require login
app.get("/api/tasks", requireLogin, handle(async (req, res) => {
  const [tasks, projects] = await Promise.all([
    run(db.from("tasks").select(TASK_FIELDS)
      .eq("user_id", req.session.userId)
      .order("created_at", { ascending: false })),
    run(db.from("projects").select("id, name").eq("owner_id", req.session.userId))
  ]);

  const names = new Map(projects.map(p => [p.id, p.name]));
  res.json(tasks.map(t => ({ ...t, projectName: names.get(t.projectId) || null })));
}));

app.post("/api/tasks", requireLogin, handle(async (req, res) => {
  const title = String(req.body.title || "").trim();
  const assignee = String(req.body.assignee || "").trim();

  if (!title) {
    return res.status(400).json({ error: "Task title is required" });
  }

  if (title.length > 200 || assignee.length > 100) {
    return res.status(400).json({ error: "Task details are too long" });
  }

  const projectId = req.body.projectId || null;

  if (projectId && !(await findProject(projectId, req.session.userId))) {
    return res.status(400).json({ error: "Selected project was not found" });
  }

  const task = await run(db.from("tasks")
    .insert({ user_id: req.session.userId, project_id: projectId, title, assignee })
    .select(TASK_FIELDS)
    .single());

  res.status(201).json(task);
}));

app.patch("/api/tasks/:id", requireLogin, handle(async (req, res) => {
  const changes = {};
  const allowed = ["Todo", "In Progress", "Completed"];

  if (req.body.status) {
    if (!allowed.includes(req.body.status)) {
      return res.status(400).json({ error: "Invalid task status" });
    }
    changes.status = req.body.status;
  }

  if (req.body.title !== undefined) {
    const title = String(req.body.title).trim();
    if (!title || title.length > 200) {
      return res.status(400).json({ error: "Invalid task title" });
    }
    changes.title = title;
  }

  if (req.body.assignee !== undefined) {
    const assignee = String(req.body.assignee).trim();
    if (assignee.length > 100) {
      return res.status(400).json({ error: "Assignee name is too long" });
    }
    changes.assignee = assignee;
  }

  if (!Object.keys(changes).length) {
    return res.status(400).json({ error: "Nothing to update" });
  }

  const task = isUuid(req.params.id)
    ? await run(db.from("tasks").update(changes)
      .eq("id", req.params.id)
      .eq("user_id", req.session.userId)
      .select(TASK_FIELDS)
      .maybeSingle())
    : null;

  if (!task) {
    return res.status(404).json({ error: "Task not found" });
  }

  res.json(task);
}));

app.delete("/api/tasks/:id", requireLogin, handle(async (req, res) => {
  const deleted = isUuid(req.params.id)
    ? await run(db.from("tasks").delete()
      .eq("id", req.params.id)
      .eq("user_id", req.session.userId)
      .select("id"))
    : [];

  if (!deleted.length) {
    return res.status(404).json({ error: "Task not found" });
  }

  res.status(204).end();
}));

app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: "Something went wrong" });
});

if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`VELTRIX listening on ${PORT}`);
  });
}

module.exports = app;
