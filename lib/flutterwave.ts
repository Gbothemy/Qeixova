import crypto from "crypto";

const PRODUCTION_APP_URL = "https://qeixova.vercel.app";

type FlutterwaveCheckoutResponse = {
  status: string;
  message: string;
  data?: {
    id?: string;
    link?: string;
    amount?: number;
    currency?: string;
  };
};

type FlutterwaveListChargesResponse = {
  status: string;
  message: string;
  data?: {
    id?: number | string;
    tx_ref?: string;
    status?: string;
    amount?: number;
    charged_amount?: number;
    currency?: string;
    payment_type?: string;
    processor_response?: string;
    created_at?: string;
  };
};

export function getAppBaseUrl() {
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    const withProtocol = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    try {
      const url = new URL(withProtocol);
      const host = url.hostname.toLowerCase();
      if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0") continue;
      url.pathname = "";
      url.search = "";
      url.hash = "";
      return url.toString().replace(/\/$/, "");
    } catch {
      // Ignore malformed values and keep looking.
    }
  }

  return PRODUCTION_APP_URL;
}

export function qltToFlutterwaveNaira(amountQlt: number) {
  // Project rate: 10 QLT = 1 NGN. Flutterwave V3 expects NGN, not kobo.
  return Math.round((amountQlt / 10) * 100) / 100;
}

