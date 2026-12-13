import { Router } from "express";
import { OrgRole, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import {
  requireAuth,
  requireOrganization,
} from "../middleware/auth";

export const organizationRouter = Router();

organizationRouter.use(requireAuth);
organizationRouter.use(requireOrganization);

const privilegedRoles: OrgRole[] = [
  OrgRole.OWNER,
  OrgRole.ADMIN,
];

const manageableRoles: OrgRole[] = [
  OrgRole.PROJECT_MANAGER,
  OrgRole.MEMBER,
  OrgRole.AUDITOR,
];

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

/**
 * Update an organization's member role.
 *
 * OWNER: may assign any organization role.
 * ADMIN: may manage MEMBER, PROJECT_MANAGER and AUDITOR only.
 * Members cannot change their own role.
 * The last OWNER cannot be demoted.
 */
organizationRouter.patch("/members/:userId/role", async (req, res) => {
  const actorId = req.auth!.userId;
  const organizationId = req.organizationId!;
  const actorRole = req.organizationRole!;
  const targetUserId = req.params.userId;

  const requestedRole = req.body?.role;

  if (
    typeof requestedRole !== "string" ||
    !Object.values(OrgRole).includes(requestedRole as OrgRole)
  ) {
    res.status(400).json({
      error: "INVALID_ROLE",
      message: "Provide a valid organization role.",
    });
    return;
  }

  const newRole = requestedRole as OrgRole;

  if (actorId === targetUserId) {
    res.status(403).json({
      error: "SELF_ROLE_CHANGE_FORBIDDEN",
      message: "You cannot change your own organization role.",
    });
    return;
  }

  if (!privilegedRoles.includes(actorRole)) {
    res.status(403).json({
      error: "FORBIDDEN",
      message: "Only owners and admins can manage member roles.",
    });
    return;
  }

  if (actorRole === OrgRole.ADMIN && !manageableRoles.includes(newRole)) {
    res.status(403).json({
      error: "ROLE_ASSIGNMENT_FORBIDDEN",
      message: "Admins cannot assign OWNER or ADMIN roles.",
    });
    return;
  }

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const target = await tx.membership.findUnique({
          where: {
            organizationId_userId: {
              organizationId,
              userId: targetUserId,
            },
          },
          select: {
            userId: true,
            role: true,
            user: {
              select: {
                name: true,
                email: true,
              },
            },
          },
        });

        if (!target) {
          return {
            status: 404,
            body: {
              error: "MEMBER_NOT_FOUND",
            },
          };
        }

        if (
          actorRole === OrgRole.ADMIN &&
          privilegedRoles.includes(target.role)
        ) {
          return {
            status: 403,
            body: {
              error: "PRIVILEGED_MEMBER_PROTECTED",
              message: "Admins cannot change an owner or admin.",
            },
          };
        }

        if (target.role === newRole) {
          return {
            status: 200,
            body: {
              message: "Member already has this role.",
              member: {
                userId: target.userId,
                role: target.role,
              },
            },
          };
        }

        if (target.role === OrgRole.OWNER) {
          const ownerCount = await tx.membership.count({
            where: {
              organizationId,
              role: OrgRole.OWNER,
            },
          });

          if (ownerCount <= 1) {
            return {
              status: 409,
              body: {
                error: "LAST_OWNER_PROTECTED",
                message: "The organization must retain at least one owner.",
              },
            };
          }
        }

        const updated = await tx.membership.update({
          where: {
            organizationId_userId: {
              organizationId,
              userId: targetUserId,
            },
          },
          data: {
            role: newRole,
          },
          select: {
            userId: true,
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
        });

        const details = {
          targetUserId,
          targetEmail: target.user.email,
          previousRole: target.role,
          newRole,
        };

        await tx.activityLog.create({
          data: {
            organizationId,
            actorId,
            action: "MEMBER_ROLE_UPDATED",
            details,
          },
        });

        await tx.auditLog.create({
          data: {
            organizationId,
            actorId,
            action: "MEMBER_ROLE_UPDATED",
            resourceType: "Membership",
            resourceId: targetUserId,
            metadata: details,
          },
        });

        return {
          status: 200,
          body: {
            message: "Member role updated successfully.",
            member: updated,
          },
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
    );

    res.status(result.status).json(result.body);
  } catch (error) {
    const code = (error as { code?: string })?.code;

    if (code === "P2034") {
      res.status(409).json({
        error: "CONCURRENT_UPDATE",
        message: "The membership changed concurrently. Retry the request.",
      });
      return;
    }

    console.error("[MEMBER_ROLE_UPDATE_ERROR]", error);

    res.status(500).json({
      error: "MEMBER_ROLE_UPDATE_FAILED",
      message: "Unable to update the member role.",
    });
  }
});

/**
 * Remove a member from the current organization.
 *
 * OWNER: may remove any other member, except the final owner.
 * ADMIN: may remove non-privileged members only.
 * Self-removal is intentionally blocked.
 */
organizationRouter.delete("/members/:userId", async (req, res) => {
  const actorId = req.auth!.userId;
  const organizationId = req.organizationId!;
  const actorRole = req.organizationRole!;
  const targetUserId = req.params.userId;

  if (!privilegedRoles.includes(actorRole)) {
    res.status(403).json({
      error: "FORBIDDEN",
      message: "Only owners and admins can remove members.",
    });
    return;
  }

  if (actorId === targetUserId) {
    res.status(403).json({
      error: "SELF_REMOVAL_FORBIDDEN",
      message: "You cannot remove yourself from this organization.",
    });
    return;
  }

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const target = await tx.membership.findUnique({
          where: {
            organizationId_userId: {
              organizationId,
              userId: targetUserId,
            },
          },
          select: {
            userId: true,
            role: true,
            user: {
              select: {
                email: true,
              },
            },
          },
        });

        if (!target) {
          return {
            status: 404,
            body: {
              error: "MEMBER_NOT_FOUND",
            },
          };
        }

        if (
          actorRole === OrgRole.ADMIN &&
          privilegedRoles.includes(target.role)
        ) {
          return {
            status: 403,
            body: {
              error: "PRIVILEGED_MEMBER_PROTECTED",
              message: "Admins cannot remove an owner or admin.",
            },
          };
        }

        if (target.role === OrgRole.OWNER) {
          const ownerCount = await tx.membership.count({
            where: {
              organizationId,
              role: OrgRole.OWNER,
            },
          });

          if (ownerCount <= 1) {
            return {
              status: 409,
              body: {
                error: "LAST_OWNER_PROTECTED",
                message: "The organization must retain at least one owner.",
              },
            };
          }
        }

        await tx.activityLog.create({
          data: {
            organizationId,
            actorId,
            action: "MEMBER_REMOVED",
            details: {
              targetUserId,
              targetEmail: target.user.email,
              previousRole: target.role,
            },
          },
        });

        await tx.auditLog.create({
          data: {
            organizationId,
            actorId,
            action: "MEMBER_REMOVED",
            resourceType: "Membership",
            resourceId: targetUserId,
            metadata: {
              targetEmail: target.user.email,
              previousRole: target.role,
            },
          },
        });

        await tx.membership.delete({
          where: {
            organizationId_userId: {
              organizationId,
              userId: targetUserId,
            },
          },
        });

        return {
          status: 200,
          body: {
            message: "Member removed successfully.",
            userId: targetUserId,
          },
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
    );

    res.status(result.status).json(result.body);
  } catch (error) {
    const code = (error as { code?: string })?.code;

    if (code === "P2034") {
      res.status(409).json({
        error: "CONCURRENT_UPDATE",
        message: "The membership changed concurrently. Retry the request.",
      });
      return;
    }

    console.error("[MEMBER_REMOVE_ERROR]", error);

    res.status(500).json({
      error: "MEMBER_REMOVE_FAILED",
      message: "Unable to remove the organization member.",
    });
  }
});
