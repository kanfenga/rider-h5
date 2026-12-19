import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import {
  ANSWERS,
  askPolicy,
  bookFirstAvailable,
  checkNoOverflow,
  completeProfile,
  expectNotCovered,
  expectAiIdentity,
  sendChat,
  startSession,
} from "./helpers";

test("完整流程：同意 -> 政策问答 -> 7 项信息 -> 选站预约 -> 结果页", async ({
  page,
}) => {
  await page.goto("/?channel=qr_siming");
  await expectAiIdentity(page);
  await expect(page.getByTestId("ai-identity")).toContainText(
    "本服务由 AI 提供 · 可随时转人工",
  );
  await expect(page.getByTestId("channel-label")).toContainText(
    "思明区站点二维码",
  );
  await expect(page.getByTestId("consent-accept")).toBeVisible();
  await expect(page.locator(".consent-card")).toContainText("不收集身份证号");
  await expect(page.locator(".consent-card")).toContainText("90 天");
  await expect(page.getByTestId("consent-accept")).toBeDisabled();

  await page.getByTestId("consent-refuse").click();
  await expect(page.getByTestId("refuse-panel")).toBeVisible();
  await expectAiIdentity(page);
  await expect(page.getByTestId("hotline-link")).toHaveAttribute(
    "href",
    "tel:4008001234",
  );
  await page.getByTestId("consent-refuse").click();

  await page.getByTestId("consent-checkbox").check();
  await page.getByTestId("consent-accept").click();
  await expect(page.getByTestId("chat-input")).toBeVisible();
  await expectAiIdentity(page);
  await expect(page.locator(".chat-head h1")).toBeFocused();

  await askPolicy(page);
  await expect(page.getByTestId("progress-count")).toHaveText("0 / 7");
  await expectAiIdentity(page);

  await completeProfile(page);
  await expect(page.getByTestId("collected-fields")).toContainText("配送经验");
  await expectAiIdentity(page);

  const chosen = await page.getByTestId("slot-option").first().innerText();
  await bookFirstAvailable(page, 0, 0);
  await expect(page.locator("#result-heading")).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByTestId("result-station")).toContainText("思明·软件园站");
  await expect(page.getByTestId("result-slot")).toContainText(chosen);
  await expect(page.getByTestId("result-phone")).toContainText("400-100-1001");
  await expect(page.getByTestId("result-call")).toHaveAttribute(
    "href",
    "tel:4001001001",
  );
  await expect(page.getByTestId("result-map")).toHaveAttribute(
    "href",
    /uri\.amap\.com\/marker\?position=/,
  );
  await expect(page.getByTestId("result-arrival-notes")).toBeVisible();
  await expectAiIdentity(page);
});

test("政策问答展示出处与免责声明", async ({ page }) => {
  await startSession(page);
  await askPolicy(page);
  const policy = page.getByTestId("policy-card");
  await expect(policy).toContainText("政策依据");
  await expect(policy).toContainText("来源：");
  await expect(policy).toContainText("免责声明");
  await expect(page.getByTestId("progress-count")).toHaveText("0 / 7");
});

test("未满 18 周岁会终止报名并给出人工出口", async ({ page }) => {
  await startSession(page);
  await sendChat(page, ANSWERS[0]);
  await sendChat(page, "2012-01");
  await expect(page.getByTestId("minor-card")).toBeVisible();
  await expect(page.getByTestId("minor-card")).toBeInViewport();
  await expectAiIdentity(page);
  await expectNotCovered(page, "minor-card");
  await expect(page.getByTestId("minor-card")).toContainText("未满 18 周岁");
  await expect(page.getByTestId("minor-card")).toContainText("400-800-1234");
  await expect(page.getByTestId("chat-input")).toBeDisabled();
});

test("聊天页转人工后显示接入提示并锁定输入", async ({ page }) => {
  await startSession(page);
  await page.getByTestId("handoff-button").click();
  await expect(page.getByTestId("handoff-card")).toBeVisible();
  await expect(page.getByTestId("handoff-card")).toBeInViewport();
  await expectAiIdentity(page);
  await expectNotCovered(page, "handoff-card");
  await expect(page.getByTestId("handoff-card")).toContainText("人工客服正在接入");
  await expect(page.getByTestId("handoff-card")).toContainText("400-800-1234");
  await expect(page.getByTestId("chat-input")).toBeDisabled();
  await expect(page.getByTestId("handoff-button")).toBeDisabled();
});

