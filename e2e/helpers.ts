import { expect, type Page } from "@playwright/test";

export const ANSWERS = [
  "小陈",
  "1998-06",
  "厦门市思明区",
  "全职",
  "有电动车",
  "3 天内",
  "有半年配送经验",
];

export async function startSession(page: Page, channel = "qr_siming") {
  await page.goto(`/?channel=${channel}`);
  await expect(page.getByTestId("ai-identity")).toBeVisible();
  await expect(page.getByTestId("consent-accept")).toBeDisabled();
  await page.getByTestId("consent-checkbox").check();
  await expect(page.getByTestId("consent-accept")).toBeEnabled();
  await page.getByTestId("consent-accept").click();
  await expect(page.getByTestId("chat-input")).toBeVisible();
}

export async function sendChat(page: Page, text: string) {
  const input = page.getByTestId("chat-input");
  const send = page.getByTestId("chat-send");
  await expect(input).toBeEnabled();
  await input.fill(text);
  await expect(send).toBeEnabled();
  await send.click();
  await expect(input).toHaveValue("", { timeout: 10_000 });
}

export async function completeProfile(page: Page, answers = ANSWERS) {
  for (const answer of answers) {
    await sendChat(page, answer);
  }
  await expect(page.getByTestId("progress-count")).toHaveText("7 / 7");
  await expect(page.getByTestId("station-picker")).toBeVisible();
}

export async function askPolicy(page: Page) {
  await page.getByTestId("quick-reply").filter({ hasText: "政策问答" }).click();
  const policy = page.getByTestId("policy-card");
  await expect(policy).toBeVisible();
  await expect(policy).toContainText("来源：");
  await expect(policy).toContainText("仅供参考");
}

export async function bookFirstAvailable(
  page: Page,
  stationIndex = 0,
  slotIndex = 0,
) {
  const stations = page.getByTestId("station-option");
  await expect(stations.first()).toBeVisible();
  await stations.nth(stationIndex).click();
  const slots = page.getByTestId("slot-option");
  await expect(slots.first()).toBeVisible();
  await slots.nth(slotIndex).click();
  await page.getByTestId("reserve-submit").click();
  await expect(page.getByTestId("result-card")).toBeVisible({ timeout: 10_000 });
}

export async function checkNoOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${label} horizontal overflow: ${JSON.stringify(metrics)}`,
  ).toBeLessThanOrEqual(metrics.clientWidth + 1);
}

export async function expectNotCovered(page: Page, testId: string) {
  const uncovered = await page.getByTestId(testId).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
    const y = Math.min(window.innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    const top = document.elementFromPoint(x, y);
    return Boolean(top) && (top === element || element.contains(top) || top.contains(element));
  });
  expect(uncovered, `${testId} is covered by another element or outside the viewport`).toBe(
    true,
  );
}

export async function expectAiIdentity(page: Page) {
  const badge = page.getByTestId("ai-identity");
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText("本服务由 AI 提供 · 可随时转人工");
  await expect(badge).toBeInViewport({ ratio: 1 });
  await expectNotCovered(page, "ai-identity");
}
