import { createHash } from "node:crypto";
import { HttpError } from "./payment.errors.ts";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_SERVICE_IDS = 10;
const MAX_CUSTOMER_NAME_LENGTH = 120;
const MIN_CUSTOMER_NAME_LENGTH = 2;
const MAX_EMAIL_LENGTH = 254;
const MIN_PHONE_DIGITS = 10;
const MAX_PHONE_DIGITS = 15;
const MAX_COUPON_CODE_LENGTH = 64;
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

export interface ValidatedCheckoutInput {
  serviceIds: string[];
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  couponCode: string | null;
}

export interface DiscountResolution {
  couponId: string | null;
  discountCents: number;
}

export type DiscountResolver = (input: {
  couponCode: string | null;
  originalAmountCents: number;
  serviceIds: string[];
  customerEmail: string;
}) => DiscountResolution;

export const defaultDiscountResolver: DiscountResolver = () => ({
  couponId: null,
  discountCents: 0,
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateServiceIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new HttpError(400, "serviceIds must be a non-empty array of strings");
  }

  if (raw.length < 1 || raw.length > MAX_SERVICE_IDS) {
    throw new HttpError(
      400,
      `serviceIds must contain between 1 and ${MAX_SERVICE_IDS} items`
    );
  }

  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (typeof item !== "string") {
      throw new HttpError(400, "Each item in serviceIds must be a non-empty string");
    }
    const id = item.trim();
    if (!id) {
      throw new HttpError(400, "Each item in serviceIds must be a non-empty string");
    }
    if (seen.has(id)) {
      throw new HttpError(400, `Duplicate serviceId: "${id}"`);
    }
    seen.add(id);
    normalized.push(id);
  }

  return normalized;
}

function validateCustomerName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HttpError(400, "customerName must be a string");
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < MIN_CUSTOMER_NAME_LENGTH ||
    trimmed.length > MAX_CUSTOMER_NAME_LENGTH
  ) {
    throw new HttpError(
      400,
      `customerName must be between ${MIN_CUSTOMER_NAME_LENGTH} and ${MAX_CUSTOMER_NAME_LENGTH} characters`
    );
  }
  return trimmed;
}

function validateCustomerEmail(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HttpError(400, "customerEmail must be a string");
  }
  const normalized = raw.trim().toLowerCase();
  if (
    !normalized ||
    normalized.length > MAX_EMAIL_LENGTH ||
    !EMAIL_REGEX.test(normalized)
  ) {
    throw new HttpError(400, "customerEmail must be a valid email address");
  }
  return normalized;
}

function validateCustomerPhone(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HttpError(400, "customerPhone must be a string");
  }
  const stripped = raw.trim().replace(/[\s().-]/g, "");
  if (!/^\+?\d+$/.test(stripped)) {
    throw new HttpError(
      400,
      "customerPhone must contain only digits (optional leading + and formatting)"
    );
  }

  const digitsOnly = stripped.startsWith("+") ? stripped.slice(1) : stripped;
  if (
    digitsOnly.length < MIN_PHONE_DIGITS ||
    digitsOnly.length > MAX_PHONE_DIGITS
  ) {
    throw new HttpError(
      400,
      `customerPhone must contain between ${MIN_PHONE_DIGITS} and ${MAX_PHONE_DIGITS} digits`
    );
  }

  return stripped;
}

function validateCouponCode(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new HttpError(400, "couponCode must be a string");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_COUPON_CODE_LENGTH) {
    throw new HttpError(
      400,
      `couponCode must be at most ${MAX_COUPON_CODE_LENGTH} characters`
    );
  }
  return trimmed ? trimmed.toUpperCase() : null;
}

export function validateCheckoutInput(body: unknown): ValidatedCheckoutInput {
  if (!isPlainObject(body)) {
    throw new HttpError(400, "Request body must be a JSON object");
  }

  return {
    serviceIds: validateServiceIds(body.serviceIds),
    customerName: validateCustomerName(body.customerName),
    customerEmail: validateCustomerEmail(body.customerEmail),
    customerPhone: validateCustomerPhone(body.customerPhone),
    couponCode: validateCouponCode(body.couponCode),
  };
}

export function validateIdempotencyKeyHeader(
  rawHeader: string | string[] | undefined
): string | null {
  if (rawHeader === undefined) {
    return null;
  }
  if (typeof rawHeader !== "string") {
    throw new HttpError(400, "Idempotency-Key header must be a single value");
  }

  const trimmed = rawHeader.trim();
  if (!trimmed || trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new HttpError(
      400,
      `Idempotency-Key must be between 1 and ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`
    );
  }
  return trimmed;
}

export function computeCheckoutRequestHash(input: {
  serviceIds: string[];
  couponCode: string | null;
  customerEmail: string;
}): string {
  const canonical = JSON.stringify({
    serviceIds: [...input.serviceIds].sort(),
    couponCode: input.couponCode,
    customerEmail: input.customerEmail,
  });
  return createHash("sha256").update(canonical).digest("hex");
}
