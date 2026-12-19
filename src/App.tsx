import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApiError, getSession } from "./api";
import { ChatPage } from "./components/ChatPage";
import { ConsentPage } from "./components/ConsentPage";
import { ProfilePage } from "./components/ProfilePage";
import { ResultPage } from "./components/ResultPage";
import type {
  Booking,
  ConsentResponse,
  Screen,
  SessionState,
} from "./types";
import {
  clearStoredSession,
  loadStoredSession,
  saveStoredSession,
} from "./storage";

const CHANNEL_ALIASES: Record<string, string> = {
  qr_siming: "qr_siming",
  siming: "qr_siming",
  qr_huli: "qr_huli",
  huli: "qr_huli",
  qr_jimei: "qr_jimei",
  jimei: "qr_jimei",
  direct_web: "direct_web",
  web: "direct_web",
  shortlink: "shortlink",
  short: "shortlink",
  direct: "direct",
};

function channelFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = (
      params.get("channel") ??
      params.get("source") ??
      params.get("source_channel") ??
      params.get("ch") ??
      ""
    )
      .trim()
      .toLowerCase();
    if (!raw) return "direct";
    return CHANNEL_ALIASES[raw] ?? raw;
  } catch {
    return "direct";
  }
}

function toSessionState(response: ConsentResponse): SessionState {
  return {
    session_id: response.session_id,
    candidate_id: response.candidate_id,
    stage: response.stage,
    current_field: response.current_field,
    progress: response.progress,
    messages: response.messages,
    quick_replies: response.quick_replies,
    actions: response.actions,
    profile: response.profile,
    labels: response.labels,
    consent: response.consent,
    source_channel: response.source_channel,
    booking: response.booking,
    ai_identity: response.ai_identity,
  };
}

