import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const baseUrl = process.env.BASE_URL || "http://127.0.0.1:5173";
const outDir = path.resolve("docs/screenshots");
await fs.mkdir(outDir, { recursive: true });

const ANSWERS = [
  "小陈",
  "1998-06",
  "厦门市思明区",
  "全职",
  "有电动车",
  "3 天内",
  "有半年配送经验",
];

const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || "chrome",
  headless: true,
});

async function newPage(width = 390, height = 844) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    locale: "zh-CN",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  return { context, page };
}

async function shot(page, name, fullPage = false) {
  const file = path.join(outDir, name);
  if (fullPage) {
    await page.addStyleTag({
      content:
        ".app-topbar, .composer-shell { position: static !important; }",
    });
  }
  await page.screenshot({ path: file, fullPage });
  console.log("saved", path.relative(process.cwd(), file));
}

async function acceptConsent(page) {
  await page.getByTestId("consent-checkbox").check();
  await page.getByTestId("consent-accept").click();
  await page.getByTestId("chat-input").waitFor();
}

async function send(page, text) {
  const input = page.getByTestId("chat-input");
  const before = await page.evaluate(() => document.body.textContent);
  await input.fill(text);
  await page.getByTestId("chat-send").click();
  await page.waitForFunction(
    ({ text: sent, previous }) => {
      const body = document.body.textContent || "";
      return body.includes(sent) && body.length > previous.length;
    },
    { text, previous: before },
  );
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="chat-input"]');
      return el && el.value === "";
    },
  );
}

async function askPolicy(page) {
  await page.getByTestId("quick-reply").filter({ hasText: "政策问答" }).click();
  await page.getByTestId("policy-card").waitFor();
}

async function answerAll(page) {
  for (const answer of ANSWERS) {
    await send(page, answer);
  }
  await page.getByTestId("station-picker").waitFor();
}

async function bookFirst(page) {
  await page.getByTestId("station-option").first().click();
  await page.getByTestId("slot-option").first().click();
  await page.getByTestId("reserve-submit").click();
  await page.getByTestId("result-card").waitFor();
}

// 1) Normal 390px flow
{
  const { context, page } = await newPage();
  await page.goto(`${baseUrl}/?channel=qr_siming`);
  await page.getByTestId("consent-accept").waitFor();
  await shot(page, "01-consent-390.png", true);

  await acceptConsent(page);
  await shot(page, "02-chat-initial-390.png");

  await askPolicy(page);
  await shot(page, "03-policy-390.png", true);

  await answerAll(page);
  await shot(page, "04-stations-390.png", true);

  await bookFirst(page);
  await shot(page, "05-result-390.png", true);

  await page.getByTestId("result-open-profile").click();
  await page.getByTestId("profile-save").waitFor();
  await shot(page, "06-profile-390.png", true);
  await context.close();
}

// 2) Handoff and minor states
{
  const { context, page } = await newPage();
  await page.goto(`${baseUrl}/?channel=qr_huli`);
  await page.getByTestId("consent-accept").waitFor();
  await acceptConsent(page);
  await page.getByTestId("handoff-button").click();
  await page.getByTestId("handoff-card").waitFor();
  await shot(page, "07-handoff-390.png");
  await context.close();
}
{
  const { context, page } = await newPage();
  await page.goto(`${baseUrl}/?channel=direct`);
  await page.getByTestId("consent-accept").waitFor();
  await acceptConsent(page);
  await send(page, "小陈");
  await send(page, "2012-01");
  await page.getByTestId("minor-card").waitFor();
  await shot(page, "08-minor-390.png");
  await context.close();
}

// 3) 150% font width checks: 375 / 390 / 414
for (const width of [375, 390, 414]) {
  const { context, page } = await newPage(width, 860);
  await page.goto(`${baseUrl}/?channel=qr_siming`);
  await page.addStyleTag({
    content: "html { font-size: 150% !important; }",
  });
  await page.getByTestId("consent-accept").waitFor();
  await shot(page, `font150-${width}-consent.png`, true);

  await acceptConsent(page);
  await shot(page, `font150-${width}-chat.png`);

  await askPolicy(page);
  await shot(page, `font150-${width}-policy.png`, true);

  if (width === 375) {
    await answerAll(page);
    await shot(page, "font150-375-stations.png", true);
    await bookFirst(page);
    await shot(page, "font150-375-result.png", true);
    await page.getByTestId("result-open-profile").click();
    await page.getByTestId("profile-save").waitFor();
    await shot(page, "font150-375-profile.png", true);
  }
  await context.close();
}

await browser.close();
console.log("Screenshots are in", outDir);
