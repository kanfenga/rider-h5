import type {
  Booking,
  ConsentResponse,
  FieldKey,
  HandoffResponse,
  MeResponse,
  MessageResponse,
  SessionState,
  StationsResponse,
} from "./types";

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  token?: string | null;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(0, "network_error", "网络连接失败，请检查网络后重试。");
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const details = (data ?? {}) as { code?: unknown; message?: unknown };
    const message =
      typeof details.message === "string" && details.message
        ? details.message
        : `请求失败（${response.status}）`;
    const code = typeof details.code === "string" ? details.code : "http_error";
    throw new ApiError(response.status, code, message);
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new ApiError(502, "invalid_response", "服务返回异常，请稍后重试。");
  }
  return data as T;
}

export function createConsent(payload: {
  consent_version: string;
  source_channel: string;
}): Promise<ConsentResponse> {
  return request<ConsentResponse>("/api/v1/consents", {
    method: "POST",
    body: payload,
  });
}

export function getSession(token: string, sessionId: string): Promise<SessionState> {
  return request<SessionState>(
    `/api/v1/agent/sessions/${encodeURIComponent(sessionId)}`,
    { token },
  );
}

export function sendMessage(
  token: string,
  sessionId: string,
  text: string,
  expectedField: FieldKey | null,
): Promise<MessageResponse> {
  return request<MessageResponse>(
    `/api/v1/agent/sessions/${encodeURIComponent(sessionId)}/messages`,
    { method: "POST", token, body: { text, expected_field: expectedField } },
  );
}

export function getStations(areaText?: string | null): Promise<StationsResponse> {
  const query = areaText?.trim()
    ? `?area_text=${encodeURIComponent(areaText.trim())}`
    : "";
  return request<StationsResponse>(`/api/v1/stations${query}`);
}

export function createBooking(
  token: string,
  stationId: string,
  slotStart: string,
): Promise<Booking> {
  return request<Booking>("/api/v1/bookings", {
    method: "POST",
    token,
    body: { station_id: stationId, slot_start: slotStart },
  });
}

export function rescheduleBooking(
  token: string,
  bookingId: string,
  slotStart: string,
  stationId?: string,
): Promise<Booking> {
  return request<Booking>(
    `/api/v1/bookings/${encodeURIComponent(bookingId)}/reschedule`,
    {
      method: "POST",
      token,
      body: stationId ? { slot_start: slotStart, station_id: stationId } : { slot_start: slotStart },
    },
  );
}

export function cancelBooking(token: string, bookingId: string): Promise<Booking> {
  return request<Booking>(
    `/api/v1/bookings/${encodeURIComponent(bookingId)}/cancel`,
    { method: "POST", token },
  );
}

export function getMe(token: string): Promise<MeResponse> {
  return request<MeResponse>("/api/v1/me", { token });
}

export function patchMe(
  token: string,
  payload: Partial<Record<FieldKey, string | boolean>>,
): Promise<MeResponse & {state: SessionState}> {
  return request<MeResponse & {state: SessionState}>("/api/v1/me", {
    method: "PATCH",
    token,
    body: payload,
  });
}

export function withdrawMe(token: string): Promise<{ success: boolean; message: string }> {
  return request<{ success: boolean; message: string }>("/api/v1/me/withdraw", {
    method: "POST",
    token,
  });
}

export function requestHandoff(token: string, reason?: string): Promise<HandoffResponse> {
  return request<HandoffResponse>("/api/v1/handoff", {
    method: "POST",
    token,
    body: reason ? { reason } : {},
  });
}

export async function exportMe(token: string): Promise<{ blob: Blob; filename: string }> {
  let response: Response;
  try {
    response = await fetch("/api/v1/me/export", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new ApiError(0, "network_error", "网络连接失败，请检查网络后重试。");
  }

  if (!response.ok) {
    let data: { code?: unknown; message?: unknown } = {};
    try {
      data = (await response.json()) as { code?: unknown; message?: unknown };
    } catch {
      // ignore malformed error body
    }
    const message =
      typeof data.message === "string" && data.message
        ? data.message
        : `下载失败（${response.status}）`;
    throw new ApiError(
      response.status,
      typeof data.code === "string" ? data.code : "http_error",
      message,
    );
  }

  const disposition = response.headers.get("Content-Disposition") ?? "";
  const matched = disposition.match(/filename="?([^";]+)"?/i);
  const filename = matched?.[1] ? decodeURIComponent(matched[1]) : "我的报名信息.json";
  return { blob: await response.blob(), filename };
}
