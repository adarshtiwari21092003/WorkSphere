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

    const by_status: Record<string, number> = {};
    const by_priority: Record<string, number> = {};
    const projects = new Set<string>();

    let assigned_tasks = 0;
    let unassigned_tasks = 0;
    let completed_tasks = 0;

    for (const task of tasks) {
      by_status[task.status] = (by_status[task.status] || 0) + 1;
      by_priority[task.priority] =
        (by_priority[task.priority] || 0) + 1;

      projects.add(task.projectId);

      if (task.assigneeId) {
        assigned_tasks++;
      } else {
        unassigned_tasks++;
      }

      if (task.status === "DONE") {
        completed_tasks++;
      }
    }

    const completion_rate_percent =
      total === 0
        ? 0
        : Math.round((completed_tasks / total) * 100);

    res.status(200).json({
      total_tasks: total,
      by_status,
      completion_rate_percent,
      unique_projects: projects.size,
      by_priority,
      assigned_tasks,
      unassigned_tasks,
    });
  } catch (error) {
    console.error(
      "[ANALYTICS_ERROR]",
      error instanceof Error ? error.message : "Unknown error",
    );

    res.status(500).json({
      error: "ANALYTICS_FAILED",
      message: "Unable to calculate analytics summary.",
    });
  }
});
