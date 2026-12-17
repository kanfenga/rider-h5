import type { FieldKey } from "./types";

export const CONSENT_VERSION = "2025-11";
export const HOTLINE = "400-800-1234";
export const HOTLINE_TEL = "tel:4008001234";

export const FIELD_LABELS: Record<FieldKey, string> = {
  name: "称呼",
  birth_ym: "出生年月",
  area_text: "意向区域",
  job_type: "岗位意向",
  has_ebike: "车辆",
  start_text: "到岗时间",
  experience_text: "配送经验",
};

export const FIELD_ORDER: FieldKey[] = [
  "name",
  "birth_ym",
  "area_text",
  "job_type",
  "has_ebike",
  "start_text",
  "experience_text",
];

export const FIELD_PLACEHOLDERS: Record<FieldKey, string> = {
  name: "例如：小陈",
  birth_ym: "例如：1998-06",
  area_text: "例如：厦门市思明区",
  job_type: "请选择",
  has_ebike: "请选择",
  start_text: "例如：3 天内",
  experience_text: "例如：无经验",
};

export const JOB_TYPE_OPTIONS = [
  { value: "fulltime", label: "全职" },
  { value: "parttime", label: "兼职" },
  { value: "undecided", label: "还没想好" },
];

export const CHANNEL_LABELS: Record<string, string> = {
  qr_siming: "思明区站点二维码",
  qr_huli: "湖里区站点二维码",
  qr_jimei: "集美区站点二维码",
  direct_web: "官网入口",
  shortlink: "活动短链接",
  direct: "直接访问",
};

export function channelLabel(channel?: string | null): string {
  if (!channel) return "直接访问";
  return CHANNEL_LABELS[channel] ?? channel;
}

export function jobTypeLabel(value?: string | boolean): string {
  if (value === "fulltime") return "全职";
  if (value === "parttime") return "兼职";
  if (value === "undecided") return "还没想好";
  return "—";
}

export function ebikeLabel(value?: string | boolean): string {
  if (value === true) return "有电动车";
  if (value === false) return "没有电动车";
  return "—";
}
