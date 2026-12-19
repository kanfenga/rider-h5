from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from .store import TZ, Store, new_id, now_iso

FIELD_ORDER: list[str] = [
    "name",
    "birth_ym",
    "area_text",
    "job_type",
    "has_ebike",
    "start_text",
    "experience_text",
]

FIELD_LABELS: dict[str, str] = {
    "name": "称呼",
    "birth_ym": "出生年月",
    "area_text": "意向区域",
    "job_type": "岗位意向",
    "has_ebike": "车辆",
    "start_text": "到岗时间",
    "experience_text": "配送经验",
}

QUICK_REPLIES: dict[str, list[str]] = {
    "name": ["小陈", "小李"],
    "birth_ym": ["1998-06", "2000-01"],
    "area_text": ["厦门市思明区", "厦门市湖里区", "厦门市集美区"],
    "job_type": ["全职", "兼职", "还没想好"],
    "has_ebike": ["有电动车", "没有"],
    "start_text": ["随时到岗", "3天内", "1周内"],
    "experience_text": ["无经验", "1年以内", "1-3年", "3年以上"],
}

POLICY_QUICK: list[str] = ["补贴政策", "合同与保险", "休息与工时", "投诉维权"]

POLICIES: dict[str, dict[str, str]] = {
    "subsidy": {
        "topic": "补贴政策",
        "title": "骑手招募政策问答（演示）· 补贴与奖励",
        "answer": "新入职骑手完成站点要求的出勤和单量后，可以按站点当期公示的规则申请装备补贴或首月奖励；具体条件、金额和发放时间以站点最新公示为准。",
        "source": "《骑手招募政策问答（演示）· 2025 版》第 2.1 条",
        "disclaimer": "政策信息为演示样例，仅供参考，请以站点最新公示和当地规定为准。",
    },
    "contract": {
        "topic": "合同与保险",
        "title": "骑手招募政策问答（演示）· 合同与保险",
        "answer": "站点应与符合条件的骑手签订书面协议，并按当地规定参加职业伤害保障；具体险种、缴费和办理流程以站点人事说明及当地政策为准。",
        "source": "《骑手招募政策问答（演示）· 2025 版》第 2.2 条",
        "disclaimer": "政策信息为演示样例，仅供参考，请以站点最新公示和当地规定为准。",
    },
    "rest": {
        "topic": "休息与工时",
        "title": "骑手招募政策问答（演示）· 休息与工时",
        "answer": "骑手的工作时间与休息安排由站点根据排班确定，连续工作期间应安排必要休息；具体规则以站点排班制度为准。",
        "source": "《骑手招募政策问答（演示）· 2025 版》第 2.3 条",
        "disclaimer": "政策信息为演示样例，仅供参考，请以站点最新公示和当地规定为准。",
    },
    "complaint": {
        "topic": "投诉维权",
        "title": "骑手招募政策问答（演示）· 投诉维权",
        "answer": "如对招募流程或站点管理有异议，可以先联系人工客服，或按当地规定向有关部门反映；平台会保留处理记录。",
        "source": "《骑手招募政策问答（演示）· 2025 版》第 2.4 条",
        "disclaimer": "政策信息为演示样例，仅供参考，请以站点最新公示和当地规定为准。",
    },
}


def prompt_for(field: str | None, profile: dict[str, Any]) -> str:
    name = profile.get("name") or "你"
    if field == "name":
        return "你好，我是骑手报名 AI 助手。先告诉我怎么称呼你？"
    if field == "birth_ym":
        return f"收到，{name}。请告诉我你的出生年月（格式如 1998-06）。"
    if field == "area_text":
        return "你希望在哪个区域跑单？（例如：厦门市思明区）"
    if field == "job_type":
        return "你的岗位意向是？"
    if field == "has_ebike":
        return "你是否有电动车？"
    if field == "start_text":
        return "你最早什么时候可以到岗？"
    if field == "experience_text":
        return "你的配送经验是？"
    return "你的信息已经收集完整。"


