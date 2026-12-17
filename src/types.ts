export type FieldKey =
  | "name"
  | "birth_ym"
  | "area_text"
  | "job_type"
  | "has_ebike"
  | "start_text"
  | "experience_text";

export type Screen = "consent" | "chat" | "profile" | "result";

export interface Policy {
  topic: string;
  title: string;
  answer: string;
  source: string;
  disclaimer: string;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  ts?: string;
  quick_replies?: string[];
  actions?: string[];
  kind?: string;
  policy?: Policy;
}

export interface Progress {
  done: number;
  total: number;
  fields: FieldKey[];
}

export interface Station {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  distance_km: number;
  open_quota: number;
  slots: string[];
  phone_display: string;
  virtual_phone: string;
  map_url: string;
}

export interface Booking {
  id: string;
  candidate_id: string;
  station_id: string;
  slot_start: string;
  status: string;
  created_at?: string | null;
  updated_at?: string | null;
  station: Station | null;
}

export interface ConsentInfo {
  version: string | null;
  at: string | null;
  retention_until: string | null;
}

export type Profile = Partial<Record<FieldKey, string | boolean>>;

export interface SessionState {
  session_id: string;
  candidate_id: string;
  stage: string;
  current_field: FieldKey | null;
  progress: Progress;
  messages: Message[];
  quick_replies: string[];
  actions: string[];
  profile: Profile;
  labels: Record<FieldKey, string>;
  consent: ConsentInfo;
  source_channel?: string | null;
  booking: Booking | null;
  ai_identity?: { name: string; model: string; notice: string };
}

export interface ConsentResponse extends SessionState {
  session_token: string;
  consent_id: string;
  consent_version: string;
  consent_at: string;
  retention_until: string;
}

export interface MessageResponse {
  reply: string;
  quick_replies: string[];
  progress: Progress;
  actions: string[];
  policy?: Policy | null;
  message: Message;
  state: SessionState;
}

export interface HandoffResponse {
  status: string;
  message: string;
  session: SessionState;
}

export interface MeResponse {
  candidate_id: string;
  session_id: string;
  profile: Profile;
  labels: Record<FieldKey, string>;
  field_order: FieldKey[];
  progress: Progress;
  status: string;
  stage: string;
  source_channel?: string | null;
  consent: ConsentInfo;
  booking: Booking | null;
  ai_identity?: { name: string; model: string; notice: string };
}

export interface StationsResponse {
  stations: Station[];
  area_text?: string | null;
  generated_at?: string;
}