function getFlutterwaveSecretKey() {
  const configured = [process.env.FLUTTERWAVE_SECRET_KEY, process.env.FLW_SECRET_KEY]
    .map((value) => value?.trim().replace(/^(["'])(.*)\1$/, "$2").trim())
    .filter((value): value is string => Boolean(value));
  const key = configured.find((value) => /^FLWSECK(?:_TEST)?-/i.test(value));
  if (key) return key;
  if (!configured.length) throw new Error("Set FLUTTERWAVE_SECRET_KEY to a Flutterwave secret key.");
  throw new Error("The configured Flutterwave key is not a secret key. Use an active FLWSECK key from your Flutterwave dashboard.");
}

function normalizeCheckoutEmail(email: string) {
  const trimmed = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : "payments@qeixova.com";
}

function getFlutterwaveV3BaseUrl() {
  return (process.env.FLUTTERWAVE_V3_API_BASE_URL || "https://api.flutterwave.com/v3").replace(/\/$/, "");
}

function makeTraceId(reference?: string) {
  return `qeixova-${reference || Date.now()}-${crypto.randomBytes(4).toString("hex")}`.slice(0, 64);
}

function makeV3Headers(reference?: string) {
  return {
    Authorization: `Bearer ${getFlutterwaveSecretKey()}`,
    "Content-Type": "application/json",
    "X-Trace-Id": makeTraceId(reference),
  };
}

async function readFlutterwaveJson<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as T & {
    message?: string;
    error?: { message?: string };
  };
  if (!response.ok) {
    if (response.status === 401 || /invalid authorization key|authorization required|invalid secret key/i.test(data.message || data.error?.message || "")) {
      throw new Error("Flutterwave rejected the configured secret key. Set an active FLWSECK key in FLUTTERWAVE_SECRET_KEY and make sure its test/live mode matches the Flutterwave account.");
    }
    throw new Error(data.error?.message || data.message || `Flutterwave request failed with status ${response.status}`);
  }
  return data;
}

export async function initializeFlutterwavePayment(input: {
  email: string;
  amountQlt?: number;
  amountNaira?: number;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
  title?: string;
  description?: string;
}) {
  const amount = input.amountNaira ?? qltToFlutterwaveNaira(input.amountQlt ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Payment amount must be greater than zero");

  const response = await fetch(`${getFlutterwaveV3BaseUrl()}/payments`, {
    method: "POST",
    headers: makeV3Headers(input.reference),
    body: JSON.stringify({
      tx_ref: input.reference,
      amount,
      currency: "NGN",
      payment_options: "card,banktransfer,ussd",
      redirect_url: input.callbackUrl,
      customer: {
        email: normalizeCheckoutEmail(input.email),
        name: typeof input.metadata?.businessName === "string" ? input.metadata.businessName : "Qeixova Business",
        phonenumber: "08000000000",
      },
      customizations: {
        title: input.title || "Qeixova Wallet Funding",
        description: input.description || "Top up your Qeixova business campaign wallet.",
      },
      meta: {
        ...input.metadata,
        ...(input.amountQlt !== undefined ? { amountQlt: input.amountQlt } : {}),
        ...(input.amountNaira !== undefined ? { amountNaira: input.amountNaira } : {}),
      },
    }),
  });

  const data = await readFlutterwaveJson<FlutterwaveCheckoutResponse>(response);
  const checkoutUrl = data.data?.link;

  if (data.status !== "success" || !checkoutUrl || !/^https?:\/\//i.test(checkoutUrl)) {
    throw new Error(data.message || "Flutterwave did not return a hosted payment link");
  }

  return {
    ...data,
    data: {
      ...data.data,
      link: checkoutUrl,
    },
  };
}

export async function verifyFlutterwavePayment(reference: string) {
  const url = `${getFlutterwaveV3BaseUrl()}/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`;
  const response = await fetch(url, {
    headers: makeV3Headers(`${reference}-verify`),
  });

  const data = await readFlutterwaveJson<FlutterwaveListChargesResponse>(response);
  if (data.status !== "success") {
    throw new Error(data.message || "Flutterwave charge verification failed");
  }

  const charge = data.data;
  return {
    status: data.status,
    message: data.message,
    data: charge
      ? {
          id: charge.id,
          tx_ref: charge.tx_ref,
          status: charge.status,
          amount: charge.amount,
          charged_amount: charge.charged_amount,
          currency: charge.currency,
          payment_type: charge.payment_type,
          processor_response: charge.processor_response,
          created_at: charge.created_at,
        }
      : undefined,
  };
}

export function verifyFlutterwaveWebhook(rawBody: string, receivedHash: string | null) {
  const secretHash = process.env.FLUTTERWAVE_WEBHOOK_SECRET_HASH || process.env.FLW_WEBHOOK_SECRET_HASH;
  if (secretHash) {
    if (!receivedHash) return false;
    const expected = Buffer.from(secretHash);
    const received = Buffer.from(receivedHash);
    if (expected.length !== received.length) return false;
    return crypto.timingSafeEqual(expected, received);
  }

  // Without a configured webhook secret, an attacker could spoof payment events.
  return false;
}

type FlutterwaveEnvelope<T> = { status: string; message: string; data?: T; meta?: unknown };

async function flutterwaveRequest<T>(path: string, init: RequestInit = {}, reference?: string) {
  const response = await fetch(`${getFlutterwaveV3BaseUrl()}${path}`, {
    ...init,
    headers: { ...makeV3Headers(reference), ...(init.headers || {}) },
  });
  const result = await readFlutterwaveJson<FlutterwaveEnvelope<T>>(response);
  if (result.status !== "success") throw new Error(result.message || "Flutterwave request failed.");
  return result;
}

export type FlutterwaveTransfer = {
  id: number;
  reference: string;
  status: string;
  amount: number;
  currency: string;
  account_number?: string;
  bank_code?: string;
  full_name?: string;
  fee?: number;
  complete_message?: string;
};

export async function getFlutterwaveBanks(country = "NG") {
  const result = await flutterwaveRequest<Array<{ id?: number; code?: string; name?: string; is_mobilemoney?: boolean }>>(`/banks/${encodeURIComponent(country)}`, {}, `banks-${country}`);
  return result.data ?? [];
}

export async function resolveFlutterwaveAccount(accountNumber: string, bankCode: string) {
  const result = await flutterwaveRequest<{ account_number?: string; account_name?: string; bank_code?: string }>("/accounts/resolve", {
    method: "POST",
    body: JSON.stringify({ account_number: accountNumber, account_bank: bankCode }),
  }, `resolve-${bankCode}-${accountNumber}`);
  return result.data;
}

export async function createFlutterwaveTransfer(input: {
  accountBank: string; accountNumber: string; amountNaira: number; beneficiaryName: string; reference: string; narration: string;
}) {
  const result = await flutterwaveRequest<FlutterwaveTransfer>("/transfers", {
    method: "POST",
    body: JSON.stringify({ account_bank: input.accountBank, account_number: input.accountNumber, amount: input.amountNaira, currency: "NGN", beneficiary_name: input.beneficiaryName, reference: input.reference, narration: input.narration.slice(0, 120) }),
  }, input.reference);
  if (!result.data?.id || result.data.reference !== input.reference) throw new Error("Flutterwave did not return the expected transfer reference.");
  return result.data;
}

export async function getFlutterwaveTransfer(id: number | string) {
  const result = await flutterwaveRequest<FlutterwaveTransfer>(`/transfers/${encodeURIComponent(String(id))}`, {}, `transfer-${id}`);
  return result.data;
}

export async function findFlutterwaveTransfer(reference: string) {
  const query = new URLSearchParams({ reference });
  const result = await flutterwaveRequest<FlutterwaveTransfer[]>(`/transfers?${query}`, {}, `transfer-ref-${reference}`);
  return (result.data ?? []).find((transfer) => transfer.reference === reference) ?? null;
}

export type FlutterwaveSettlement = {
  id: number; status: string; transaction_date: string; processed_date?: string; currency: string;
  gross_amount: number; app_fee: number; merchant_fee: number; stampduty_charge: number;
  chargeback: number; refund: number; net_amount: number; transaction_count: number;
  disburse_ref?: string; settlement_account?: string; bank_code?: string; destination?: string;
};

export async function getFlutterwaveSettlements(input: { from?: string; to?: string; page?: number } = {}) {
  const query = new URLSearchParams();
  if (input.from) query.set("from", input.from);
  if (input.to) query.set("to", input.to);
  if (input.page) query.set("page", String(input.page));
  const result = await flutterwaveRequest<FlutterwaveSettlement[]>(`/settlements${query.size ? `?${query}` : ""}`, {}, `settlements-${input.from ?? ""}-${input.to ?? ""}-${input.page ?? 1}`);
  return result.data ?? [];
}

export async function createFlutterwaveRefund(input: { transactionId: number; amountNaira?: number; comments: string }) {
  const result = await flutterwaveRequest<{ id: number; tx_id: number; flw_ref: string; amount_refunded: number; status: string }>(`/transactions/${input.transactionId}/refund`, {
    method: "POST",
    body: JSON.stringify({ ...(input.amountNaira !== undefined ? { amount: input.amountNaira } : {}), comments: input.comments }),
  }, `refund-${input.comments}`);
  if (!result.data?.id) throw new Error("Flutterwave did not return a refund record.");
  return result.data;
}

export async function getFlutterwaveRefund(refundId: number | string) {
  const response = await fetch(`${getFlutterwaveV3BaseUrl()}/refunds/${encodeURIComponent(String(refundId))}`, {
    headers: makeV3Headers(`refund-status-${refundId}`),
  });
  return readFlutterwaveJson<{ id: number; tx_id?: number; transaction_id?: number; flw_ref: string; amount_refunded: number; status: string }>(response);
}
