import { Router } from "express";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganization } from "../middleware/auth";

export const analyticsRouter = Router();

const MAX_ANALYTICS_TASKS = 10000;

analyticsRouter.use(requireAuth);
analyticsRouter.use(requireOrganization);

analyticsRouter.get("/summary", async (req, res) => {
  const organizationId = req.organizationId;

  if (!organizationId) {
    res.status(400).json({
      error: "ORGANIZATION_REQUIRED",
      message: "A valid organization is required.",
    });
    return;
  }

  const serviceUrl = process.env.ANALYTICS_SERVICE_URL;
  const serviceKey = process.env.ANALYTICS_API_KEY;

  if (!serviceUrl || !serviceKey) {
    res.status(503).json({
      error: "ANALYTICS_NOT_CONFIGURED",
      message: "Analytics service configuration is unavailable.",
    });
    return;
  }

  try {
    const where = {
      project: {
        organizationId,
      },
    };

    const total = await prisma.task.count({ where });

    if (total > MAX_ANALYTICS_TASKS) {
      res.status(413).json({
        error: "ANALYTICS_TASK_LIMIT",
        message: `Analytics supports up to ${MAX_ANALYTICS_TASKS} tasks per request.`,
      });
      return;
    }

    const tasks = await prisma.task.findMany({
      where,
      select: {
        status: true,
        priority: true,
        projectId: true,
        assigneeId: true,
      },
    });

    const response = await fetch(
      `${serviceUrl.replace(/\/+$/, "")}/v1/analytics/summary`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Service-Key": serviceKey,
        },
        body: JSON.stringify({
          tasks: tasks.map((task) => ({
            status: task.status,
            priority: task.priority,
            project_id: task.projectId,
            assignee_id: task.assigneeId,
          })),
        }),
        signal: AbortSignal.timeout(5000),
      },
    );

    if (!response.ok) {
      console.error(
        `[ANALYTICS_UPSTREAM] Service returned HTTP ${response.status}`,
      );

      res.status(502).json({
        error: "ANALYTICS_SERVICE_ERROR",
        message: "Unable to retrieve analytics summary.",
      });
      return;
    }

    const summary = await response.json();
    res.status(200).json(summary);
  } catch (error) {
    console.error(
      "[ANALYTICS_ERROR]",
      error instanceof Error ? error.message : "Unknown error",
    );

    res.status(503).json({
      error: "ANALYTICS_UNAVAILABLE",
      message: "Analytics is temporarily unavailable.",
    });
  }
});
