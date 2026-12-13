import { Router } from "express";
import { OrgRole, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  requireAuth,
  requireOrganization,
  requireRoles,
} from "../middleware/auth";

export const workspaceRouter = Router();

workspaceRouter.use(requireAuth);
workspaceRouter.use(requireOrganization);

const managers = [
  OrgRole.OWNER,
  OrgRole.ADMIN,
  OrgRole.PROJECT_MANAGER,
];

const staff = [...managers, OrgRole.MEMBER];
const elevated = [...managers, OrgRole.AUDITOR];

function invalid(res: any, issues: unknown) {
  res.status(400).json({
    error: "VALIDATION_ERROR",
    message: "Please check the supplied details.",
    issues,
  });
}

async function logChange(
  organizationId: string,
  actorId: string,
  action: string,
  resourceType: string,
  resourceId: string,
  metadata: Prisma.InputJsonValue = {},
) {
  await prisma.$transaction([
    prisma.activityLog.create({
      data: {
        organizationId,
        actorId,
        action,
        details: metadata,
        ...(resourceType === "Project" ? { projectId: resourceId } : {}),
      },
    }),
    prisma.auditLog.create({
      data: {
        organizationId,
        actorId,
        action,
        resourceType,
        resourceId,
        metadata,
      },
    }),
  ]);
}

/* =========================
   MILESTONES
========================= */

const milestoneSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(5000).nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
}).strict();

workspaceRouter.get("/milestones", async (req, res) => {
  const projectId = req.query.projectId;

  if (typeof projectId !== "string" || !projectId) {
    res.status(400).json({ error: "PROJECT_ID_REQUIRED" });
    return;
  }

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      organizationId: req.organizationId!,
    },
    select: { id: true },
  });

  if (!project) {
    res.status(404).json({ error: "PROJECT_NOT_FOUND" });
    return;
  }

  const milestones = await prisma.milestone.findMany({
    where: { projectId },
    include: {
      _count: { select: { tasks: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  res.json({ milestones, total: milestones.length });
});

workspaceRouter.post(
  "/milestones",
  requireRoles(...managers),
  async (req, res) => {
    const parsed = milestoneSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.issues);

    const input = parsed.data;
    const project = await prisma.project.findFirst({
      where: {
        id: input.projectId,
        organizationId: req.organizationId!,
      },
      select: { id: true },
    });

    if (!project) {
      res.status(404).json({ error: "PROJECT_NOT_FOUND" });
      return;
    }

    const milestone = await prisma.milestone.create({
      data: {
        projectId: project.id,
        name: input.name,
        description: input.description ?? null,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
      },
    });

    await logChange(
      req.organizationId!,
      req.auth!.userId,
      "MILESTONE_CREATED",
      "Project",
      project.id,
      { milestoneId: milestone.id, name: milestone.name },
    );

    res.status(201).json({ milestone });
  },
);

workspaceRouter.patch(
  "/milestones/:id",
  requireRoles(...managers),
  async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      description: z.string().trim().max(5000).nullable().optional(),
      dueDate: z.string().datetime().nullable().optional(),
      completed: z.boolean().optional(),
    }).strict();

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.issues);

    if (!Object.keys(parsed.data).length) {
      res.status(400).json({ error: "EMPTY_UPDATE" });
      return;
    }

    const existing = await prisma.milestone.findFirst({
      where: {
        id: req.params.id,
        project: { organizationId: req.organizationId! },
      },
      select: { id: true, projectId: true },
    });

    if (!existing) {
      res.status(404).json({ error: "MILESTONE_NOT_FOUND" });
      return;
    }

    const input = parsed.data;
    const milestone = await prisma.milestone.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.dueDate !== undefined
          ? { dueDate: input.dueDate ? new Date(input.dueDate) : null }
          : {}),
        ...(input.completed !== undefined
          ? { completedAt: input.completed ? new Date() : null }
          : {}),
      },
    });

    await logChange(
      req.organizationId!,
      req.auth!.userId,
      "MILESTONE_UPDATED",
      "Project",
      existing.projectId,
      { milestoneId: milestone.id, changedFields: Object.keys(input) },
    );

    res.json({ milestone });
  },
);

