import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  createAccessToken,
  createRefreshToken,
  getRefreshCookieMaxAge,
  getRefreshExpiry,
  hashToken,
} from "../lib/tokens";
import { requireAuth } from "../middleware/auth";

export const authRouter = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
  organizationName: z.string().trim().min(2).max(80),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

const organizationSchema = z.object({
  name: z.string().trim().min(2).max(80),
});

function readRefreshCookie(req: Request): string | null {
  const cookieHeader = req.headers.cookie;

  if (!cookieHeader) return null;

  const item = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("worksphere_refresh="));

  if (!item) return null;

  return decodeURIComponent(item.slice("worksphere_refresh=".length));
}

function setRefreshCookie(res: Response, token: string): void {
  const secure = process.env.NODE_ENV === "production";
  const sameSite = secure ? "None" : "Lax";
  const maxAge = getRefreshCookieMaxAge();

  res.setHeader(
    "Set-Cookie",
    `worksphere_refresh=${encodeURIComponent(token)}; HttpOnly; Path=/api/v1/auth; SameSite=${sameSite}; Max-Age=${Math.floor(maxAge / 1000)}${secure ? "; Secure" : ""}`,
  );
}

function clearRefreshCookie(res: Response): void {
  const secure = process.env.NODE_ENV === "production";
  const sameSite = secure ? "None" : "Lax";

  res.setHeader(
    "Set-Cookie",
    `worksphere_refresh=; HttpOnly; Path=/api/v1/auth; SameSite=${sameSite}; Max-Age=0${secure ? "; Secure" : ""}`,
  );
}

function checkOrigin(req: Request, res: Response): boolean {
  const origin = req.headers.origin;
  const allowedOrigin = process.env.WEB_ORIGIN;

  if (origin && allowedOrigin && origin !== allowedOrigin) {
    res.status(403).json({
      error: "ORIGIN_NOT_ALLOWED",
      message: "Request origin is not allowed.",
    });
    return false;
  }

  return true;
}

function makeSlug(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 45) || "organization";

  return `${base}-${randomUUID().slice(0, 8)}`;
}

async function issueSession(userId: string, res: Response) {
  const refreshToken = createRefreshToken();

  await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(refreshToken),
      expiresAt: getRefreshExpiry(),
    },
  });

  setRefreshCookie(res, refreshToken);

  return createAccessToken(userId);
}

authRouter.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: "VALIDATION_ERROR",
      details: parsed.error.flatten(),
    });
    return;
  }

  const { name, email, password, organizationName } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });

  if (existing) {
    res.status(409).json({
      error: "EMAIL_ALREADY_REGISTERED",
      message: "An account with this email already exists.",
    });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const slug = makeSlug(organizationName);

  try {
    const user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          name,
          email: normalizedEmail,
          passwordHash,
        },
        select: {
          id: true,
          name: true,
          email: true,
          platformRole: true,
          createdAt: true,
        },
      });

      const organization = await tx.organization.create({
        data: {
          name: organizationName,
          slug,
        },
      });

      await tx.membership.create({
        data: {
          userId: createdUser.id,
          organizationId: organization.id,
          role: "OWNER",
        },
      });

      await tx.activityLog.create({
        data: {
          organizationId: organization.id,
          actorId: createdUser.id,
          action: "ORGANIZATION_CREATED",
          details: { organizationName },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: organization.id,
          actorId: createdUser.id,
          action: "USER_REGISTERED",
          resourceType: "USER",
          resourceId: createdUser.id,
        },
      });

      return {
        ...createdUser,
        organization: {
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
        },
      };
    });

    const accessToken = await issueSession(user.id, res);

    res.status(201).json({
      message: "Account and organization created successfully.",
      accessToken,
      user,
    });
  } catch (error) {
    const knownError = error as { code?: string };

    if (knownError.code === "P2002") {
      res.status(409).json({
        error: "CONFLICT",
        message: "An account or organization with these details already exists.",
      });
      return;
    }

    throw error;
  }
});

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: "VALIDATION_ERROR",
      details: parsed.error.flatten(),
    });
    return;
  }

  const email = parsed.data.email.toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user || !user.isActive) {
    res.status(401).json({
      error: "INVALID_CREDENTIALS",
      message: "Email or password is incorrect.",
    });
    return;
  }

  const passwordMatches = await bcrypt.compare(
    parsed.data.password,
    user.passwordHash,
  );

  if (!passwordMatches) {
    res.status(401).json({
      error: "INVALID_CREDENTIALS",
      message: "Email or password is incorrect.",
    });
    return;
  }

  const accessToken = await issueSession(user.id, res);

  await prisma.auditLog.create({
    data: {
      actorId: user.id,
      action: "USER_LOGIN",
      resourceType: "USER",
      resourceId: user.id,
    },
  });

  res.json({
    message: "Login successful.",
    accessToken,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      platformRole: user.platformRole,
    },
  });
});