test("我的信息：修改保存、刷新恢复、下载副本、撤回并清缓存", async ({
  page,
}) => {
  await startSession(page);
  await completeProfile(page);
  await page.getByTestId("open-profile").click();

  await expectAiIdentity(page);
  const areaField = page.getByTestId("field-area_text");
  await expect(areaField).toHaveValue("厦门市思明区");
  await expect(page.getByTestId("profile-save")).toBeDisabled();

  await areaField.fill("厦门市湖里区");
  await expect(page.getByTestId("profile-save")).toBeEnabled();
  await page.getByTestId("profile-save").click();
  await expect(page.getByTestId("profile-message")).toContainText("信息已保存");
  await expect(page.getByTestId("profile-message")).toBeInViewport();
  await expect(page.getByTestId("profile-save")).toBeDisabled();

  await page.reload();
  await expect(page.getByTestId("field-area_text")).toHaveValue("厦门市湖里区");

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("profile-export").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^rider-info-.*\.json$/);
  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  const exported = JSON.parse(await fs.readFile(filePath as string, "utf8"));
  expect(exported.candidate.profile.area_text).toBe("厦门市湖里区");
  expect(exported.note).toContain("合成示例");

  await page.getByTestId("profile-handoff").click();
  await expect(page.getByTestId("profile-handoff-card")).toContainText(
    "人工客服正在接入",
  );
  await expect(page.getByTestId("profile-message")).toContainText(
    "已转接人工客服",
  );

  await page.getByTestId("profile-withdraw").click();
  await expect(page.getByTestId("withdraw-panel")).toBeVisible();
  await expect(page.getByTestId("profile-withdraw-cancel")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("withdraw-panel")).toBeHidden();
  await expect(page.getByTestId("profile-withdraw")).toBeFocused();
  await page.getByTestId("profile-withdraw").click();
  await expect(page.getByTestId("withdraw-panel")).toBeVisible();
  await page.getByTestId("profile-withdraw-confirm").click();
  await expect(page.getByTestId("consent-accept")).toBeVisible();
  await expect(page.getByTestId("app-notice")).toContainText("已撤回授权");
  await expectAiIdentity(page);
  const stored = await page.evaluate(() =>
    window.localStorage.getItem("rider_h5_session_v1"),
  );
  expect(stored).toBeNull();

  await page.reload();
  await expect(page.getByTestId("consent-accept")).toBeVisible();
  await expect(page.getByTestId("chat-input")).toHaveCount(0);
});

test("结果页：改约站点与时段、取消预约后返回对话", async ({ page }) => {
  await startSession(page);
  await completeProfile(page);
  await bookFirstAvailable(page, 0, 0);
  await expect(page.getByTestId("result-station")).toContainText("思明·软件园站");

  await page.getByTestId("result-reschedule").click();
  const picker = page.getByTestId("station-picker");
  await expect(picker).toBeVisible();
  await picker
    .getByTestId("station-option")
    .filter({ hasText: "五缘湾" })
    .click();
  await picker.getByTestId("slot-option").first().click();
  await picker.getByTestId("reserve-submit").click();

  await expect(page.getByTestId("result-message")).toContainText("预约已更新");
  await expect(page.getByTestId("result-message")).toBeInViewport();
  await expect(page.getByTestId("result-station")).toContainText("五缘湾");
  await expect(picker).toHaveCount(0);

  await page.getByTestId("result-cancel").click();
  await expect(page.getByTestId("result-cancel-panel")).toBeVisible();
  await expect(page.getByTestId("result-cancel-cancel")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("result-cancel-panel")).toBeHidden();
  await expect(page.getByTestId("result-cancel")).toBeFocused();
  await page.getByTestId("result-cancel").click();
  await page.getByTestId("result-cancel-confirm").click();
  await expect(page.getByTestId("result-message")).toContainText("预约已取消");
  await expect(page.getByTestId("result-empty")).toBeVisible();

  await page.getByTestId("result-empty-back").click();
  await expect(page.getByTestId("chat-input")).toBeVisible();
  await expect(page.getByTestId("station-picker")).toBeVisible();
});

test("断网 10 秒后恢复：进度保留并可以刷新恢复", async ({ page, context }) => {
  test.setTimeout(120_000);
  await startSession(page);
  await sendChat(page, ANSWERS[0]);
  await sendChat(page, ANSWERS[1]);
  await sendChat(page, ANSWERS[2]);
  await expect(page.getByTestId("progress-count")).toHaveText("3 / 7");

  await context.setOffline(true);
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  await expectAiIdentity(page);
  await expect(page.getByTestId("chat-input")).toBeDisabled();
  await expect(page.getByTestId("chat-send")).toBeDisabled();
  await page.waitForTimeout(10_000);

  await context.setOffline(false);
  await expect(page.getByTestId("offline-banner")).toBeHidden();
  await expect(page.getByTestId("chat-input")).toBeEnabled();
  await expect(page.getByTestId("progress-count")).toHaveText("3 / 7");

  await completeProfile(page, ANSWERS.slice(3));
  await page.getByTestId("open-profile").click();
  await page.reload();
  await expect(page.getByTestId("field-area_text")).toHaveValue("厦门市思明区");
  await expect(page.getByTestId("profile-back")).toBeVisible();
});

