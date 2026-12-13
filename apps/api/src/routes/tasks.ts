import { Router } from "express";
import {
  OrgRole,
  Prisma,
  TaskPriority,
  TaskStatus,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  requireAuth,
  requireOrganization,
  requireRoles,
} from "../middleware/auth";

export const taskRouter = Router();

taskRouter.use(requireAuth);
taskRouter.use(requireOrganization);

const mutationRoles = [
  OrgRole.OWNER,
  OrgRole.ADMIN,
  OrgRole.PROJECT_MANAGER,
  OrgRole.MEMBER,
];

const createTaskSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().max(5000).nullable().optional(),
  status: z.nativeEnum(TaskStatus).optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  assigneeId: z.string().nullable().optional(),
  parentId: z.string().nullable().optional(),
  milestoneId: z.string().nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
}).strict();

const updateTaskSchema = z.object({
  version: z.number().int().positive(),
  title: z.string().trim().min(2).max(180).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  status: z.nativeEnum(TaskStatus).optional(),
  priority: z.nativeEnum(TaskPriority).optional(),
  assigneeId: z.string().nullable().optional(),
  parentId: z.string().nullable().optional(),
  milestoneId: z.string().nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
}).strict();

const taskSelect = {
  id: true,
  projectId: true,
  assigneeId: true,
  milestoneId: true,
  parentId: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  dueDate: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  creator: {
    select: { id: true, name: true, email: true },
  },
  assignee: {
    select: { id: true, name: true, email: true },
  },
  _count: {
    select: { children: true, comments: true },
  },
} satisfies Prisma.TaskSelect;

async function projectBelongsToOrganization(
  projectId: string,
  organizationId: string,
) {
  return prisma.project.findFirst({
    where: { id: projectId, organizationId },
    select: { id: true },
  });
}

async function validAssignee(
  assigneeId: string | null | undefined,
  organizationId: string,
) {
  if (assigneeId === undefined || assigneeId === null) return true;

  const membership = await prisma.membership.findFirst({
    where: {
      organizationId,
      userId: assigneeId,
      user: { isActive: true },
    },
    select: { id: true },
  });

  return Boolean(membership);
}