def quick_for_field(field: str | None) -> list[str]:
    if field and field in QUICK_REPLIES:
        return [*QUICK_REPLIES[field], "政策问答"]
    return ["政策问答"]


def progress_fields(profile: dict[str, Any]) -> list[str]:
    return [
        field
        for field in FIELD_ORDER
        if field in profile and profile[field] not in (None, "")
    ]


def progress(candidate: dict[str, Any]) -> dict[str, Any]:
    fields = progress_fields(candidate.get("profile") or {})
    return {"done": len(fields), "total": len(FIELD_ORDER), "fields": fields}


def append_user_message(session: dict[str, Any], text: str) -> dict[str, Any]:
    message = {
        "id": new_id("msg"),
        "role": "user",
        "text": text,
        "ts": now_iso(),
    }
    session["messages"].append(message)
    return message


def append_assistant_message(
    session: dict[str, Any],
    text: str,
    *,
    quick_replies: list[str] | None = None,
    actions: list[str] | None = None,
    policy: dict[str, Any] | None = None,
    kind: str = "text",
) -> dict[str, Any]:
    message: dict[str, Any] = {
        "id": new_id("msg"),
        "role": "assistant",
        "text": text,
        "ts": now_iso(),
        "quick_replies": quick_replies or [],
        "actions": actions or [],
        "kind": kind,
    }
    if policy is not None:
        message["policy"] = policy
    session["messages"].append(message)
    return message


def start_session(store: Store, session: dict[str, Any]) -> dict[str, Any]:
    candidate = store.candidates.get(session["candidate_id"])
    status = (candidate or {}).get("status")
    if status == "handoff":
        session["stage"] = "handoff"
        session["current_field"] = None
        return append_assistant_message(
            session,
            "已为你转接人工客服，请稍候。",
            quick_replies=[],
            actions=["handoff"],
            kind="handoff",
        )
    if status == "rejected":
        session["stage"] = "ended_minor"
        session["current_field"] = None
        return append_assistant_message(
            session,
            "本次报名已结束。如果你仍有疑问，可以联系人工客服。",
            quick_replies=[],
            actions=["end_minor"],
            kind="end_minor",
        )
    profile = (candidate or {}).get("profile") or {}
    missing = [field for field in FIELD_ORDER if field not in profile]
    if missing:
        field = missing[0]
        session["stage"] = "collecting"
        session["current_field"] = field
        return append_assistant_message(
            session,
            prompt_for(field, profile),
            quick_replies=quick_for_field(field),
            kind="question",
        )
    session["stage"] = "completed"
    session["current_field"] = None
    return append_assistant_message(
        session,
        "你的信息已经收集完整，请在下方选择站点和预约时段。",
        quick_replies=["政策问答"],
        actions=["show_stations"],
        kind="complete",
    )


