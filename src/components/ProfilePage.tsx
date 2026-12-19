import { useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  exportMe,
  patchMe,
  requestHandoff,
  withdrawMe,
} from "../api";
import {
  FIELD_LABELS,
  FIELD_ORDER,
  FIELD_PLACEHOLDERS,
  HOTLINE,
  HOTLINE_TEL,
  JOB_TYPE_OPTIONS,
  channelLabel,
} from "../constants";
import { formatDateTime, formatSlot } from "../format";
import type { FieldKey, Profile, SessionState } from "../types";
import { Icon } from "./Icon";

interface ProfilePageProps {
  session: SessionState;
  token: string;
  onBack: () => void;
  onSessionUpdate: (state: SessionState) => void;
  onExpired: () => void;
  onWithdrawn: (message: string) => void;
  onOpenResult: () => void;
}

type FormState = Record<FieldKey, string>;

function toForm(profile: Profile): FormState {
  return {
    name: typeof profile.name === "string" ? profile.name : "",
    birth_ym: typeof profile.birth_ym === "string" ? profile.birth_ym : "",
    area_text: typeof profile.area_text === "string" ? profile.area_text : "",
    job_type: typeof profile.job_type === "string" ? profile.job_type : "",
    has_ebike:
      profile.has_ebike === true ? "true" : profile.has_ebike === false ? "false" : "",
    start_text: typeof profile.start_text === "string" ? profile.start_text : "",
    experience_text:
      typeof profile.experience_text === "string" ? profile.experience_text : "",
  };
}