test("150% 字体：375/390/414 宽度下关键页面无横向溢出", async ({ page }) => {
  test.setTimeout(240_000);
  for (const width of [375, 390, 414]) {
    await page.setViewportSize({ width, height: 860 });
    await page.goto("/?channel=qr_siming");
    await page.addStyleTag({ content: "html { font-size: 150% !important; }" });
    await expect(page.getByTestId("consent-accept")).toBeVisible();
    await checkNoOverflow(page, `consent@${width}`);
    await expectAiIdentity(page);

    await page.getByTestId("consent-checkbox").check();
    await page.getByTestId("consent-accept").click();
    await expect(page.getByTestId("chat-input")).toBeVisible();
    const inputBox = await page.getByTestId("chat-input").boundingBox();
    expect(inputBox?.width ?? 0).toBeGreaterThan(120);
    await checkNoOverflow(page, `chat@${width}`);
    await expectAiIdentity(page);

    await askPolicy(page);
    await checkNoOverflow(page, `policy@${width}`);
    await expectAiIdentity(page);

    await completeProfile(page);
    await checkNoOverflow(page, `stations@${width}`);
    await expectAiIdentity(page);
    await bookFirstAvailable(page, 0, 0);
    await checkNoOverflow(page, `result@${width}`);
    await expectAiIdentity(page);
    await page.getByTestId("result-open-profile").click();
    await expect(page.getByTestId("profile-save")).toBeVisible();
    await checkNoOverflow(page, `profile@${width}`);
    await expectAiIdentity(page);

    await page.evaluate(() => window.localStorage.clear());
  }
});

test("语音识别不可用时回退为文字输入", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "SpeechRecognition", { value: undefined });
    Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined });
  });
  await startSession(page);
  await page.getByTestId("voice-btn").click();
  await expect(page.getByTestId("voice-note")).toContainText(
    "当前浏览器不支持语音输入",
  );
  await expect(page.getByTestId("chat-input")).toBeEnabled();
  await sendChat(page, ANSWERS[0]);
  await expect(page.getByTestId("progress-count")).toHaveText("1 / 7");
});

test("接口临时失败后可手动重试恢复同步", async ({ page }) => {
  await startSession(page);
  let failSync = true;
  await page.route("**/api/v1/agent/sessions/**", async (route) => {
    if (route.request().method() === "GET" && failSync) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ code: "service_unavailable", message: "服务暂时不可用" }),
      });
      return;
    }
    await route.continue();
  });
  await page.reload();
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  await expect(page.getByTestId("retry-sync")).toBeVisible();
  failSync = false;
  await page.getByTestId("retry-sync").click();
  await expect(page.getByTestId("offline-banner")).toBeHidden();
  await expect(page.getByTestId("chat-input")).toBeEnabled();
});

test("满员站仍能原站改约，取消后断网不显示旧预约", async ({ page }) => {
  await startSession(page);
  await completeProfile(page);
  await bookFirstAvailable(page);
  await page.route("**/api/v1/stations**", async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.stations[0].open_quota = 0;
    await route.fulfill({ response, json });
  });
  await page.getByTestId("result-reschedule").click();
  await expect(page.getByTestId("station-option").first()).toContainText("原站可改约");
  await page.getByTestId("slot-option").first().click();
  await page.getByTestId("reserve-submit").click();
  await expect(page.getByTestId("result-message")).toContainText("预约已更新");
  await page.route("**/api/v1/agent/sessions/**", route => route.abort());
  await page.getByTestId("result-cancel").click();
  await page.getByTestId("result-cancel-confirm").click();
  await expect(page.getByTestId("result-empty")).toBeVisible();
});

test("超过一天的缓存重新进入时清除", async ({ page }) => {
  await startSession(page);
  await page.evaluate(() => {
    const key = "rider_h5_session_v1";
    const old = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...old, savedAt: Date.now() - 90000000 }));
  });
  await page.reload();
  await expect(page.getByTestId("consent-accept")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("rider_h5_session_v1"))).toBeNull();
});

test("另一页已答题时同步新题，旧答案不会串入下一题", async ({page}) => {
  await startSession(page);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("rider_h5_session_v1")!));
  const response = await page.request.post("/api/v1/agent/sessions/" + saved.sessionId + "/messages", {
    headers: {Authorization: "Bearer " + saved.token},
    data: {expected_field: "name", text: "小陈"}
  });
  expect(response.ok()).toBeTruthy();
  await sendChat(page, "小王");
  await expect(page.getByTestId("progress-count")).toHaveText("1 / 7");
  await expect(page.getByText("资料已在其他页面更新，请按最新问题重新作答。")).toBeVisible();
  await sendChat(page, "1998-06");
  await expect(page.getByTestId("progress-count")).toHaveText("2 / 7");
});