def parse_field(field: str, raw: Any) -> tuple[bool, Any, str]:
    """Parse and validate one of the seven candidate fields."""
    if field == "has_ebike":
        if isinstance(raw, bool):
            return True, raw, ""
        text = str(raw).strip().lower()
        if text in {"没有", "没", "无", "no", "否", "没有。", "没。", "无。", "否。"}:
            return True, False, ""
        if any(
            key in text
            for key in (
                "没有电动车",
                "没有电瓶车",
                "没电动车",
                "没电瓶车",
                "无电动车",
                "没有车",
                "没车",
                "不骑电动车",
                "no ebike",
                "no e-bike",
            )
        ):
            return True, False, ""
        if any(key in text for key in ("电动车", "电瓶车", "有", "是", "yes")):
            return True, True, ""
        return False, None, "请回答「有电动车」或「没有」。"

    text = str(raw).strip()
    if not text:
        return False, None, "内容不能为空，请重新输入。"

    if field == "name":
        if len(text) > 20:
            return False, None, "称呼请控制在 20 个字以内，例如「小陈」。"
        if "?" in text or "？" in text:
            return False, None, "请直接告诉我怎么称呼你，例如「小陈」。"
        return True, text, ""

    if field == "birth_ym":
        match = re.fullmatch(r"(\d{4})\s*(?:[-/.年])\s*(\d{1,2})\s*月?", text)
        if not match:
            return False, None, "请按「YYYY-MM」告诉我出生年月，例如 1998-06。"
        year, month = int(match.group(1)), int(match.group(2))
        if not (1940 <= year and 1 <= month <= 12 and
                (year, month) <= (datetime.now(TZ).year, datetime.now(TZ).month)):
            return False, None, "出生年月看起来不对，请按「YYYY-MM」再试一次，例如 1998-06。"
        return True, f"{year:04d}-{month:02d}", ""

    if field == "area_text":
        if len(text) > 60:
            return False, None, "区域请控制在 60 个字以内，例如「厦门市思明区」。"
        return True, text, ""

    if field == "job_type":
        lowered = text.lower()
        if "全职" in text or lowered in ("fulltime", "full-time", "full_time"):
            return True, "fulltime", ""
        if "兼职" in text or lowered in ("parttime", "part-time", "part_time"):
            return True, "parttime", ""
        if any(key in text for key in ("没想好", "不确定", "都行", "待定")) or lowered in (
            "undecided",
            "not_sure",
        ):
            return True, "undecided", ""
        return False, None, "岗位意向请选择：全职、兼职，或还没想好。"

    if field == "start_text":
        if len(text) > 40:
            return False, None, "到岗时间请控制在 40 个字以内，例如「3 天内」。"
        return True, text, ""

    if field == "experience_text":
        if len(text) > 40:
            return False, None, "配送经验请控制在 40 个字以内，例如「无经验」。"
        return True, text, ""

    return False, None, "暂时无法识别这个字段，请重新输入。"


def is_minor(birth_ym: str) -> bool:
    try:
        year, month = (int(part) for part in birth_ym.split("-")[:2])
    except (ValueError, AttributeError):
        return False
    today = datetime.now(TZ).date()
    cutoff_year = today.year - 18
    if year > cutoff_year:
        return True
    if year == cutoff_year and month >= today.month:
        # Only the birth month is known; treat the whole month as uncertain
        # and conservatively require adult confirmation.
        return True
    return False


def policy_answer_for(text: str) -> dict[str, Any] | None:
    content = text.strip()
    if not content:
        return None
    if content == "政策问答":
        return POLICIES["subsidy"]
    if any(key in content for key in ("投诉", "维权", "纠纷", "举报")):
        return POLICIES["complaint"]
    if any(key in content for key in ("合同", "社保", "保险", "工伤")):
        return POLICIES["contract"]
    if any(key in content for key in ("休息", "工时", "加班", "请假")):
        return POLICIES["rest"]
    if any(key in content for key in ("补贴", "奖励", "工资", "收入", "待遇", "装备")):
        return POLICIES["subsidy"]
    if "政策" in content:
        return {"menu": True}
    return None


def trigger_handoff(
    store: Store, session: dict[str, Any], reason: str = "user_requested"
) -> dict[str, Any]:
    candidate = store.candidates.get(session["candidate_id"])
    if session.get("stage") == "handoff":
        return append_assistant_message(
            session,
            "人工客服正在接入，请稍候。",
            quick_replies=[],
            actions=["handoff"],
            kind="handoff",
        )
    session["stage"] = "handoff"
    session["current_field"] = None
    if candidate:
        candidate["status"] = "handoff"
        candidate["updated_at"] = now_iso()
    store.handoffs[new_id("handoff")] = {
        "session_id": session["id"],
        "candidate_id": session["candidate_id"],
        "reason": reason,
        "created_at": now_iso(),
    }
    store.emit(
        "handoff.requested",
        {
            "candidate_id": session["candidate_id"],
            "session_id": session["id"],
            "reason": reason,
        },
    )
    return append_assistant_message(
        session,
        "已为你转接人工客服，预计 1 分钟内接入；你也可以直接拨打 400-800-1234。",
        quick_replies=[],
        actions=["handoff"],
        kind="handoff",
    )