export function ProfilePage({
  session,
  token,
  onBack,
  onSessionUpdate,
  onExpired,
  onWithdrawn,
  onOpenResult,
}: ProfilePageProps) {
  const [baseline, setBaseline] = useState<Profile>(session.profile);
  const [form, setForm] = useState<FormState>(() => toForm(session.profile));
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [handoffing, setHandoffing] = useState(false);
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const feedbackRef = useRef<HTMLDivElement | null>(null);
  const withdrawButtonRef = useRef<HTMLButtonElement | null>(null);
  const withdrawConfirmRef = useRef<HTMLButtonElement | null>(null);
  const withdrawCancelRef = useRef<HTMLButtonElement | null>(null);
  const wasWithdrawOpen = useRef(false);

  useEffect(() => {
    if (message || error) {
      feedbackRef.current?.scrollIntoView({ block: "center" });
    }
  }, [message, error]);

  useEffect(() => {
    if (showWithdraw) {
      wasWithdrawOpen.current = true;
      withdrawCancelRef.current?.focus();
    } else if (wasWithdrawOpen.current) {
      wasWithdrawOpen.current = false;
      withdrawButtonRef.current?.focus();
    }
  }, [showWithdraw]);

  useEffect(() => {
    if (!showWithdraw) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!withdrawing) setShowWithdraw(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = [withdrawConfirmRef.current, withdrawCancelRef.current].filter(
        (element): element is HTMLButtonElement => element !== null && !element.disabled,
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showWithdraw, withdrawing]);

  const changes = useMemo(() => {
    const result: Partial<Record<FieldKey, string | boolean>> = {};
    for (const field of FIELD_ORDER) {
      if (field === "has_ebike") {
        if (form.has_ebike === "") continue;
        const current = form.has_ebike === "true";
        const original = baseline.has_ebike;
        if (current !== original) result.has_ebike = current;
      } else {
        const current = form[field].trim();
        const original = typeof baseline[field] === "string" ? baseline[field] : "";
        if (current !== original) result[field] = current;
      }
    }
    return result;
  }, [baseline, form]);

  const hasChanges = Object.keys(changes).length > 0;

  function handleExpired(errorValue: unknown): boolean {
    if (errorValue instanceof ApiError && errorValue.status === 401) {
      onExpired();
      return true;
    }
    return false;
  }

  async function handleSave() {
    if (saving) return;
    setMessage("");
    setError("");
    if (!hasChanges) {
      setMessage("没有需要保存的更改。");
      return;
    }
    setSaving(true);
    try {
      const me = await patchMe(token, changes);
      onSessionUpdate(me.state);
      setBaseline(me.profile);
      setForm(toForm(me.profile));
      setMessage("信息已保存。");
    } catch (err) {
      if (handleExpired(err)) return;
      setError(err instanceof Error ? err.message : "保存失败，请稍后重试。");
    } finally {
      setSaving(false);
    }
  }

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    setMessage("");
    setError("");
    try {
      const { blob, filename } = await exportMe(token);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`信息副本已下载：${filename}`);
    } catch (err) {
      if (handleExpired(err)) return;
      setError(err instanceof Error ? err.message : "下载失败，请稍后重试。");
    } finally {
      setExporting(false);
    }
  }

  async function handleWithdraw() {
    if (withdrawing) return;
    setWithdrawing(true);
    setMessage("");
    setError("");
    try {
      const response = await withdrawMe(token);
      onWithdrawn(response.message);
    } catch (err) {
      if (handleExpired(err)) return;
      setError(err instanceof Error ? err.message : "撤回授权失败，请稍后重试。");
      setShowWithdraw(false);
    } finally {
      setWithdrawing(false);
    }
  }

  async function handleHandoff() {
    if (handoffing) return;
    setHandoffing(true);
    setMessage("");
    setError("");
    try {
      const response = await requestHandoff(token, "profile_requested");
      onSessionUpdate(response.session);
      setMessage("已转接人工客服，可稍候接入或直接拨打客服热线。");
    } catch (err) {
      if (handleExpired(err)) return;
      setError(err instanceof Error ? err.message : "转接人工失败，请稍后重试。");
    } finally {
      setHandoffing(false);
    }
  }

  function updateField(field: FieldKey, value: string) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  return (
    <section className="screen profile-screen" aria-labelledby="profile-heading">
      <div className="page-head">
        <button
          type="button"
          className="icon-btn"
          onClick={onBack}
          aria-label="返回对话"
          data-testid="profile-back"
        >
          <Icon name="arrow-left" size={20} />
        </button>
        <div>
          <h1 className="screen-title" id="profile-heading" tabIndex={-1}>
            我的报名信息
          </h1>
          <p className="screen-subtitle">查看、更正、下载或撤回你的信息</p>
        </div>
      </div>

      <div ref={feedbackRef} className="feedback-region">
        {message && (
          <div className="success-banner" role="status" data-testid="profile-message">
            <Icon name="check" size={16} /> {message}
          </div>
        )}
        {error && (
          <div className="error-banner" role="alert" data-testid="profile-error">
            {error}
          </div>
        )}
      </div>

      <div className="card profile-card">
        <div className="card-heading">
          <h2>基本信息</h2>
          <span className="status-pill">{session.progress.done} / {session.progress.total}</span>
        </div>
        <p className="card-subtitle">
          下面是你已经提交的信息，可以直接修改后保存。所有数据均为演示数据。
        </p>

        <form
          id="profile-form"
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          {FIELD_ORDER.map((field) => {
            const label = FIELD_LABELS[field];
            if (field === "job_type") {
              return (
                <label className="form-field" key={field} htmlFor={`field-${field}`}>
                  <span className="form-label">{label}</span>
                  <select
                    id={`field-${field}`}
                    className="text-input"
                    value={form[field]}
                    onChange={(event) => updateField(field, event.target.value)}
                    data-testid={`field-${field}`}
                  >
                    <option value="">请选择</option>
                    {JOB_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
            if (field === "has_ebike") {
              return (
                <label className="form-field" key={field} htmlFor={`field-${field}`}>
                  <span className="form-label">{label}</span>
                  <select
                    id={`field-${field}`}
                    className="text-input"
                    value={form[field]}
                    onChange={(event) => updateField(field, event.target.value)}
                    data-testid={`field-${field}`}
                  >
                    <option value="">请选择</option>
                    <option value="true">有电动车</option>
                    <option value="false">没有电动车</option>
                  </select>
                </label>
              );
            }
            return (
              <label className="form-field" key={field} htmlFor={`field-${field}`}>
                <span className="form-label">{label}</span>
                <input
                  id={`field-${field}`}
                  className="text-input"
                  type="text"
                  value={form[field]}
                  placeholder={FIELD_PLACEHOLDERS[field]}
                  onChange={(event) => updateField(field, event.target.value)}
                  data-testid={`field-${field}`}
                />
              </label>
            );
          })}
        </form>

        <button
          type="submit"
          form="profile-form"
          className="primary-btn"
          disabled={saving || !hasChanges}
          data-testid="profile-save"
        >
          {saving ? "保存中…" : hasChanges ? "保存修改" : "保存修改"}
        </button>
        {!hasChanges && (
          <p className="helper-text">修改任意一项后即可保存。</p>
        )}
      </div>

      {session.booking && session.booking.station && (
        <div className="card profile-card">
          <div className="card-heading">
            <h2>我的预约</h2>
            <span className="status-pill">已预约</span>
          </div>
          <p className="booking-line">
            <Icon name="pin" size={16} /> {session.booking.station.name}
          </p>
          <p className="booking-line">
            <Icon name="clock" size={16} /> {formatSlot(session.booking.slot_start)}
          </p>
          <button
            type="button"
            className="primary-btn"
            onClick={onOpenResult}
            data-testid="profile-open-result"
          >
            查看预约结果
          </button>
        </div>
      )}

      <div className="card profile-card">
        <div className="card-heading">
          <h2>数据与授权</h2>
          <Icon name="shield" size={18} />
        </div>
        <dl className="info-list">
          <div>
            <dt>授权版本</dt>
            <dd>{session.consent.version ?? "—"}</dd>
          </div>
          <div>
            <dt>同意时间</dt>
            <dd>{formatDateTime(session.consent.at)}</dd>
          </div>
          <div>
            <dt>信息保存至</dt>
            <dd>{formatDateTime(session.consent.retention_until)}</dd>
          </div>
          <div>
            <dt>来源渠道</dt>
            <dd>{channelLabel(session.source_channel)}</dd>
          </div>
        </dl>
        <p className="helper-text">
          你可以下载自己的信息副本；撤回授权后，本机会同时清空会话缓存与报名信息。
        </p>
        <button
          type="button"
          className="secondary-btn"
          onClick={() => void handleExport()}
          disabled={exporting}
          data-testid="profile-export"
        >
          <Icon name="download" size={16} /> {exporting ? "正在生成…" : "下载信息副本"}
        </button>
        {!showWithdraw ? (
          <button
            ref={withdrawButtonRef}
            type="button"
            className="danger-btn"
            onClick={() => setShowWithdraw(true)}
            data-testid="profile-withdraw"
          >
            <Icon name="trash" size={16} /> 撤回授权并删除
          </button>
        ) : (
          <div
            className="confirm-panel"
            role="alertdialog"
            aria-modal="true"
            aria-label="确认撤回授权"
            tabIndex={-1}
            data-testid="withdraw-panel"
          >
            <p>
              撤回后将删除你的报名信息、预约与会话，且无法恢复。确定要撤回授权吗？
            </p>
            <div className="confirm-actions">
              <button
                ref={withdrawConfirmRef}
                type="button"
                className="danger-btn"
                onClick={() => void handleWithdraw()}
                disabled={withdrawing}
                data-testid="profile-withdraw-confirm"
              >
                {withdrawing ? "正在删除…" : "确认撤回"}
              </button>
              <button
                ref={withdrawCancelRef}
                type="button"
                className="secondary-btn"
                onClick={() => setShowWithdraw(false)}
                disabled={withdrawing}
                data-testid="profile-withdraw-cancel"
              >
                再想想
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card profile-card">
        <div className="card-heading">
          <h2>需要帮助</h2>
          <Icon name="phone" size={18} />
        </div>
        <p className="helper-text">
          AI 助手可能无法覆盖你的全部情况，可以随时转人工客服。
        </p>
        {session.stage === "handoff" ? (
          <div className="handoff-inline" data-testid="profile-handoff-card">
            <Icon name="check" size={16} /> 人工客服正在接入，请稍候。
          </div>
        ) : (
          <button
            type="button"
            className="secondary-btn"
            onClick={() => void handleHandoff()}
            disabled={handoffing}
            data-testid="profile-handoff"
          >
            <Icon name="message" size={16} /> {handoffing ? "正在转接…" : "联系人工客服"}
          </button>
        )}
        <a className="phone-link" href={HOTLINE_TEL} data-testid="profile-hotline">
          客服热线：{HOTLINE}
        </a>
      </div>
    </section>
  );
}