// GET /api/v1/tasks?projectId=...
taskRouter.get("/", async (req, res) => {
  const projectId = req.query.projectId;
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 20);

  if (
    typeof projectId !== "string" ||
    !projectId ||
    !Number.isInteger(page) ||
    !Number.isInteger(limit) ||
    page < 1 ||
    limit < 1 ||
    limit > 100
  ) {
    res.status(400).json({
      error: "INVALID_QUERY",
      message: "Provide a projectId, valid page and limit (1-100).",
    });
    return;
  }

  const organizationId = req.organizationId!;

  const project = await projectBelongsToOrganization(
    projectId,
    organizationId,
  );

  if (!project) {
    res.status(404).json({
      error: "PROJECT_NOT_FOUND",
      message: "Project not found or access denied.",
    });
    return;
  }

  const status = req.query.status;
  if (
    status !== undefined &&
    (typeof status !== "string" ||
      !Object.values(TaskStatus).includes(status as TaskStatus))
  ) {
    res.status(400).json({ error: "INVALID_STATUS" });
    return;
  }

  const where: Prisma.TaskWhereInput = {
    projectId,
    ...(status ? { status: status as TaskStatus } : {}),
  };

  const [tasks, total] = await prisma.$transaction([
    prisma.task.findMany({
      where,
      select: taskSelect,
      orderBy: [{ updatedAt: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.task.count({ where }),
  ]);

  res.json({
    tasks,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

// GET /api/v1/tasks/:id
taskRouter.get("/:id", async (req, res) => {
  const task = await prisma.task.findFirst({
    where: {
      id: req.params.id,
      project: { organizationId: req.organizationId! },
    },
    select: {
      ...taskSelect,
      children: {
        select: taskSelect,
        orderBy: { createdAt: "asc" },
      },
      comments: {
        select: {
          id: true,
          content: true,
          createdAt: true,
          author: {
            select: { id: true, name: true },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!task) {
    res.status(404).json({
      error: "TASK_NOT_FOUND",
      message: "Task not found or access denied.",
    });
    return;
  }

  res.json({ task });
});

// POST /api/v1/tasks
taskRouter.post(
  "/",
  requireRoles(...mutationRoles),
  async (req, res) => {
    const parsed = createTaskSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "Please check task details.",
        issues: parsed.error.issues,
      });
      return;
    }

    const input = parsed.data;
    const organizationId = req.organizationId!;
    const actorId = req.auth!.userId;

    const project = await projectBelongsToOrganization(
      input.projectId,
      organizationId,
    );

    if (!project) {
      res.status(404).json({ error: "PROJECT_NOT_FOUND" });
      return;
    }

    if (!(await validAssignee(input.assigneeId, organizationId))) {
      res.status(400).json({
        error: "INVALID_ASSIGNEE",
        message: "Assignee must be an active member of this organization.",
      });
      return;
    }

    if (input.parentId) {
      const parent = await prisma.task.findFirst({
        where: {
          id: input.parentId,
          projectId: input.projectId,
          project: { organizationId },
        },
        select: { id: true },
      });

      if (!parent) {
        res.status(400).json({
          error: "INVALID_PARENT",
          message: "Parent task must belong to the same project.",
        });
        return;
      }
    }

    if (input.milestoneId) {
      const milestone = await prisma.milestone.findFirst({
        where: {
          id: input.milestoneId,
          projectId: input.projectId,
          project: { organizationId },
        },
        select: { id: true },
      });

      if (!milestone) {
        res.status(400).json({
          error: "INVALID_MILESTONE",
          message: "Milestone must belong to the same project.",
        });
        return;
      }
    }

    const task = await prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          projectId: input.projectId,
          createdById: actorId,
          title: input.title,
          description: input.description ?? null,
          status: input.status ?? TaskStatus.TODO,
          priority: input.priority ?? TaskPriority.MEDIUM,
          assigneeId: input.assigneeId ?? null,
          parentId: input.parentId ?? null,
          milestoneId: input.milestoneId ?? null,
          dueDate: input.dueDate ? new Date(input.dueDate) : null,
        },
        select: taskSelect,
      });

      await tx.activityLog.create({
        data: {
          organizationId,
          actorId,
          projectId: input.projectId,
          taskId: created.id,
          action: "TASK_CREATED",
          details: {
            title: created.title,
            status: created.status,
            priority: created.priority,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          action: "TASK_CREATED",
          resourceType: "Task",
          resourceId: created.id,
          metadata: { projectId: input.projectId },
        },
      });

      if (created.assigneeId && created.assigneeId !== actorId) {
        await tx.notification.create({
          data: {
            organizationId,
            userId: created.assigneeId,
            type: "TASK_ASSIGNED",
            title: "New task assigned",
            message: `You have been assigned: ${created.title}`,
          },
        });
      }

      return created;
    });

    res.status(201).json({
      message: "Task created successfully.",
      task,
    });
  },
);

// PATCH /api/v1/tasks/:id
taskRouter.patch(
  "/:id",
  requireRoles(...mutationRoles),
  async (req, res) => {
    const parsed = updateTaskSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "A valid current version and task fields are required.",
        issues: parsed.error.issues,
      });
      return;
    }

    const input = parsed.data;
    const organizationId = req.organizationId!;
    const actorId = req.auth!.userId;
    const taskId = req.params.id;

    const existing = await prisma.task.findFirst({
      where: {
        id: taskId,
        project: { organizationId },
      },
    });

    if (!existing) {
      res.status(404).json({ error: "TASK_NOT_FOUND" });
      return;
    }

    const changes = Object.keys(input).filter((key) => key !== "version");

    if (changes.length === 0) {
      res.status(400).json({ error: "EMPTY_UPDATE" });
      return;
    }

    if (!(await validAssignee(input.assigneeId, organizationId))) {
      res.status(400).json({
        error: "INVALID_ASSIGNEE",
        message: "Assignee must be an active organization member.",
      });
      return;
    }

    if (input.parentId) {
      if (input.parentId === taskId) {
        res.status(400).json({ error: "INVALID_PARENT" });
        return;
      }

      const parent = await prisma.task.findFirst({
        where: {
          id: input.parentId,
          projectId: existing.projectId,
          project: { organizationId },
        },
        select: { id: true, parentId: true },
      });

      if (!parent || parent.id === taskId) {
        res.status(400).json({
          error: "INVALID_PARENT",
          message: "Parent must belong to the same project.",
        });
        return;
      }
    }

    if (input.milestoneId) {
      const milestone = await prisma.milestone.findFirst({
        where: {
          id: input.milestoneId,
          projectId: existing.projectId,
          project: { organizationId },
        },
        select: { id: true },
      });

      if (!milestone) {
        res.status(400).json({ error: "INVALID_MILESTONE" });
        return;
      }
    }

    const updateData: Prisma.TaskUpdateManyMutationInput = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.assigneeId !== undefined
        ? { assigneeId: input.assigneeId }
        : {}),
      ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
      ...(input.milestoneId !== undefined
        ? { milestoneId: input.milestoneId }
        : {}),
      ...(input.dueDate !== undefined
        ? {
            dueDate: input.dueDate ? new Date(input.dueDate) : null,
          }
        : {}),
      version: { increment: 1 },
    };

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.task.updateMany({
        where: {
          id: taskId,
          version: input.version,
          project: { organizationId },
        },
        data: updateData,
      });

      if (updated.count !== 1) {
        return null;
      }

      const task = await tx.task.findFirst({
        where: {
          id: taskId,
          project: { organizationId },
        },
        select: taskSelect,
      });

      if (!task) return null;

      await tx.activityLog.create({
        data: {
          organizationId,
          actorId,
          projectId: existing.projectId,
          taskId,
          action: "TASK_UPDATED",
          details: {
            changedFields: changes,
            previousVersion: input.version,
            newVersion: task.version,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          action: "TASK_UPDATED",
          resourceType: "Task",
          resourceId: taskId,
          metadata: {
            changedFields: changes,
            version: task.version,
          },
        },
      });

      if (
        input.assigneeId &&
        input.assigneeId !== existing.assigneeId &&
        input.assigneeId !== actorId
      ) {
        await tx.notification.create({
          data: {
            organizationId,
            userId: input.assigneeId,
            type: "TASK_ASSIGNED",
            title: "Task assigned to you",
            message: `You have been assigned: ${task.title}`,
          },
        });
      }

      return task;
    });

    if (!result) {
      const current = await prisma.task.findFirst({
        where: {
          id: taskId,
          project: { organizationId },
        },
        select: { version: true },
      });

      if (!current) {
        res.status(404).json({ error: "TASK_NOT_FOUND" });
        return;
      }

      res.status(409).json({
        error: "VERSION_CONFLICT",
        message: "This task was changed by another user. Reload before updating.",
        currentVersion: current.version,
      });
      return;
    }

    res.json({
      message: "Task updated successfully.",
      task: result,
    });
  },
);

export default taskRouter;