def handle_message(
    store: Store, session: dict[str, Any], text: str
) -> dict[str, Any]:
    content = text.strip()
    append_user_message(session, content)
    candidate = store.candidates.get(session["candidate_id"])
    if candidate is None:
        return append_assistant_message(
            session,
            "会话已失效，请重新开始报名。",
            quick_replies=[],
            actions=[],
            kind="error",
        )

    stage = session.get("stage", "collecting")
    if stage == "ended_minor":
        return append_assistant_message(
            session,
            "本次报名已结束。如果你仍有疑问，可以联系人工客服。",
            quick_replies=[],
            actions=["end_minor"],
            kind="end_minor",
        )
    if stage == "handoff":
        return append_assistant_message(
            session,
            "人工客服正在接入，请稍候。",
            quick_replies=[],
            actions=["handoff"],
            kind="handoff",
        )

    if any(
        key in content
        for key in ("转人工", "人工客服", "找人工", "要人工", "联系人工", "真人客服")
    ):
        return trigger_handoff(store, session, "user_requested")

    policy = policy_answer_for(content)
    if policy is not None:
        if policy.get("menu"):
            return append_assistant_message(
                session,
                "你可以问我：补贴政策、合同与保险、休息与工时、投诉维权。",
                quick_replies=list(POLICY_QUICK),
                kind="policy_menu",
            )
        field = session.get("current_field") if stage == "collecting" else None
        return append_assistant_message(
            session,
            policy["answer"],
            quick_replies=quick_for_field(field),
            actions=["show_stations"] if stage == "completed" else [],
            policy=policy,
            kind="policy",
        )

    if stage == "completed":
        return append_assistant_message(
            session,
            "你的信息已经收集完整，请在下方选择站点和预约时段。如需修改信息，可以点右上角「我的」。",
            quick_replies=["政策问答"],
            actions=["show_stations"],
            kind="complete",
        )

    field = session.get("current_field")
    if not field:
        missing = [
            name for name in FIELD_ORDER if name not in (candidate.get("profile") or {})
        ]
        field = missing[0] if missing else None
        session["current_field"] = field
    if not field:
        return append_assistant_message(
            session,
            "你的信息已经收集完整，请在下方选择站点和预约时段。",
            quick_replies=["政策问答"],
            actions=["show_stations"],
            kind="complete",
        )

    ok, value, error = parse_field(field, content)
    if not ok:
        return append_assistant_message(
            session,
            f"{error} {prompt_for(field, candidate.get('profile') or {})}",
            quick_replies=quick_for_field(field),
            kind="question",
        )

    profile = candidate.setdefault("profile", {})
    profile[field] = value
    if field != "name":
        candidate[field] = value
    candidate["updated_at"] = now_iso()

    if field == "birth_ym" and is_minor(value):
        session["stage"] = "ended_minor"
        session["current_field"] = None
        candidate["status"] = "rejected"
        store.emit(
            "candidate.updated",
            {"candidate_id": candidate["id"], "fields": progress_fields(profile)},
        )
        return append_assistant_message(
            session,
            "很抱歉，根据规定，未满 18 周岁暂不能报名骑手岗位。本次报名到此结束，感谢你的理解。",
            quick_replies=[],
            actions=["end_minor"],
            kind="end_minor",
        )

    missing = [name for name in FIELD_ORDER if name not in profile]
    if missing:
        next_field = missing[0]
        session["current_field"] = next_field
        store.emit(
            "candidate.updated",
            {"candidate_id": candidate["id"], "fields": progress_fields(profile)},
        )
        return append_assistant_message(
            session,
            f"好的，已记录。{prompt_for(next_field, profile)}",
            quick_replies=quick_for_field(next_field),
            kind="question",
        )

    session["stage"] = "completed"
    session["current_field"] = None
    if candidate.get("status") not in (
        "handoff",
        "rejected",
        "booked",
        "interviewed",
        "hired",
    ):
        candidate["status"] = "complete"
    store.emit("candidate.completed", {"candidate_id": candidate["id"]})
    return append_assistant_message(
        session,
        "信息已收集完整！已根据你的意向区域匹配附近站点，请在下方选择预约时段。",
        quick_replies=["政策问答"],
        actions=["show_stations"],
        kind="complete",
    )