authRouter.post("/refresh", async (req, res) => {
  if (!checkOrigin(req, res)) return;

  const rawToken = readRefreshCookie(req);

  if (!rawToken) {
    res.status(401).json({
      error: "REFRESH_TOKEN_MISSING",
      message: "Please log in again.",
    });
    return;
  }

  const tokenHash = hashToken(rawToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        select: { id: true, isActive: true },
      },
    },
  });

  if (
    !existing ||
    existing.revokedAt ||
    existing.expiresAt <= new Date() ||
    !existing.user.isActive
  ) {
    clearRefreshCookie(res);
    res.status(401).json({
      error: "REFRESH_TOKEN_INVALID",
      message: "Please log in again.",
    });
    return;
  }

  const nextToken = createRefreshToken();
  const nextExpiry = getRefreshExpiry();

  const rotated = await prisma.$transaction(async (tx) => {
    const result = await tx.refreshToken.updateMany({
      where: {
        id: existing.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { revokedAt: new Date() },
    });

    if (result.count !== 1) return false;

    await tx.refreshToken.create({
      data: {
        userId: existing.userId,
        tokenHash: hashToken(nextToken),
        expiresAt: nextExpiry,
      },
    });

    return true;
  });

  if (!rotated) {
    clearRefreshCookie(res);
    res.status(401).json({
      error: "REFRESH_TOKEN_REUSED",
      message: "Session could not be refreshed. Please log in again.",
    });
    return;
  }

  setRefreshCookie(res, nextToken);

  res.json({
    accessToken: createAccessToken(existing.userId),
  });
});

authRouter.post("/logout", async (req, res) => {
  if (!checkOrigin(req, res)) return;

  const rawToken = readRefreshCookie(req);

  if (rawToken) {
    await prisma.refreshToken.updateMany({
      where: {
        tokenHash: hashToken(rawToken),
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }

  clearRefreshCookie(res);
  res.status(200).json({ message: "Logged out successfully." });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.auth!.userId },
    select: {
      id: true,
      name: true,
      email: true,
      platformRole: true,
      createdAt: true,
      memberships: {
        select: {
          role: true,
          organization: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
    },
  });

  if (!user) {
    res.status(404).json({ error: "USER_NOT_FOUND" });
    return;
  }

  res.json({ user });
});

authRouter.post("/organizations", requireAuth, async (req, res) => {
  const parsed = organizationSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: "VALIDATION_ERROR",
      details: parsed.error.flatten(),
    });
    return;
  }

  const organization = await prisma.$transaction(async (tx) => {
    const created = await tx.organization.create({
      data: {
        name: parsed.data.name,
        slug: makeSlug(parsed.data.name),
      },
    });

    await tx.membership.create({
      data: {
        organizationId: created.id,
        userId: req.auth!.userId,
        role: "OWNER",
      },
    });

    await tx.activityLog.create({
      data: {
        organizationId: created.id,
        actorId: req.auth!.userId,
        action: "ORGANIZATION_CREATED",
        details: { organizationName: created.name },
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: created.id,
        actorId: req.auth!.userId,
        action: "ORGANIZATION_CREATED",
        resourceType: "ORGANIZATION",
        resourceId: created.id,
      },
    });

    return created;
  });

  res.status(201).json({
    organization: {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
    },
  });
});
