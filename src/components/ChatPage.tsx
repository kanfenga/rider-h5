import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, createBooking, getSession, requestHandoff, sendMessage } from "../api";
import { FIELD_LABELS, HOTLINE, HOTLINE_TEL } from "../constants";
import type { Booking, Message, Policy, SessionState } from "../types";
import { formatSlot } from "../format";
import { Icon } from "./Icon";
import { StationPicker } from "./StationPicker";

interface SpeechRecognitionResultEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

interface ChatPageProps {
  session: SessionState;
  token: string;
  offline: boolean;
  onSessionUpdate: (state: SessionState) => void;
  onOpenProfile: () => void;
  onExpired: () => void;
  onBookingCreated: (booking: Booking) => void;
  onOpenResult: () => void;
}

function PolicyCard({ policy }: { policy: Policy }) {
  return (
    <article className="policy-card" data-testid="policy-card">
      <div className="policy-head">
        <span className="policy-tag">
          <Icon name="shield" size={14} /> 政策依据
        </span>
        <span className="policy-topic">{policy.topic}</span>
      </div>
      <h3 className="policy-title">{policy.title}</h3>
      <p className="policy-answer">{policy.answer}</p>
      <p className="policy-source">
        <Icon name="message" size={14} /> 来源：{policy.source}
      </p>
      <p className="policy-disclaimer">
        <strong>免责声明：</strong>
        {policy.disclaimer}
      </p>
    </article>
  );
}

function messageText(message: Message) {
  if (message.policy) return message.policy.answer;
  return message.text;
}

