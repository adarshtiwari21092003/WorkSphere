import { Router } from "express";
import { OrgRole, Prisma, ProjectStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  requireAuth,
  requireOrganization,
  requireRoles,
} from "../middleware/auth";

export const projectRouter = Router();

projectRouter.use(requireAuth);
projectRouter.use(requireOrganization);

const projectRoles = [
  OrgRole.OWNER,
  OrgRole.ADMIN,
  OrgRole.PROJECT_MANAGER,
];

const createProjectSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(5000).nullable().optional(),
  status: z.nativeEnum(ProjectStatus).optional(),
  startDate: z.string().datetime().nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
}).strict();

const updateProjectSchema = createProjectSchema.partial().strict();

const projectSelect = {
  id: true,
  organizationId: true,
  name: true,
  description: true,
  status: true,
  startDate: true,
  dueDate: true,
  createdAt: true,
  updatedAt: true,
  creator: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  _count: {
    select: {
      tasks: true,
      milestones: true,
    },
  },
} satisfies Prisma.ProjectSelect;

// GET /api/v1/projects
// List projects belonging only to the active organization.
projectRouter.get("/", async (req, res) => {
  const pageValue = Number(req.query.page ?? 1);
  const limitValue = Number(req.query.limit ?? 10);

  if (
    !Number.isInteger(pageValue) ||
    !Number.isInteger(limitValue) ||
    pageValue < 1 ||
    limitValue < 1 ||
    limitValue > 100
  ) {
    res.status(400).json({
      error: "INVALID_PAGINATION",
      message: "Page must be positive and limit must be between 1 and 100.",
    });
    return;
  }

  const statusValue = req.query.status;
  const searchValue = req.query.search;

  if (
    statusValue !== undefined &&
    (typeof statusValue !== "string" ||
      !Object.values(ProjectStatus).includes(statusValue as ProjectStatus))
  ) {
    res.status(400).json({
      error: "INVALID_STATUS",
      message: "The supplied project status is invalid.",
    });
    return;
  }

  if (
    searchValue !== undefined &&
    (typeof searchValue !== "string" || searchValue.length > 100)
  ) {
    res.status(400).json({
      error: "INVALID_SEARCH",
      message: "Search must be a string of at most 100 characters.",
    });
    return;
  }

  const organizationId = req.organizationId!;
  const page = pageValue;
  const limit = limitValue;

  const where: Prisma.ProjectWhereInput = {
    organizationId,
    ...(statusValue
      ? { status: statusValue as ProjectStatus }
      : {}),
    ...(searchValue
      ? {
          OR: [
            { name: { contains: searchValue, mode: "insensitive" } },
            { description: { contains: searchValue, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [projects, total] = await prisma.$transaction([
    prisma.project.findMany({
      where,
      select: projectSelect,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.project.count({ where }),
  ]);

  res.json({
    projects,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

// GET /api/v1/projects/:id
// The organization ID is always part of the lookup.
projectRouter.get("/:id", async (req, res) => {
  const project = await prisma.project.findFirst({
    where: {
      id: req.params.id,
      organizationId: req.organizationId!,
    },
    select: projectSelect,
  });

  if (!project) {
    res.status(404).json({
      error: "PROJECT_NOT_FOUND",
      message: "Project not found or access denied.",
    });
    return;
  }

  res.json({ project });
});

// POST /api/v1/projects
projectRouter.post(
  "/",
  requireRoles(...projectRoles),
  async (req, res) => {
    const parsed = createProjectSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "Please check the project details.",
        issues: parsed.error.issues,
      });
      return;
    }

    const input = parsed.data;
    const startDate = input.startDate
      ? new Date(input.startDate)
      : null;
    const dueDate = input.dueDate
      ? new Date(input.dueDate)
      : null;

    if (startDate && dueDate && dueDate < startDate) {
      res.status(400).json({
        error: "INVALID_DATE_RANGE",
        message: "Due date cannot be earlier than start date.",
      });
      return;
    }

    const organizationId = req.organizationId!;
    const actorId = req.auth!.userId;

    const project = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          organizationId,
          createdById: actorId,
          name: input.name,
          description: input.description ?? null,
          status: input.status ?? ProjectStatus.PLANNING,
          startDate,
          dueDate,
        },
        select: projectSelect,
      });

      await tx.activityLog.create({
        data: {
          organizationId,
          actorId,
          projectId: created.id,
          action: "PROJECT_CREATED",
          details: {
            name: created.name,
            status: created.status,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          action: "PROJECT_CREATED",
          resourceType: "Project",
          resourceId: created.id,
          metadata: {
            name: created.name,
            status: created.status,
          },
        },
      });

      return created;
    });

    res.status(201).json({
      message: "Project created successfully.",
      project,
    });
  },
);

// PATCH /api/v1/projects/:id
projectRouter.patch(
  "/:id",
  requireRoles(...projectRoles),
  async (req, res) => {
    const parsed = updateProjectSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "Please check the project details.",
        issues: parsed.error.issues,
      });
      return;
    }

    const input = parsed.data;

    if (Object.keys(input).length === 0) {
      res.status(400).json({
        error: "EMPTY_UPDATE",
        message: "Provide at least one field to update.",
      });
      return;
    }

    const organizationId = req.organizationId!;
    const actorId = req.auth!.userId;
    const projectId = req.params.id;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.project.findFirst({
        where: {
          id: projectId,
          organizationId,
        },
      });

      if (!existing) {
        return null;
      }

      const nextStartDate =
        input.startDate === undefined
          ? existing.startDate
          : input.startDate === null
            ? null
            : new Date(input.startDate);

      const nextDueDate =
        input.dueDate === undefined
          ? existing.dueDate
          : input.dueDate === null
            ? null
            : new Date(input.dueDate);

      if (
        nextStartDate &&
        nextDueDate &&
        nextDueDate < nextStartDate
      ) {
        return { invalidDateRange: true as const };
      }

      const updateData: Prisma.ProjectUpdateManyMutationInput = {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.startDate !== undefined
          ? { startDate: nextStartDate }
          : {}),
        ...(input.dueDate !== undefined
          ? { dueDate: nextDueDate }
          : {}),
      };

      const updated = await tx.project.updateMany({
        where: {
          id: projectId,
          organizationId,
        },
        data: updateData,
      });

      if (updated.count !== 1) {
        return null;
      }

      const project = await tx.project.findFirst({
        where: {
          id: projectId,
          organizationId,
        },
        select: projectSelect,
      });

      if (!project) {
        return null;
      }

      await tx.activityLog.create({
        data: {
          organizationId,
          actorId,
          projectId,
          action: "PROJECT_UPDATED",
          details: {
            changedFields: Object.keys(input),
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          actorId,
          action: "PROJECT_UPDATED",
          resourceType: "Project",
          resourceId: projectId,
          metadata: {
            changedFields: Object.keys(input),
          },
        },
      });

      return { project };
    });

    if (!result) {
      res.status(404).json({
        error: "PROJECT_NOT_FOUND",
        message: "Project not found or access denied.",
      });
      return;
    }

    if ("invalidDateRange" in result) {
      res.status(400).json({
        error: "INVALID_DATE_RANGE",
        message: "Due date cannot be earlier than start date.",
      });
      return;
    }

    res.json({
      message: "Project updated successfully.",
      project: result.project,
    });
  },
);