export default function App() {
  const [channel] = useState<string>(() => channelFromUrl());
  const [screen, setScreen] = useState<Screen>("consent");
  const [session, setSession] = useState<SessionState | null>(null);
  const [token, setToken] = useState("");
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [syncFailed, setSyncFailed] = useState(false);
  const [notice, setNotice] = useState("");
  const [booting, setBooting] = useState(true);

  const revision = useRef(0);
  const offline = !online || syncFailed;

  const expireSession = useCallback((reason?: string) => {
    revision.current++;
    setSyncFailed(false);
    clearStoredSession();
    setSession(null);
    setToken("");
    setScreen("consent");
    setNotice(reason ?? "会话已过期，请重新同意并开始报名。");
  }, []);

  const syncFromServer = useCallback(
    async (activeToken: string, activeSessionId: string) => {
      const current = ++revision.current;
      try {
        const fresh = await getSession(activeToken, activeSessionId);
        if (current !== revision.current) return false;
        setSession(fresh);
        setSyncFailed(false);
        return true;
      } catch (err) {
        if (current !== revision.current) return false;
        if (err instanceof ApiError && err.status === 401) {
          expireSession();
          return false;
        }
        setSyncFailed(true);
        return false;
      }
    },
    [expireSession],
  );

  useEffect(() => {
    const stored = loadStoredSession();
    if (!stored) {
      setBooting(false);
      return;
    }
    setToken(stored.token);
    setSession(stored.state);
    setScreen(stored.screen === "consent" ? "chat" : stored.screen);
    const isOnline =
      typeof navigator === "undefined" ? true : navigator.onLine;
    setOnline(isOnline);
    if (isOnline) {
      void syncFromServer(stored.token, stored.sessionId).finally(() =>
        setBooting(false),
      );
    } else {
      setBooting(false);
    }
  }, [syncFromServer]);

  useEffect(() => {
    function handleOnline() {
      setOnline(true);
      setSyncFailed(false);
      if (token && session) {
        void syncFromServer(token, session.session_id);
      }
    }
    function handleOffline() {
      setOnline(false);
    }
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [session, syncFromServer, token]);

  useEffect(() => {
    if (!token || !session) return;
    saveStoredSession({
      token,
      sessionId: session.session_id,
      candidateId: session.candidate_id,
      state: session,
      screen,
      channel: session.source_channel ?? channel,
      savedAt: Date.now(),
    });
  }, [channel, screen, session, token]);

  useEffect(() => {
    if (!syncFailed || !online || !token || !session) return;
    const timer = window.setInterval(() => {
      void syncFromServer(token, session.session_id);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [online, session, syncFailed, syncFromServer, token]);

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    const heading = document.querySelector<HTMLElement>(".app-main h1");
    heading?.focus({ preventScroll: true });
  }, [screen]);

  useEffect(() => {
    const titles: Record<Screen, string> = {
      consent: "骑手报名 · AI 助手",
      chat: "AI 报名对话 · 骑手报名",
      profile: "我的报名信息 · 骑手报名",
      result: "预约结果 · 骑手报名",
    };
    document.title = titles[screen];
  }, [screen]);

  function handleConsented(response: ConsentResponse) {
    const state = toSessionState(response);
    setToken(response.session_token);
    revision.current++;
    setSession(state);
    setScreen("chat");
    setNotice("");
  }

  function handleSessionUpdate(state: SessionState) {
    revision.current++;
    setSession(state);
  }

  function handleBookingCreated(booking: Booking) {
    if (!session) return;
    revision.current++;
    setSession({ ...session, booking });
    setScreen("result");
  }

  function handleWithdrawn(messageText: string) {
    revision.current++;
    setSyncFailed(false);
    clearStoredSession();
    setSession(null);
    setToken("");
    setScreen("consent");
    setNotice(messageText || "已撤回授权并删除报名信息与会话，本机缓存已清理。");
  }

  const identityNotice =
    session?.ai_identity?.notice ??
    "本服务由 AI 助手提供，回复仅供参考；重要政策以站点最新公示为准。";

  const retrySync = useCallback(() => {
    if (!token || !session) return;
    setSyncFailed(false);
    void syncFromServer(token, session.session_id);
  }, [session, syncFromServer, token]);

  const currentView = useMemo(() => {
    if (!session || !token) {
      return (
        <ConsentPage channel={channel} onConsented={handleConsented} />
      );
    }
    if (screen === "profile") {
      return (
        <ProfilePage
          session={session}
          token={token}
          onBack={() => setScreen("chat")}
          onSessionUpdate={handleSessionUpdate}
          onExpired={() => expireSession()}
          onWithdrawn={handleWithdrawn}
          onOpenResult={() => setScreen("result")}
        />
      );
    }
    if (screen === "result") {
      return (
        <ResultPage
          session={session}
          token={token}
          onBack={() => setScreen("chat")}
          onSessionUpdate={handleSessionUpdate}
          onExpired={() => expireSession()}
          onOpenProfile={() => setScreen("profile")}
        />
      );
    }
    return (
      <ChatPage
        session={session}
        token={token}
        offline={offline}
        onSessionUpdate={handleSessionUpdate}
        onOpenProfile={() => setScreen("profile")}
        onExpired={() => expireSession()}
        onBookingCreated={handleBookingCreated}
        onOpenResult={() => setScreen("result")}
      />
    );
  }, [channel, expireSession, handleConsented, offline, screen, session, token]);

  return (
    <div className="app">
      <div className="app-topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <span className="brand-wheel" />
          </span>
          <span className="brand-text">
            <strong>鹭岛骑手</strong>
            <small>同城配送招募</small>
          </span>
        </div>
        <div className="topbar-actions">
          <span
            className="ai-badge"
            title={identityNotice}
            role="note"
            aria-label={`本服务由 AI 提供。${identityNotice}`}
            tabIndex={0}
            data-testid="ai-identity"
          >
            <span className="ai-badge-dot" aria-hidden="true" />
            本服务由 AI 提供 · 可随时转人工
          </span>
          {offline && (
            <span className="offline-pill" role="status" data-testid="offline-banner">
              离线中
            </span>
          )}
        </div>
      </div>

      {notice && (
        <div className="app-notice" role="status" data-testid="app-notice">
          <span>{notice}</span>
          <button
            type="button"
            className="notice-close"
            onClick={() => setNotice("")}
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      )}

      {offline && (
        <div className="offline-banner" role="status" data-testid="offline-detail">
          {online
            ? "网络已连接，但服务暂时不可用，进度已保留；系统会自动重试。"
            : "当前网络不可用，已保留你的进度；恢复网络后可继续。"}
          {online && syncFailed && (
            <button
              type="button"
              className="link-btn retry-sync"
              onClick={retrySync}
              data-testid="retry-sync"
            >
              立即重试
            </button>
          )}
        </div>
      )}

      <main className="app-main" aria-busy={booting}>
        {currentView}
      </main>

      <footer className="app-footer">
        <p>
          演示环境 · 所有岗位、站点与政策均为合成示例。客服热线：
          <a href="tel:4008001234">400-800-1234</a>
        </p>
      </footer>
    </div>
  );
}
