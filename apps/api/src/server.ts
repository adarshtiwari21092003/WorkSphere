import path from "node:path";
import dotenv from "dotenv";

dotenv.config({
  path: path.resolve(process.cwd(), "../../.env"),
  override: true,
});

async function startServer() {
  const { app } = await import("./app");
  const { prisma } = await import("./lib/prisma");

  const PORT = Number(process.env.PORT || 4000);

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[WorkSphere API] Listening on port ${PORT}`);
    console.log(`[WorkSphere API] Allowed web origin: ${process.env.WEB_ORIGIN}`);
  });

  async function shutdown(signal: string) {
    console.log(`[WorkSphere API] ${signal} received. Shutting down.`);

    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });

    setTimeout(() => process.exit(1), 10000).unref();
  }

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

startServer().catch((error) => {
  console.error("[WorkSphere API STARTUP ERROR]", error);
  process.exit(1);
});
