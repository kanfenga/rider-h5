import { useCallback, useEffect, useState } from "react";
import { getStations } from "../api";
import { formatDistance, formatSlot } from "../format";
import type { Station } from "../types";
import { Icon } from "./Icon";

interface StationPickerProps {
  areaText?: string;
  initialStationId?: string;
  title?: string;
  subtitle?: string;
  submitLabel?: string;
  onReserve: (stationId: string, slotStart: string) => Promise<void>;
  onCancel?: () => void;
}

export function StationPicker({
  areaText,
  initialStationId,
  title = "选择附近站点与时段",
  subtitle,
  submitLabel = "确认预约",
  onReserve,
  onCancel,
}: StationPickerProps) {
  const [stations, setStations] = useState<Station[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedStationId, setSelectedStationId] = useState<string>("");
  const [selectedSlot, setSelectedSlot] = useState<string>("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await getStations(areaText);
      setStations(response.stations);
      setSelectedStationId((current) => {
        if (current && response.stations.some((station) => station.id === current)) {
          return current;
        }
        if (
          initialStationId &&
          response.stations.some((station) => station.id === initialStationId)
        ) {
          return initialStationId;
        }
        const firstAvailable = response.stations.find(
          (station) => station.open_quota > 0 && station.slots.length > 0,
        );
        return firstAvailable?.id ?? "";
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "站点加载失败，请重试。");
    } finally {
      setLoading(false);
    }
  }, [areaText, initialStationId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const selected = stations.find((station) => station.id === selectedStationId);
    if (!selected || selected.open_quota <= 0) {
      setSelectedSlot("");
      return;
    }
    if (selectedSlot && !selected.slots.includes(selectedSlot)) {
      setSelectedSlot("");
    }
  }, [stations, selectedStationId, selectedSlot]);

  async function handleSubmit() {
    if (!selectedStationId || !selectedSlot || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await onReserve(selectedStationId, selectedSlot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "预约提交失败，请重试。");
      setSelectedSlot("");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const selectedStation = stations.find((station) => station.id === selectedStationId);

  return (
    <section className="picker card" data-testid="station-picker" aria-label="站点与时段选择">
      <div className="card-heading">
        <div>
          <h2>{title}</h2>
          {subtitle && <p className="card-subtitle">{subtitle}</p>}
        </div>
        <span className="area-chip">
          <Icon name="pin" size={14} />
          {areaText ? areaText : "按距离推荐"}
        </span>
      </div>

      {loading && <div className="loading-line">正在加载可约站点…</div>}

      {loadError && (
        <div className="error-banner" role="alert">
          {loadError}
          <button type="button" className="link-btn" onClick={() => void load()}>
            重新加载
          </button>
        </div>
      )}

      {!loading && !loadError && stations.length === 0 && (
        <div className="empty-state">附近暂时没有可约站点，请稍后重试或联系人工客服。</div>
      )}

      <div className="station-list">
        {stations.map((station) => {
          const selected = selectedStationId === station.id;
          const full = station.open_quota <= 0 || station.slots.length === 0;
          return (
            <div
              key={station.id}
              className={`station-card ${selected ? "is-selected" : ""} ${full ? "is-full" : ""}`}
            >
              <button
                type="button"
                className="station-head"
                onClick={() => {
                  setSelectedStationId(station.id);
                  setSelectedSlot("");
                  setError("");
                }}
                disabled={full}
                aria-pressed={selected}
                aria-expanded={selected}
                aria-label={`${station.name}，${full ? "已约满" : `剩余名额 ${station.open_quota}`}`}
                data-testid="station-option"
              >
                <span className="station-radio" aria-hidden="true">
                  {selected ? <Icon name="check" size={14} /> : null}
                </span>
                <span className="station-body">
                  <span className="station-name">{station.name}</span>
                  <span className="station-address">{station.address}</span>
                  <span className="station-meta">
                    <span className="meta-item">
                      <Icon name="pin" size={13} /> {formatDistance(station.distance_km)}
                    </span>
                    <span className="quota-pill">{full ? "已约满" : `剩余名额 ${station.open_quota}`}</span>
                  </span>
                </span>
              </button>

              {selected && !full && (
                <div className="slot-area">
                  <div className="slot-title">
                    <Icon name="clock" size={14} /> 可约时段
                  </div>
                  <div className="slot-grid">
                    {station.slots.map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        className={`slot-chip ${selectedSlot === slot ? "is-selected" : ""}`}
                        onClick={() => {
                          setSelectedSlot(slot);
                          setError("");
                        }}
                        aria-pressed={selectedSlot === slot}
                        data-testid="slot-option"
                      >
                        {formatSlot(slot)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {selectedStation && (
        <p className="picker-hint">
          已选：{selectedStation.name}
          {selectedSlot ? ` · ${formatSlot(selectedSlot)}` : " · 请选择时段"}
        </p>
      )}

      {error && (
        <div className="error-banner" role="alert" data-testid="reserve-error">
          {error}
        </div>
      )}

      <div className="picker-actions">
        <button
          type="button"
          className="primary-btn"
          onClick={() => void handleSubmit()}
          disabled={!selectedStationId || !selectedSlot || submitting || loading}
          data-testid="reserve-submit"
        >
          {submitting ? "提交中…" : submitLabel}
        </button>
        {onCancel && (
          <button
            type="button"
            className="secondary-btn"
            onClick={onCancel}
            disabled={submitting}
            data-testid="picker-cancel"
          >
            取消
          </button>
        )}
      </div>
    </section>
  );
}