workspaceRouter.delete(
  "/milestones/:id",
  requireRoles(...managers),
  async (req, res) => {
    const existing = await prisma.milestone.findFirst({
      where: {
        id: req.params.id,
        project: { organizationId: req.organizationId! },
      },
      select: { id: true, projectId: true },
    });

    if (!existing) {
      res.status(404).json({ error: "MILESTONE_NOT_FOUND" });
      return;
    }

    await prisma.milestone.delete({ where: { id: existing.id } });

    await logChange(
      req.organizationId!,
      req.auth!.userId,
      "MILESTONE_DELETED",
      "Project",
      existing.projectId,
      { milestoneId: existing.id },
    );

    res.json({ message: "Milestone deleted." });
  },
);

/* =========================
   COMMENTS
========================= */

workspaceRouter.get("/comments", async (req, res) => {
  const projectId = req.query.projectId;
  const taskId = req.query.taskId;

  if (typeof projectId !== "string" || !projectId) {
    res.status(400).json({ error: "PROJECT_ID_REQUIRED" });
    return;
  }

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      organizationId: req.organizationId!,
    },
    select: { id: true },
  });

  if (!project) {
    res.status(404).json({ error: "PROJECT_NOT_FOUND" });
    return;
  }

  if (taskId !== undefined) {
    if (typeof taskId !== "string") {
      res.status(400).json({ error: "INVALID_TASK_ID" });
      return;
    }

    const task = await prisma.task.findFirst({
      where: { id: taskId, projectId },
      select: { id: true },
    });

    if (!task) {
      res.status(404).json({ error: "TASK_NOT_FOUND" });
      return;
    }
  }

  const comments = await prisma.comment.findMany({
    where: {
      projectId,
      ...(typeof taskId === "string" ? { taskId } : {}),
    },
    include: {
      author: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  res.json({ comments, total: comments.length });
});

workspaceRouter.post(
  "/comments",
  requireRoles(...staff),
  async (req, res) => {
    const schema = z.object({
      projectId: z.string().min(1),
      taskId: z.string().min(1).nullable().optional(),
      content: z.string().trim().min(1).max(10000),
    }).strict();

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.issues);

    const input = parsed.data;

    const project = await prisma.project.findFirst({
      where: {
        id: input.projectId,
        organizationId: req.organizationId!,
      },
      select: { id: true },
    });

    if (!project) {
      res.status(404).json({ error: "PROJECT_NOT_FOUND" });
      return;
    }

    if (input.taskId) {
      const task = await prisma.task.findFirst({
        where: { id: input.taskId, projectId: project.id },
        select: { id: true },
      });

      if (!task) {
        res.status(404).json({ error: "TASK_NOT_FOUND" });
        return;
      }
    }

    const comment = await prisma.comment.create({
      data: {
        projectId: project.id,
        taskId: input.taskId ?? null,
        authorId: req.auth!.userId,
        content: input.content,
      },
      include: {
        author: { select: { id: true, name: true } },
      },
    });

    await logChange(
      req.organizationId!,
      req.auth!.userId,
      "COMMENT_CREATED",
      "Project",
      project.id,
      { commentId: comment.id, taskId: comment.taskId },
    );

    res.status(201).json({ comment });
  },
);

