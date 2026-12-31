import express from "express";
import cors from "cors";
import { config } from "./config/env.ts";
import ingestRoutes from "./routes/ingest.routes.js";
import chatRoutes from "./routes/chat.routes.js";
import chatsRoutes from "./routes/chats.routes.js";

const app = express();

// Behind a proxy (Render, Nginx) the client IP arrives in X-Forwarded-For.
// Set TRUST_PROXY=1 in production so rate limiting sees real client IPs.
if (config.trustProxy) app.set("trust proxy", config.trustProxy);

app.use(cors());
app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "rag-repo-agent-backend" });
});

app.use("/ingest", ingestRoutes);
app.use("/chat", chatRoutes);
app.use("/chats", chatsRoutes);

app.listen(config.port, (err) => {
  if (err) {
    console.error(
      `Failed to start server on port ${config.port}:`,
      err.message,
    );
    process.exit(1);
  }
  console.log(`Server running on port ${config.port}`);
});
