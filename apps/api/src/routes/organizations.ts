import { Router } from "express";
import { prisma } from "../lib/prisma";
import {
  requireAuth,
  requireOrganization,
} from "../middleware/auth";

export const organizationRouter = Router();

organizationRouter.use(requireAuth);
organizationRouter.use(requireOrganization);

organizationRouter.get("/current", async (req, res) => {
  const organization = await prisma.organization.findUnique({
    where: {
      id: req.organizationId!,
    },
    select: {
      id: true,
      name: true,
      slug: true,
      createdAt: true,
    },
  });

  if (!organization) {
    res.status(404).json({
      error: "ORGANIZATION_NOT_FOUND",
    });
    return;
  }

  res.json({
    organization,
    role: req.organizationRole,
  });
});

organizationRouter.get("/members", async (req, res) => {
  const memberships = await prisma.membership.findMany({
    where: {
      organizationId: req.organizationId!,
    },
    select: {
      role: true,
      joinedAt: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          isActive: true,
        },
      },
    },
    orderBy: {
      joinedAt: "asc",
    },
  });

  res.json({
    members: memberships,
    total: memberships.length,
  });
});
