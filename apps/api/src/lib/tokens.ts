import { createHash, randomBytes } from "node:crypto";
import * as jwt from "jsonwebtoken";
import type { SignOptions } from "jsonwebtoken";

function requiredSecret(name: string): string {
  const value = process.env[name];

  if (!value || value.length < 32) {
    throw new Error(`${name} must be configured with at least 32 characters.`);
  }

  return value;
}

function durationMilliseconds(value: string): number {
  const match = value.match(/^(\d+)(m|h|d)$/i);

  if (!match) {
    throw new Error("Invalid token duration. Use values such as 15m, 12h or 7d.");
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();

  const multiplier =
    unit === "m" ? 60_000 :
    unit === "h" ? 3_600_000 :
    86_400_000;

  return amount * multiplier;
}

export function createAccessToken(userId: string): string {
  const expiresIn = process.env.JWT_ACCESS_EXPIRES_IN || "15m";

  return jwt.sign(
    { sub: userId },
    requiredSecret("JWT_ACCESS_SECRET"),
    { expiresIn: expiresIn as SignOptions["expiresIn"] },
  );
}

export function verifyAccessToken(token: string): string {
  const decoded = jwt.verify(token, requiredSecret("JWT_ACCESS_SECRET"));

  if (typeof decoded === "string" || !decoded.sub) {
    throw new Error("Invalid access token.");
  }

  return decoded.sub;
}

export function createRefreshToken(): string {
  return randomBytes(48).toString("hex");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function getRefreshExpiry(): Date {
  const duration = process.env.JWT_REFRESH_EXPIRES_IN || "7d";
  return new Date(Date.now() + durationMilliseconds(duration));
}

export function getRefreshCookieMaxAge(): number {
  const duration = process.env.JWT_REFRESH_EXPIRES_IN || "7d";
  return durationMilliseconds(duration);
}
