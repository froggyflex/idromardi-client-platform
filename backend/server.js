const express = require("express");
const fs = require("fs");
const path = require("path");

require("./config/env");

const registrationRoutes = require("./routes/registrationRoutes");
const authRoutes = require("./routes/authRoutes");
const portalRoutes = require("./routes/portalRoutes");

const app = express();

app.use(
  "/storage",
  express.static(path.join(process.cwd(), "storage"))
);



app.use((req, res, next) => {
  const origin = req.headers.origin;

  const allowedOrigins = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "https://app.idromardi.it",
    "http://app.idromardi.it"
  ];

  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }

  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET,POST,PUT,PATCH,DELETE,OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

/* =========================
   DEBUG LOGGING (FILE)
========================= */
function logToFile(message) {
  try {
    fs.appendFileSync(
      path.join(__dirname, "debug.log"),
      `[${new Date().toISOString()}] ${message}\n`
    );
  } catch (e) {
    console.error("LOG ERROR:", e);
  }
}

logToFile("BOOTING SERVER: " + __filename);

/* =========================
   REQUEST LOGGER
========================= */
app.use((req, res, next) => {
  logToFile(
    `${req.method} ${req.url} ORIGIN=${req.headers.origin || "none"}`
  );
  next();
});

/* =========================
   CORS (STRONG + SAFE FOR cPANEL)
========================= */
// app.use(
//   cors({
//     origin: true, // reflect origin dynamically
//     credentials: true,
//     methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
//     allowedHeaders: ["Content-Type", "Authorization"],
//   })
// );

// IMPORTANT: handle preflight explicitly
// app.options(
//   /.*/,
//   cors({
//     origin: true,
//     credentials: true,
//     methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
//     allowedHeaders: ["Content-Type", "Authorization"],
//   })
// );

/* =========================
   TIMEOUT HANDLING
========================= */
app.use((req, res, next) => {
  res.setTimeout(
    Number(process.env.HTTP_RESPONSE_TIMEOUT_MS || 15000),
    () => {
      if (!res.headersSent) {
        res
          .status(504)
          .json({ message: "La richiesta ha impiegato troppo tempo." });
      }
    }
  );
  next();
});

app.use("/api/portal/self-readings", require("./routes/customerReadingsRoutes"));
app.use("/api/registration", express.json({ limit: "8kb" }), registrationRoutes);
app.use("/api/auth", express.json({ limit: "8kb" }), authRoutes);
app.use(express.json());

/* =========================
   HEALTH CHECK
========================= */
app.get("/api/health", (_req, res) => {
    res.json({
    status: "ok",
    service: "idromardi-client-api",
    features: {
      forgotPassword: true,
      freeIdentityRegistration: true,
      twoStepPasswordReset: true,
    },
  });
});

app.get("/api/debug", (_req, res) => {
  res.json({
    runningFile: __filename,
    cwd: process.cwd(),
    time: new Date().toISOString()
  });
});



/* =========================
   ROUTES
========================= */
app.use("/api/portal", portalRoutes);

app.get("/api/debug", (_req, res) => {
  res.json({
    runningFile: __filename,
    cwd: process.cwd(),
    time: new Date().toISOString()
  });
});

app.get("/api/debug/storage", (_req, res) => {
  const storageRoot = path.join(process.cwd(), "storage");

  res.json({
    ok: true,
    runningFile: __filename,
    cwd: process.cwd(),
    dirname: __dirname,
    storageRoot,
    storageExists: fs.existsSync(storageRoot),
  });
});

/* =========================
   ERROR HANDLER
========================= */
app.use((err, req, res, _next) => {
  if (res.headersSent) return _next(err);
  if (err.retryAfter) return res.status(503).set("Retry-After", String(err.retryAfter))
    .json({ code: err.code, message: err.publicMessage });
  if (req.path.startsWith("/api/auth/") || req.path.startsWith("/api/registration/")) {
    const category = err.code || err.type || err.name;
    console.error("[Portal authentication]", category);
    logToFile("AUTH ERROR: " + category);
  } else {
    console.error(err);
    logToFile("ERROR: " + err.message);
  }

  res.status(err.statusCode || 500).json({
    message: err.publicMessage || "Errore interno del server.",
  });
});

/* =========================
   START SERVER
========================= */

app.listen(process.env.PORT || 4000, () => {
  console.log(`Idromardi API listening`);
});

module.exports = app;