workspaceRouter.patch("/comments/:id", async (req, res) => {
  const parsed = z.object({
    content: z.string().trim().min(1).max(10000),
  }).strict().safeParse(req.body);

  if (!parsed.success) return invalid(res, parsed.error.issues);

  const comment = await prisma.comment.findFirst({
    where: {
      id: req.params.id,
      project: { organizationId: req.organizationId! },
    },
  });

  if (!comment) {
    res.status(404).json({ error: "COMMENT_NOT_FOUND" });
    return;
  }

  const isAuthor = comment.authorId === req.auth!.userId;
  const isManager = ([OrgRole.OWNER, OrgRole.ADMIN, OrgRole.PROJECT_MANAGER] as OrgRole[]).includes(req.organizationRole!);

  if (!isAuthor && !isManager) {
    res.status(403).json({ error: "FORBIDDEN" });
    return;
  }

  const updated = await prisma.comment.update({
    where: { id: comment.id },
    data: { content: parsed.data.content },
    include: {
      author: { select: { id: true, name: true } },
    },
  });

  await logChange(
    req.organizationId!,
    req.auth!.userId,
    "COMMENT_UPDATED",
    "Project",
    comment.projectId,
    { commentId: comment.id },
  );

  res.json({ comment: updated });
});

workspaceRouter.delete("/comments/:id", async (req, res) => {
  const comment = await prisma.comment.findFirst({
    where: {
      id: req.params.id,
      project: { organizationId: req.organizationId! },
    },
  });

  if (!comment) {
    res.status(404).json({ error: "COMMENT_NOT_FOUND" });
    return;
  }

  const isAuthor = comment.authorId === req.auth!.userId;
  const isManager = ([OrgRole.OWNER, OrgRole.ADMIN, OrgRole.PROJECT_MANAGER] as OrgRole[]).includes(req.organizationRole!);

  if (!isAuthor && !isManager) {
    res.status(403).json({ error: "FORBIDDEN" });
    return;
  }

  await prisma.comment.delete({ where: { id: comment.id } });

  await logChange(
    req.organizationId!,
    req.auth!.userId,
    "COMMENT_DELETED",
    "Project",
    comment.projectId,
    { commentId: comment.id },
  );

  res.json({ message: "Comment deleted." });
});

/* =========================
   NOTIFICATIONS
========================= */

workspaceRouter.get("/notifications", async (req, res) => {
  const unreadOnly = req.query.unread === "true";

  const where = {
    organizationId: req.organizationId!,
    userId: req.auth!.userId,
    ...(unreadOnly ? { readAt: null } : {}),
  };

  const [notifications, unreadCount] = await prisma.$transaction([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.notification.count({
      where: {
        organizationId: req.organizationId!,
        userId: req.auth!.userId,
        readAt: null,
      },
    }),
  ]);

  res.json({ notifications, unreadCount });
});

workspaceRouter.patch("/notifications/:id/read", async (req, res) => {
  const result = await prisma.notification.updateMany({
    where: {
      id: req.params.id,
      organizationId: req.organizationId!,
      userId: req.auth!.userId,
      readAt: null,
    },
    data: { readAt: new Date() },
  });

  if (!result.count) {
    const existing = await prisma.notification.findFirst({
      where: {
        id: req.params.id,
        organizationId: req.organizationId!,
        userId: req.auth!.userId,
      },
    });

    if (!existing) {
      res.status(404).json({ error: "NOTIFICATION_NOT_FOUND" });
      return;
    }
  }

  res.json({ message: "Notification marked as read." });
});

workspaceRouter.post("/notifications/read-all", async (req, res) => {
  const result = await prisma.notification.updateMany({
    where: {
      organizationId: req.organizationId!,
      userId: req.auth!.userId,
      readAt: null,
    },
    data: { readAt: new Date() },
  });

  res.json({
    message: "Notifications marked as read.",
    updated: result.count,
  });
});

/* =========================
   WORKFLOW RULES
========================= */

const workflowSchema = z.object({
  name: z.string().trim().min(2).max(120),
  trigger: z.string().trim().min(2).max(80),
  conditions: z.unknown().optional(),
  actions: z.array(z.record(z.string(), z.unknown())).min(1).max(20),
  isActive: z.boolean().optional(),
}).strict();

