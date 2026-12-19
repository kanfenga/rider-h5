import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  cancelBooking,
  rescheduleBooking,
} from "../api";
import { formatDistance, formatSlot } from "../format";
import type { SessionState } from "../types";
import { Icon } from "./Icon";
import { StationPicker } from "./StationPicker";

interface ResultPageProps {
  session: SessionState;
  token: string;
  onBack: () => void;
  onSessionUpdate: (state: SessionState) => void;
  onExpired: () => void;
  onOpenProfile: () => void;
}

export function ResultPage({
  session,
  token,
  onBack,
  onSessionUpdate,
  onExpired,
  onOpenProfile,
}: ResultPageProps) {
  const [editing, setEditing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const feedbackRef = useRef<HTMLDivElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const cancelConfirmRef = useRef<HTMLButtonElement | null>(null);
  const cancelCancelRef = useRef<HTMLButtonElement | null>(null);
  const wasConfirmOpen = useRef(false);

  const booking = session.booking;

  useEffect(() => {
    if (message || error) {
      feedbackRef.current?.scrollIntoView({ block: "center" });
    }
  }, [message, error]);

  useEffect(() => {
    if (confirmCancel) {
      wasConfirmOpen.current = true;
      cancelCancelRef.current?.focus();
    } else if (wasConfirmOpen.current) {
      wasConfirmOpen.current = false;
      cancelButtonRef.current?.focus();
    }
  }, [confirmCancel]);

  useEffect(() => {
    if (!confirmCancel) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!cancelling) setConfirmCancel(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = [cancelConfirmRef.current, cancelCancelRef.current].filter(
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
  }, [confirmCancel, cancelling]);

  function handleExpired(errorValue: unknown): boolean {
    if (errorValue instanceof ApiError && errorValue.status === 401) {
      onExpired();
      return true;
    }
    return false;
  }

  async function reserve(stationId: string, slotStart: string) {
    if (!booking) return;
    try {
      const updated = await rescheduleBooking(token, booking.id, slotStart, stationId);
      onSessionUpdate({ ...session, booking: updated });
      setEditing(false);
      setMessage("预约已更新，请按新的时间到站。");
      setError("");
    } catch (err) {
      if (handleExpired(err)) return;
      throw err;
    }
  }

  async function handleCancel() {
    if (!booking || cancelling) return;
    setCancelling(true);
    setMessage("");
    setError("");
    try {
      await cancelBooking(token, booking.id);
    } catch (err) {
      if (handleExpired(err)) return;
      setError(err instanceof Error ? err.message : "取消预约失败，请稍后重试。");
      setCancelling(false);
      return;
    }
    // The cancellation response is authoritative even if the network drops now.
    onSessionUpdate({ ...session, booking: null });
    setConfirmCancel(false);
    setEditing(false);
    setMessage("预约已取消，你可以返回对话重新选择站点和时段。");
    setCancelling(false);
  }

  return (
    <section className="screen result-screen" aria-labelledby="result-heading">
      <div className="page-head">
        <button
          type="button"
          className="icon-btn"
          onClick={onBack}
          aria-label="返回对话"
          data-testid="result-back"
        >
          <Icon name="arrow-left" size={20} />
        </button>
        <div>
          <h1 className="screen-title" id="result-heading" tabIndex={-1}>
            预约结果
          </h1>
          <p className="screen-subtitle">请核对到站时间与站点信息</p>
        </div>
        <button
          type="button"
          className="ghost-pill"
          onClick={onOpenProfile}
          data-testid="result-open-profile"
        >
          <Icon name="user" size={16} /> 我的
        </button>
      </div>

      <div ref={feedbackRef} className="feedback-region">
        {message && (
          <div className="success-banner" role="status" data-testid="result-message">
            <Icon name="check" size={16} /> {message}
          </div>
        )}
        {error && (
          <div className="error-banner" role="alert" data-testid="result-error">
            {error}
          </div>
        )}
      </div>

      {!booking && (
        <div className="card empty-result" data-testid="result-empty">
          <div className="support-icon">
            <Icon name="clock" size={22} />
          </div>
          <h2>当前没有有效预约</h2>
          <p>你可以返回对话，重新选择站点和可约时段。</p>
          <button
            type="button"
            className="primary-btn"
            onClick={onBack}
            data-testid="result-empty-back"
          >
            返回对话
          </button>
        </div>
      )}

      {booking && booking.status === "cancelled" && (
        <div className="card empty-result" data-testid="result-cancelled">
          <div className="support-icon">
            <Icon name="refresh" size={22} />
          </div>
          <h2>预约已取消</h2>
          <p>如需重新预约，请返回对话选择新的站点与时段。</p>
          <button
            type="button"
            className="primary-btn"
            onClick={onBack}
            data-testid="result-cancel-back"
          >
            返回对话重新预约
          </button>
        </div>
      )}

      {booking && booking.status !== "cancelled" && booking.station && (
        <>
          <div className="card result-card" data-testid="result-card">
            <div className="result-badge">
              <div className="result-check">
                <Icon name="check" size={26} />
              </div>
              <div>
                <div className="result-badge-top">
                  <h2>预约成功</h2>
                  <span className="status-pill">已预约</span>
                </div>
                <p>预约编号：{booking.id}</p>
              </div>
            </div>

            <div className="result-block">
              <div className="result-label">
                <Icon name="pin" size={16} /> 站点
              </div>
              <p className="result-main" data-testid="result-station">
                {booking.station.name}
              </p>
              <p className="result-sub">{booking.station.address}</p>
              <p className="result-sub">
                距你约 {formatDistance(booking.station.distance_km)}
              </p>
            </div>

            <div className="result-block">
              <div className="result-label">
                <Icon name="clock" size={16} /> 到站时间
              </div>
              <p className="result-main" data-testid="result-slot">
                {formatSlot(booking.slot_start)}
              </p>
              <p className="result-sub">请提前 10 分钟到站，凭预约编号联系站长。</p>
            </div>

            <div className="result-block">
              <div className="result-label">
                <Icon name="phone" size={16} /> 站长联系方式
              </div>
              <p className="result-main" data-testid="result-phone">
                {booking.station.phone_display}
              </p>
              <a
                className="primary-btn"
                href={`tel:${booking.station.virtual_phone}`}
                data-testid="result-call"
              >
                <Icon name="phone" size={16} /> 拨打站长虚拟号
              </a>
              <a
                className="secondary-btn"
                href={booking.station.map_url}
                target="_blank"
                rel="noreferrer"
                data-testid="result-map"
              >
                <Icon name="map" size={16} /> 打开地图导航
              </a>
            </div>

            <div className="result-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => {
                  setEditing((value) => !value);
                  setError("");
                  setMessage("");
                }}
                aria-expanded={editing}
                data-testid="result-reschedule"
              >
                <Icon name="edit" size={16} /> {editing ? "收起改约" : "改约时间 / 站点"}
              </button>
              {!confirmCancel ? (
                <button
                  ref={cancelButtonRef}
                  type="button"
                  className="danger-btn"
                  onClick={() => {
                    setConfirmCancel(true);
                    setError("");
                    setMessage("");
                  }}
                  data-testid="result-cancel"
                >
                  <Icon name="x" size={16} /> 取消预约
                </button>
              ) : (
                <div
                  className="confirm-panel"
                  role="alertdialog"
                  aria-modal="true"
                  aria-label="确认取消预约"
                  tabIndex={-1}
                  data-testid="result-cancel-panel"
                >
                  <p>取消后该时段会释放给其他报名者，确定要取消吗？</p>
                  <div className="confirm-actions">
                    <button
                      ref={cancelConfirmRef}
                      type="button"
                      className="danger-btn"
                      onClick={() => void handleCancel()}
                      disabled={cancelling}
                      data-testid="result-cancel-confirm"
                    >
                      {cancelling ? "正在取消…" : "确认取消预约"}
                    </button>
                    <button
                      ref={cancelCancelRef}
                      type="button"
                      className="secondary-btn"
                      onClick={() => setConfirmCancel(false)}
                      disabled={cancelling}
                      data-testid="result-cancel-cancel"
                    >
                      再想想
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {editing && (
            <StationPicker
              areaText={
                typeof session.profile.area_text === "string"
                  ? session.profile.area_text
                  : undefined
              }
              initialStationId={booking.station_id}
              title="改约站点与时段"
              subtitle="可更换站点或时段；提交后以新预约为准。"
              submitLabel="确认改约"
              onReserve={reserve}
              onCancel={() => setEditing(false)}
            />
          )}

          <div className="card arrival-card" data-testid="result-arrival-notes">
            <div className="card-heading">
              <h2>到站须知</h2>
              <Icon name="shield" size={18} />
            </div>
            <ul className="arrival-list">
              <li>请提前 10 分钟到达站点，并携带有效身份证件用于现场核验。</li>
              <li>骑电动车到站时请佩戴安全头盔，并遵守交通规则。</li>
              <li>到站后请联系站长签到；如无法按时到站，请先在页面改约或取消。</li>
              <li>站点不收取任何报名费用，请警惕任何形式的收费要求。</li>
            </ul>
            <p className="helper-text">
              本页面为演示环境，岗位、站点、名额与联系方式均为合成示例。
            </p>
          </div>
        </>
      )}
    </section>
  );
}
