import type { Request, Response, NextFunction } from "express";
import { OrgRole } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { verifyAccessToken } from "../lib/tokens";

export interface AuthContext {
  userId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      organizationId?: string;
      organizationRole?: OrgRole;
    }
  }
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "A valid access token is required.",
    });
    return;
  }

  try {
    const token = authorization.slice(7);
    const userId = verifyAccessToken(token);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true },
    });

    if (!user || !user.isActive) {
      res.status(401).json({
        error: "UNAUTHORIZED",
        message: "This account is unavailable.",
      });
      return;
    }

    req.auth = { userId: user.id };
    next();
  } catch {
    res.status(401).json({
      error: "INVALID_TOKEN",
      message: "The access token is invalid or expired.",
    });
  }
}

export async function requireOrganization(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.auth) {
    res.status(401).json({ error: "UNAUTHORIZED" });
    return;
  }

  const organizationId = req.header("x-organization-id");

  if (!organizationId) {
    res.status(400).json({
      error: "ORGANIZATION_REQUIRED",
      message: "Provide the x-organization-id header.",
    });
    return;
  }

  try {
    const membership = await prisma.membership.findUnique({
      where: {
        organizationId_userId: {
          organizationId,
          userId: req.auth.userId,
        },
      },
      select: {
        organizationId: true,
        role: true,
      },
    });

    if (!membership) {
      res.status(404).json({
        error: "ORGANIZATION_NOT_FOUND",
        message: "Organization not found or access denied.",
      });
      return;
    }

    req.organizationId = membership.organizationId;
    req.organizationRole = membership.role;
    next();
  } catch {
    res.status(500).json({
      error: "ORGANIZATION_LOOKUP_FAILED",
      message: "Unable to verify organization access.",
    });
  }
}

export function requireRoles(...roles: OrgRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.organizationRole || !roles.includes(req.organizationRole)) {
      res.status(403).json({
        error: "FORBIDDEN",
        message: "Your organization role does not permit this action.",
      });
      return;
    }

    next();
  };
}