export function ChatPage({
  session,
  token,
  offline,
  onSessionUpdate,
  onOpenProfile,
  onExpired,
  onBookingCreated,
  onOpenResult,
}: ChatPageProps) {
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [handoffing, setHandoffing] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const supportRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const prevStageRef = useRef(session.stage);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const locked = session.stage === "handoff" || session.stage === "ended_minor";
  const done = session.progress.done;
  const total = session.progress.total;
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const quickReplies = locked ? [] : session.quick_replies;

  useEffect(() => {
    const previousStage = prevStageRef.current;
    prevStageRef.current = session.stage;
    if (session.stage === "handoff" || session.stage === "ended_minor") {
      supportRef.current?.scrollIntoView({ block: "center" });
    } else if (
      session.stage === "completed" &&
      previousStage !== "completed" &&
      !session.booking
    ) {
      pickerRef.current?.scrollIntoView({ block: "start" });
    } else {
      endRef.current?.scrollIntoView({ block: "end" });
    }
  }, [session.messages.length, session.stage, session.booking?.id, sending]);

  useEffect(
    () => () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore browser speech cleanup errors
      }
    },
    [],
  );

  async function submitText(raw: string) {
    const text = raw.trim();
    if (!text || sending || handoffing || locked) return;
    if (offline) {
      setError("当前处于离线状态，恢复网络后再继续。");
      return;
    }
    setSending(true);
    setError("");
    try {
      const response = await sendMessage(token, session.session_id, text, session.current_field);
      onSessionUpdate(response.state);
      setInput("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onExpired();
        return;
      }
      if (err instanceof ApiError && err.code === "stale_prompt") {
        try {
          onSessionUpdate(await getSession(token, session.session_id));
          setInput("");
          setError("资料已在其他页面更新，请按最新问题重新作答。");
        } catch (syncError) {
          if (syncError instanceof ApiError && syncError.status === 401) onExpired();
          else setError("同步失败，请刷新后重新回答。");
        }
        return;
      }
      setError(err instanceof Error ? err.message : "发送失败，请稍后重试。");
      setInput(text);
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitText(input);
  }

  async function handleHandoff() {
    if (locked || handoffing || sending) return;
    setHandoffing(true);
    setError("");
    try {
      const response = await requestHandoff(token);
      onSessionUpdate(response.session);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onExpired();
        return;
      }
      setError(err instanceof Error ? err.message : "转接人工失败，请稍后重试。");
    } finally {
      setHandoffing(false);
    }
  }

  function toggleVoice() {
    if (locked || offline || sending) return;
    if (recognitionRef.current && listening) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
      setListening(false);
      return;
    }
    const RecognitionCtor = getSpeechRecognition();
    if (!RecognitionCtor) {
      setVoiceNote("当前浏览器不支持语音输入，请继续使用文字输入。");
      return;
    }
    try {
      const recognition = new RecognitionCtor();
      recognition.lang = "zh-CN";
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.onresult = (event) => {
        let transcript = "";
        for (let index = 0; index < event.results.length; index += 1) {
          transcript += event.results[index][0]?.transcript ?? "";
        }
        const cleaned = transcript.trim();
        if (cleaned) {
          setInput(cleaned);
          setVoiceNote("");
        }
      };
      recognition.onerror = () => {
        setListening(false);
        setVoiceNote("语音识别失败，请改用文字输入。");
      };
      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };
      recognitionRef.current = recognition;
      setVoiceNote("");
      setListening(true);
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setVoiceNote("语音识别启动失败，请改用文字输入。");
    }
  }

  async function reserve(stationId: string, slotStart: string) {
    try {
      const booking = await createBooking(token, stationId, slotStart);
      onBookingCreated(booking);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onExpired();
      }
      throw err;
    }
  }

  const placeholder = locked
    ? session.stage === "handoff"
      ? "人工客服接入中"
      : "报名已结束"
    : session.stage === "completed"
      ? "继续问政策…"
      : "输入回答…";

  const currentFieldLabel = session.current_field
    ? FIELD_LABELS[session.current_field]
    : null;

  return (
    <section className="screen chat-screen" aria-label="AI 报名对话">
      <div className="chat-head">
        <div>
          <h1 className="screen-title" tabIndex={-1}>和 AI 助手聊聊</h1>
          <p className="screen-subtitle">不需要登录，回答 7 个问题即可预约</p>
        </div>
        <div className="chat-head-actions">
          <button
            type="button"
            className="ghost-pill"
            onClick={() => void handleHandoff()}
            disabled={locked || handoffing || sending || offline}
            aria-label="转接人工客服"
            data-testid="handoff-button"
          >
            <Icon name="phone" size={16} />
            {handoffing ? "接入中…" : session.stage === "handoff" ? "人工接入中" : "转人工"}
          </button>
          <button
            type="button"
            className="ghost-pill"
            onClick={onOpenProfile}
            aria-label="我的信息"
            data-testid="open-profile"
          >
            <Icon name="user" size={16} /> 我的
          </button>
        </div>
      </div>

      <div className="progress-card">
        <div className="progress-top">
          <span>报名进度</span>
          <strong data-testid="progress-count">
            {done} / {total}
          </strong>
        </div>
        <div
          className="progress-track"
          role="progressbar"
          aria-label="报名信息收集进度"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
        >
          <div className="progress-fill" style={{ width: `${percent}%` }} />
        </div>
        <div className="progress-meta">
          {session.stage === "completed"
            ? "信息已收集完整，可以预约站点与时段了"
            : session.stage === "handoff"
              ? "已转接人工客服"
              : session.stage === "ended_minor"
                ? "本次报名已结束"
                : currentFieldLabel
                  ? `下一项：${currentFieldLabel}`
                  : "正在准备报名问题"}
        </div>
        <div className="collected-fields" role="group" aria-label="已收集字段" data-testid="collected-fields">
          <span className="collected-label">已收集：</span>
          {session.progress.fields.length > 0 ? (
            session.progress.fields.map((field) => (
              <span key={field} className="field-chip">
                {FIELD_LABELS[field]}
              </span>
            ))
          ) : (
            <span className="field-chip is-empty">尚未填写</span>
          )}
        </div>
      </div>

      <div className="message-list" aria-live="polite">
        {session.messages.map((message) => {
          const isUser = message.role === "user";
          return (
            <div
              key={message.id}
              className={`message-row ${isUser ? "from-user" : "from-assistant"}`}
            >
              {!isUser && (
                <span className="assistant-avatar" aria-hidden="true">
                  AI
                </span>
              )}
              <div className={`bubble ${isUser ? "user-bubble" : "assistant-bubble"}`}>
                {message.policy ? (
                  <PolicyCard policy={message.policy} />
                ) : (
                  <p>{message.text}</p>
                )}
              </div>
            </div>
          );
        })}
        {sending && (
          <div className="message-row from-assistant" aria-label="AI 正在输入">
            <span className="assistant-avatar" aria-hidden="true">
              AI
            </span>
            <div className="bubble assistant-bubble typing-bubble">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {quickReplies.length > 0 && (
        <div className="quick-replies" role="group" aria-label="快捷回复">
          {quickReplies.map((reply) => (
            <button
              key={reply}
              type="button"
              className="quick-chip"
              onClick={() => void submitText(reply)}
              disabled={sending || handoffing || offline}
              data-testid="quick-reply"
            >
              {reply}
            </button>
          ))}
        </div>
      )}

      {session.stage === "handoff" && (
        <div ref={supportRef} className="support-card card" role="status" data-testid="handoff-card">
          <div className="support-icon">
            <Icon name="phone" size={20} />
          </div>
          <div>
            <h3>人工客服正在接入</h3>
            <p>预计 1 分钟内接入，也可以直接拨打客服热线。</p>
            <a href={HOTLINE_TEL} className="phone-link">
              {HOTLINE}
            </a>
          </div>
        </div>
      )}

      {session.stage === "ended_minor" && (
        <div ref={supportRef} className="support-card card" role="status" data-testid="minor-card">
          <div className="support-icon">
            <Icon name="shield" size={20} />
          </div>
          <div>
            <h3>本次报名已结束</h3>
            <p>未满 18 周岁暂不能报名骑手岗位。如有疑问，可联系人工客服。</p>
            <a href={HOTLINE_TEL} className="phone-link">
              {HOTLINE}
            </a>
          </div>
        </div>
      )}

      {session.stage === "completed" && !session.booking && (
        <div ref={pickerRef} className="picker-scroll-anchor">
          <StationPicker
            areaText={
              typeof session.profile.area_text === "string"
                ? session.profile.area_text
                : undefined
            }
            subtitle="按你的意向区域和距离排序，选择站点后再选一个可约时段。"
            onReserve={reserve}
          />
        </div>
      )}

      {session.booking && session.booking.station && (
        <div className="booking-card card" data-testid="booking-summary">
          <div className="card-heading">
            <h2>你已有一条预约</h2>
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
            data-testid="open-result"
          >
            查看预约结果
          </button>
        </div>
      )}

      <div className="composer-shell">
        <div className="composer-inner">
          {(listening || voiceNote) && (
            <div className="composer-note" role="status" data-testid="voice-note">
              {listening ? "正在听，请说话…" : voiceNote}
            </div>
          )}
          {error && (
            <div className="error-banner composer-error" role="alert" data-testid="chat-error">
              {error}
            </div>
          )}
          <form className="composer-form" onSubmit={handleSubmit}>
            <input
              type="text"
              className="composer-input"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={placeholder}
              aria-label="输入消息"
              maxLength={500}
              disabled={locked || handoffing || offline}
              autoComplete="off"
              data-testid="chat-input"
            />
            <button
              type="button"
              className={`voice-btn ${listening ? "is-listening" : ""}`}
              onClick={toggleVoice}
              disabled={locked || handoffing || offline || sending}
              aria-label={listening ? "停止语音输入" : "语音输入"}
              aria-pressed={listening}
              data-testid="voice-btn"
            >
              <Icon name="mic" size={18} />
            </button>
            <button
              type="submit"
              className="send-btn"
              disabled={locked || handoffing || offline || sending || !input.trim()}
              aria-label="发送"
              data-testid="chat-send"
            >
              <Icon name="send" size={18} />
              <span>发送</span>
            </button>
          </form>
          {offline && (
            <div className="composer-note" role="status">
              当前离线，进度已保存在本机；恢复网络后可继续发送。
            </div>
          )}
          {!offline && session.stage === "completed" && (
            <div className="composer-note">
              也可以继续输入「补贴政策」「合同与保险」等了解政策。
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
