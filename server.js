
const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const session = require("express-session");
const promClient = require("prom-client");

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const TASKS_FILE = path.join(DATA_DIR, "tasks.json");

fs.mkdirSync(DATA_DIR, { recursive: true });

for (const file of [USERS_FILE, TASKS_FILE]) {
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, "[]");
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

app.use(express.json({ limit: "20kb" }));

app.use(session({
  name: "veltrix.sid",
  secret: process.env.SESSION_SECRET || "dev-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 8
  }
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
  const end = requestDuration.startTimer({
    method: req.method,
    route: req.path
  });

  res.on("finish", () => {
    end();
    httpRequests.inc({
      method: req.method,
      route: req.path,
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
app.post("/api/auth/signup", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!name || !email || !password) {
      return res.status(400).json({
        error: "All fields are required"
      });
    }

    if (name.length > 60 || email.length > 254) {
      return res.status(400).json({
        error: "Name or email is too long"
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        error: "Enter a valid email address"
      });
    }

    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({
        error: "Password must be 8 to 72 characters"
      });
    }

    const users = readJson(USERS_FILE);

    if (users.some(user => user.email === email)) {
      return res.status(409).json({
        error: "This email is already registered"
      });
    }

    const user = {
      id: crypto.randomUUID(),
      name,
      email,
      passwordHash: await bcrypt.hash(password, 12),
      createdAt: new Date().toISOString()
    };

    users.push(user);
    writeJson(USERS_FILE, users);

    req.session.regenerate(err => {
      if (err) {
        return res.status(500).json({ error: "Session error" });
      }

      req.session.userId = user.id;

      req.session.save(err => {
        if (err) {
          return res.status(500).json({ error: "Session error" });
        }

        res.status(201).json({
          user: { id: user.id, name: user.name, email: user.email }
        });
      });
    });
  } catch {
    res.status(500).json({ error: "Signup failed" });
  }
});

// Login
app.post("/api/auth/login", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const users = readJson(USERS_FILE);
    const user = users.find(item => item.email === email);

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({
        error: "Invalid email or password"
      });
    }

    req.session.regenerate(err => {
      if (err) {
        return res.status(500).json({ error: "Session error" });
      }

      req.session.userId = user.id;

      req.session.save(err => {
        if (err) {
          return res.status(500).json({ error: "Session error" });
        }

        res.json({
          user: { id: user.id, name: user.name, email: user.email }
        });
      });
    });
  } catch {
    res.status(500).json({ error: "Login failed" });
  }
});

// Current logged-in user
app.get("/api/auth/me", (req, res) => {
  const user = readJson(USERS_FILE).find(
    item => item.id === req.session.userId
  );

  if (!user) {
    return res.status(401).json({ error: "Not logged in" });
  }

  res.json({
    user: { id: user.id, name: user.name, email: user.email }
  });
});

// Logout
app.post("/api/auth/logout", (req, res) => {
  req.session.destroy(err => {
    if (err) {
      return res.status(500).json({ error: "Logout failed" });
    }

    res.clearCookie("veltrix.sid");
    res.json({ message: "Logged out successfully" });
  });
});

// All task endpoints require login
app.get("/api/tasks", requireLogin, (req, res) => {
  const tasks = readJson(TASKS_FILE).filter(
    task => task.userId === req.session.userId
  );

  res.json(tasks);
});

app.post("/api/tasks", requireLogin, (req, res) => {
  const title = String(req.body.title || "").trim();
  const assignee = String(req.body.assignee || "").trim();

  if (!title) {
    return res.status(400).json({
      error: "Task title is required"
    });
  }

  if (title.length > 100 || assignee.length > 50) {
    return res.status(400).json({
      error: "Task details are too long"
    });
  }

  const tasks = readJson(TASKS_FILE);

  const task = {
    id: crypto.randomUUID(),
    userId: req.session.userId,
    title,
    assignee,
    status: "Todo",
    createdAt: new Date().toISOString()
  };

  tasks.unshift(task);
  writeJson(TASKS_FILE, tasks);

  res.status(201).json(task);
});

app.patch("/api/tasks/:id", requireLogin, (req, res) => {
  const tasks = readJson(TASKS_FILE);

  const task = tasks.find(item =>
    item.id === req.params.id &&
    item.userId === req.session.userId
  );

  if (!task) {
    return res.status(404).json({ error: "Task not found" });
  }

  const allowed = ["Todo", "In Progress", "Completed"];

  if (req.body.status && !allowed.includes(req.body.status)) {
    return res.status(400).json({ error: "Invalid task status" });
  }

  if (req.body.title !== undefined) {
    const title = String(req.body.title).trim();

    if (!title || title.length > 100) {
      return res.status(400).json({ error: "Invalid task title" });
    }

    task.title = title;
  }

  if (req.body.assignee !== undefined) {
    const assignee = String(req.body.assignee).trim();

    if (assignee.length > 50) {
      return res.status(400).json({ error: "Assignee name is too long" });
    }

    task.assignee = assignee;
  }

  if (req.body.status) {
    task.status = req.body.status;
  }

  writeJson(TASKS_FILE, tasks);
  res.json(task);
});

app.delete("/api/tasks/:id", requireLogin, (req, res) => {
  const tasks = readJson(TASKS_FILE);

  const next = tasks.filter(task =>
    !(task.id === req.params.id &&
      task.userId === req.session.userId)
  );

  if (next.length === tasks.length) {
    return res.status(404).json({ error: "Task not found" });
  }

  writeJson(TASKS_FILE, next);
  res.status(204).end();
});

if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`VELTRIX listening on ${PORT}`);
  });
}

module.exports = app;
