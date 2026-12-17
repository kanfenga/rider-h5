import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import {
  ANSWERS,
  askPolicy,
  bookFirstAvailable,
  checkNoOverflow,
  completeProfile,
  sendChat,
  startSession,
} from "./helpers";

test("完整流程：同意 -> 政策问答 -> 7 项信息 -> 选站预约 -> 结果页", async ({
  page,
}) => {
  await page.goto("/?channel=qr_siming");
  await expect(page.getByTestId("ai-identity")).toBeVisible();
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
  await expect(page.getByTestId("hotline-link")).toHaveAttribute(
    "href",
    "tel:4008001234",
  );
  await page.getByTestId("consent-refuse").click();

  await page.getByTestId("consent-checkbox").check();
  await page.getByTestId("consent-accept").click();
  await expect(page.getByTestId("chat-input")).toBeVisible();

  await askPolicy(page);
  await expect(page.getByTestId("progress-count")).toHaveText("0 / 7");
  await expect(page.getByTestId("ai-identity")).toBeVisible();

  await completeProfile(page);
  await expect(page.getByTestId("collected-fields")).toContainText("配送经验");
  await expect(page.getByTestId("ai-identity")).toBeVisible();

  await bookFirstAvailable(page, 0, 0);
  await expect(page.getByTestId("result-station")).toContainText("思明·软件园站");
  await expect(page.getByTestId("result-slot")).toContainText("12月");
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
  await expect(page.getByTestId("ai-identity")).toBeVisible();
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
  await expect(page.getByTestId("minor-card")).toContainText("未满 18 周岁");
  await expect(page.getByTestId("minor-card")).toContainText("400-800-1234");
  await expect(page.getByTestId("chat-input")).toBeDisabled();
});

test("聊天页转人工后显示接入提示并锁定输入", async ({ page }) => {
  await startSession(page);
  await page.getByTestId("handoff-button").click();
  await expect(page.getByTestId("handoff-card")).toBeVisible();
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

  const areaField = page.getByTestId("field-area_text");
  await expect(areaField).toHaveValue("厦门市思明区");
  await expect(page.getByTestId("profile-save")).toBeDisabled();

  await areaField.fill("厦门市湖里区");
  await expect(page.getByTestId("profile-save")).toBeEnabled();
  await page.getByTestId("profile-save").click();
  await expect(page.getByTestId("profile-message")).toContainText("信息已保存");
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
  await page.getByTestId("profile-withdraw-confirm").click();
  await expect(page.getByTestId("consent-accept")).toBeVisible();
  await expect(page.getByTestId("app-notice")).toContainText("已撤回授权");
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
  await expect(page.getByTestId("result-station")).toContainText("五缘湾");
  await expect(picker).toHaveCount(0);

  await page.getByTestId("result-cancel").click();
  await expect(page.getByTestId("result-cancel-panel")).toBeVisible();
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
  for (const width of [375, 390, 414]) {
    await page.setViewportSize({ width, height: 860 });
    await page.goto("/?channel=qr_siming");
    await page.addStyleTag({ content: "html { font-size: 150% !important; }" });
    await expect(page.getByTestId("consent-accept")).toBeVisible();
    await checkNoOverflow(page, `consent@${width}`);

    await page.getByTestId("consent-checkbox").check();
    await page.getByTestId("consent-accept").click();
    await expect(page.getByTestId("chat-input")).toBeVisible();
    await checkNoOverflow(page, `chat@${width}`);

    await askPolicy(page);
    await checkNoOverflow(page, `policy@${width}`);

    if (width === 375) {
      await completeProfile(page);
      await checkNoOverflow(page, "stations@375");
      await bookFirstAvailable(page, 0, 0);
      await checkNoOverflow(page, "result@375");
      await page.getByTestId("result-open-profile").click();
      await expect(page.getByTestId("profile-save")).toBeVisible();
      await checkNoOverflow(page, "profile@375");
    }

    await page.evaluate(() => window.localStorage.clear());
  }
});
