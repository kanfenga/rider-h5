import { useState } from "react";
import { createConsent } from "../api";
import { CONSENT_VERSION, HOTLINE, HOTLINE_TEL, channelLabel } from "../constants";
import type { ConsentResponse } from "../types";
import { Icon } from "./Icon";

interface ConsentPageProps {
  channel: string;
  onConsented: (response: ConsentResponse) => void;
}

export function ConsentPage({ channel, onConsented }: ConsentPageProps) {
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [showRefuse, setShowRefuse] = useState(false);

  async function handleAgree() {
    if (!agreed || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const response = await createConsent({
        consent_version: CONSENT_VERSION,
        source_channel: channel,
      });
      onConsented(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建会话失败，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="screen consent-screen" aria-labelledby="consent-heading">
      <div className="hero-card">
        <div className="hero-kicker">厦门 · 同城配送招募</div>
        <h1 className="hero-title" tabIndex={-1}>骑手报名，先说声你好。</h1>
        <p className="hero-copy">
          AI 助手会陪你完成 7 项报名信息，并根据意向区域推荐附近站点。
        </p>
        <div className="hero-points">
          <span className="hero-point">
            <Icon name="sparkle" size={16} /> 对话式填写，随时可改
          </span>
          <span className="hero-point">
            <Icon name="pin" size={16} /> 站点名额与可约时段实时展示
          </span>
          <span className="hero-point">
            <Icon name="shield" size={16} /> 可查看、下载、撤回你的信息
          </span>
        </div>
      </div>

      <div className="card consent-card">
        <div className="card-heading">
          <h2 id="consent-heading">开始前，请阅读授权说明</h2>
          <span className="channel-chip" data-testid="channel-label">
            来源：{channelLabel(channel)}
          </span>
        </div>

        <ul className="consent-list" id="consent-list">
          <li>我们仅收集报名所需的 7 项信息，用于推荐站点、预约联络和后续招聘沟通。</li>
          <li>
            不收集身份证号、银行卡号、人脸等非必要信息；你可随时查看、更正、下载副本、撤回授权或联系人工。
          </li>
          <li>仅限演示，请勿输入真实个人信息。报名资料保留期 90 天，到期后在下一次接口请求时清理，也可提前撤回授权。</li>
        </ul>

        <details className="consent-details">
          <summary>查看《个人信息处理授权书》摘要（完整要点）</summary>
          <div className="consent-details-body">
            <p>
              处理目的：骑手岗位报名、站点推荐、预约安排与招聘沟通。
              处理信息：称呼、出生年月、意向区域、岗位意向、车辆情况、到岗时间、配送经验。
            </p>
            <p>
              演示数据保存在服务内存中，服务重启会丢失。浏览器会在本机保存报名资料和会话，超过 24 小时未更新时，下次打开将清除缓存。共用设备请在离开前撤回授权。
            </p>
            <p>
              你可以随时在「我的」中查看、更正、下载信息副本、撤回授权并删除信息，或联系人工客服。
              撤回授权不影响撤回前基于你的同意已进行的处理。
            </p>
            <p>
              我们不会收集身份证号、银行卡号、人脸等非必要信息；演示环境中的所有岗位、站点、名额与政策均为合成示例。
            </p>
          </div>
        </details>

        <label className="checkbox-row" htmlFor="consent-checkbox">
          <input
            id="consent-checkbox"
            type="checkbox"
            checked={agreed}
            onChange={(event) => setAgreed(event.target.checked)}
            aria-describedby="consent-list"
            data-testid="consent-checkbox"
          />
          <span>
            我已阅读并同意 <strong>《个人信息处理授权书》</strong>，同意 AI 助手为本次招聘报名处理我的信息。
          </span>
        </label>

        <button
          type="button"
          className="primary-btn"
          onClick={handleAgree}
          disabled={!agreed || submitting}
          data-testid="consent-accept"
        >
          {submitting ? "正在准备…" : "同意并开始报名"}
        </button>

        <button
          type="button"
          className="secondary-btn"
          onClick={() => setShowRefuse((value) => !value)}
          aria-expanded={showRefuse}
          data-testid="consent-refuse"
        >
          不同意，先电话咨询
        </button>

        {showRefuse && (
          <div className="refuse-panel" role="status" data-testid="refuse-panel">
            <div className="refuse-title">
              <Icon name="phone" size={18} /> 不授权也没关系
            </div>
            <p>
              你可以直接拨打招募咨询热线，向人工客服了解岗位信息：
              <a className="phone-link" href={HOTLINE_TEL} data-testid="hotline-link">
                {HOTLINE}
              </a>
            </p>
          </div>
        )}

        {error && (
          <div className="error-banner" role="alert" data-testid="consent-error">
            {error}
          </div>
        )}
      </div>

      <p className="demo-note">
        演示环境 · 页面中的岗位、站点、名额与政策均为合成示例，不构成真实招聘承诺。
      </p>
    </section>
  );
}