workspaceRouter.get("/workflows", async (req, res) => {
  const rules = await prisma.workflowRule.findMany({
    where: { organizationId: req.organizationId! },
    include: {
      creator: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  res.json({ rules, total: rules.length });
});

workspaceRouter.post(
  "/workflows",
  requireRoles(...managers),
  async (req, res) => {
    const parsed = workflowSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.issues);

    const input = parsed.data;

    const rule = await prisma.workflowRule.create({
      data: {
        organizationId: req.organizationId!,
        createdById: req.auth!.userId,
        name: input.name,
        trigger: input.trigger,
        ...(input.conditions !== undefined
          ? { conditions: input.conditions as Prisma.InputJsonValue }
          : {}),
        actions: input.actions as Prisma.InputJsonValue,
        isActive: input.isActive ?? true,
      },
    });

    await logChange(
      req.organizationId!,
      req.auth!.userId,
      "WORKFLOW_CREATED",
      "WorkflowRule",
      rule.id,
      { name: rule.name, trigger: rule.trigger },
    );

    res.status(201).json({ rule });
  },
);

workspaceRouter.patch(
  "/workflows/:id",
  requireRoles(...managers),
  async (req, res) => {
    const parsed = workflowSchema.partial().safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.issues);

    if (!Object.keys(parsed.data).length) {
      res.status(400).json({ error: "EMPTY_UPDATE" });
      return;
    }

    const existing = await prisma.workflowRule.findFirst({
      where: {
        id: req.params.id,
        organizationId: req.organizationId!,
      },
      select: { id: true },
    });

    if (!existing) {
      res.status(404).json({ error: "WORKFLOW_NOT_FOUND" });
      return;
    }

    const input = parsed.data;

    const rule = await prisma.workflowRule.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.trigger !== undefined ? { trigger: input.trigger } : {}),
        ...(input.conditions !== undefined
          ? { conditions: input.conditions as Prisma.InputJsonValue }
          : {}),
        ...(input.actions !== undefined
          ? { actions: input.actions as Prisma.InputJsonValue }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    await logChange(
      req.organizationId!,
      req.auth!.userId,
      "WORKFLOW_UPDATED",
      "WorkflowRule",
      rule.id,
      { changedFields: Object.keys(input) },
    );

    res.json({ rule });
  },
);

workspaceRouter.delete(
  "/workflows/:id",
  requireRoles(...managers),
  async (req, res) => {
    const existing = await prisma.workflowRule.findFirst({
      where: {
        id: req.params.id,
        organizationId: req.organizationId!,
      },
      select: { id: true },
    });

    if (!existing) {
      res.status(404).json({ error: "WORKFLOW_NOT_FOUND" });
      return;
    }

    await prisma.workflowRule.delete({ where: { id: existing.id } });

    await logChange(
      req.organizationId!,
      req.auth!.userId,
      "WORKFLOW_DELETED",
      "WorkflowRule",
      existing.id,
    );

    res.json({ message: "Workflow rule deleted." });
  },
);

/* =========================
   ACTIVITY AND AUDIT
========================= */

workspaceRouter.get("/activity", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 30);

  if (
    !Number.isInteger(page) ||
    !Number.isInteger(limit) ||
    page < 1 ||
    limit < 1 ||
    limit > 100
  ) {
    res.status(400).json({ error: "INVALID_PAGINATION" });
    return;
  }

  const where = { organizationId: req.organizationId! };

  const [activities, total] = await prisma.$transaction([
    prisma.activityLog.findMany({
      where,
      include: {
        actor: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
        task: { select: { id: true, title: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.activityLog.count({ where }),
  ]);

  res.json({
    activities,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

workspaceRouter.get("/audit", requireRoles(...elevated), async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 30);

  if (
    !Number.isInteger(page) ||
    !Number.isInteger(limit) ||
    page < 1 ||
    limit < 1 ||
    limit > 100
  ) {
    res.status(400).json({ error: "INVALID_PAGINATION" });
    return;
  }

  const where = { organizationId: req.organizationId! };

  const [logs, total] = await prisma.$transaction([
    prisma.auditLog.findMany({
      where,
      include: {
        actor: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
  ]);

  res.json({
    logs,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});
