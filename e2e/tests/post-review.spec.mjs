import path from 'node:path';
import { test, expect } from '@playwright/test';
import { api, apiBase, credentials, devAdmin, devAdminCredentials, ok } from '../helpers.mjs';

const isolated = process.env.E2E_POST_REVIEW_ISOLATED === '1'
  && new URL(apiBase).port === (process.env.E2E_POST_REVIEW_API_PORT || '29080')
  && new URL(process.env.E2E_FRONTEND_URL || 'http://localhost').port === (process.env.E2E_POST_REVIEW_WEB_PORT || '29000');
const evidenceDir = process.env.E2E_POST_REVIEW_EVIDENCE_DIR;
const account = (role) => role === 'admin' ? devAdminCredentials() : credentials()[role];
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
const deadline = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })
  .format(new Date(Date.now() + 21 * 86400000));

test.skip(!isolated, 'Requires the isolated post-review demo ports and explicit opt-in.');
test.describe.configure({ mode: 'default' });

async function signIn(page, role, route) {
  const { email, password } = account(role);
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(route);
}

async function capture(page, filename) {
  if (evidenceDir) await page.screenshot({ path: path.join(evidenceDir, filename), fullPage: true, animations: 'disabled' });
}

test('Admin filters by Vietnam dates and opens records in a different browser timezone', async ({ browser }) => {
  const context = await browser.newContext({ timezoneId: 'America/Los_Angeles' });
  try {
    const page = await context.newPage();
    await signIn(page, 'admin', '/admin/dashboard');
    const day = today();
    await page.getByLabel('Từ ngày').fill(day);
    await page.getByLabel('Đến ngày').fill(day);
    await page.getByRole('button', { name: 'Áp dụng' }).click();
    await page.getByRole('button', { name: /Tin tạo mới/ }).click();
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByRole('link', { name: /intern/i }).first()).toBeVisible();
    await capture(page, 'after-admin-dashboard.png');
  } finally {
    await context.close();
  }
});

test('Student and recruiter use the migrated CV, recommendation and ranking paths', async ({ page }) => {
  const student = (await ok('POST', '/auth/login', null, account('student'))).token;
  const recruiter = (await ok('POST', '/auth/login', null, account('company'))).token;
  const cv = await ok('GET', '/students/me/cv/active', student);
  const recommendation = await ok('POST', '/students/me/recommendations/generate', student,
    { cvId: cv.id, threshold: 0, limit: 10 });
  expect(recommendation.results.length).toBeGreaterThan(0);
  const candidateJob = Number(process.env.E2E_POST_REVIEW_RANKING_JOB || 10);
  const ranking = await ok('POST', '/companies/me/jobs/' + candidateJob + '/candidate-ranking-runs', recruiter,
    { threshold: 0, primaryLimit: 10, fallbackLimit: 10 });
  expect(ranking.status).toBe('SUCCESS');
  const primary = recommendation.results.find((row) => row.rankingTier === 'PRIMARY');
  expect(primary).toBeTruthy();
  expect(Number(primary.rankingScore)).toBeCloseTo((Number(primary.textScore) + Number(primary.skillScore)) / 2, 4);
  await signIn(page, 'student', '/candidate/dashboard');
  await page.goto('/candidate/jobs/recommended');
  await expect(page.getByRole('main')).toBeVisible();
});

test('Recruiter searches and saves a manual skill; Admin blocks publication, rejects, and approves after correction', async ({ page, browser }) => {
  await signIn(page, 'company', '/recruiter/dashboard');
  await page.goto('/recruiter/jobs/create');
  const title = 'Giao diện kỹ năng V28 ' + Date.now();
  await page.getByLabel('Tiêu đề', { exact: true }).fill(title);
  await page.getByLabel('Địa điểm', { exact: true }).selectOption('Hà Nội');
  await page.getByLabel('Mô tả công việc', { exact: true }).fill('Build internal tools with an engineering mentor.');
  await page.getByLabel('Yêu cầu', { exact: true }).fill('Build integrations and document the results.');
  await page.getByLabel('Hạn nộp', { exact: true }).fill(deadline());
  const input = page.getByLabel('Tìm hoặc nhập tên kỹ năng');
  await input.fill('java');
  await page.getByRole('button', { name: 'Tìm kỹ năng' }).click();
  await expect(page.getByRole('checkbox', { name: 'Java', exact: true })).toBeVisible();
  await input.fill('Invented V28 Pipeline Protocol');
  await page.getByRole('button', { name: 'Thêm tên nhập tay' }).click();
  await expect(page.getByText(/chờ bổ sung từ vựng trước khi đăng/)).toBeVisible();
  await capture(page, 'after-recruiter-skills.png');
  const saving = page.waitForResponse((response) => response.url().endsWith('/api/jobs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Tạo tin', exact: true }).click();
  const saved = await saving;
  expect(saved.status()).toBe(200);
  const { data: job } = await saved.json();
  expect(job.status).toBe('PENDING_APPROVAL');
  expect(job.skills).toEqual([expect.objectContaining({ skillName: 'Invented V28 Pipeline Protocol', aiSupported: false })]);
  const admin = await devAdmin();
  const approve = await api('PATCH', '/jobs/' + job.id + '/status', admin,
    { status: 'ACTIVE', expectedModerationEventId: job.moderation.eventId });
  expect(approve.status).toBe(409);
  expect(approve.errorCode).toBe('JOB_SKILL_VOCABULARY_PENDING');
  expect((await api('GET', '/public/jobs/' + job.id)).status).toBe(404);
  const reviewPage = await browser.newPage({ baseURL: process.env.E2E_FRONTEND_URL });
  await signIn(reviewPage, 'admin', '/admin/dashboard');
  await reviewPage.goto('/admin/jobs/pending');
  await reviewPage.getByLabel('Từ khóa', { exact: true }).fill(title);
  const row = reviewPage.getByRole('row').filter({ hasText: title });
  await expect(row.getByRole('button', { name: 'Duyệt', exact: true })).toBeDisabled();
  await row.getByRole('checkbox').check();
  await expect(reviewPage.getByRole('button', { name: 'Duyệt nhiều tin' })).toBeDisabled();
  await row.getByRole('link', { name: 'Xem' }).click();
  const approval = reviewPage.getByRole('button', { name: 'Duyệt tin', exact: true });
  await expect(approval).toBeDisabled();
  await expect(approval).toHaveAccessibleDescription(/Invented V28 Pipeline Protocol/);
  await expect(reviewPage.getByRole('button', { name: 'Từ chối', exact: true })).toBeEnabled();

  const statusRoute = '/jobs/' + job.id + '/status';
  const statusChange = (currentPage) => currentPage.waitForResponse((response) => response.url().endsWith(statusRoute));
  let changed = statusChange(reviewPage);
  await reviewPage.getByRole('button', { name: 'Từ chối', exact: true }).click();
  await reviewPage.getByRole('button', { name: 'Xác nhận' }).click();
  const rejectedResponse = await changed;
  expect(rejectedResponse.status()).toBe(200);
  const { data: rejected } = await rejectedResponse.json();
  expect(rejected.status).toBe('REJECTED');
  expect((await api('GET', '/public/jobs/' + job.id)).status).toBe(404);

  await page.goto('/recruiter/jobs/' + job.id + '/edit');
  changed = statusChange(page);
  await page.getByRole('button', { name: 'Đưa về nháp', exact: true }).click();
  const draftResponse = await changed;
  expect(draftResponse.status()).toBe(200);
  expect((await draftResponse.json()).data.status).toBe('DRAFT');

  await page.getByRole('button', { name: 'Bỏ Invented V28 Pipeline Protocol', exact: true }).click();
  const skillInput = page.getByLabel('Tìm hoặc nhập tên kỹ năng');
  await skillInput.fill('java');
  await page.getByRole('button', { name: 'Tìm kỹ năng' }).click();
  await page.getByRole('checkbox', { name: 'Java', exact: true }).check();
  const updated = page.waitForResponse((response) =>
    response.url().endsWith('/api/jobs/' + job.id) && response.request().method() === 'PUT');
  changed = statusChange(page);
  await page.getByRole('button', { name: 'Gửi duyệt', exact: true }).click();
  const updateResponse = await updated;
  expect(updateResponse.status()).toBe(200);
  expect((await updateResponse.json()).data.skills).toEqual([expect.objectContaining({ aiSupported: true })]);
  const resubmittedResponse = await changed;
  expect(resubmittedResponse.status()).toBe(200);
  const { data: resubmitted } = await resubmittedResponse.json();
  expect(resubmitted.status).toBe('PENDING_APPROVAL');
  expect(resubmitted.moderation.eventId).not.toBe(job.moderation.eventId);
  expect((await api('PATCH', statusRoute, admin, { status: 'ACTIVE', expectedModerationEventId: job.moderation.eventId })).status).toBe(409);

  await reviewPage.goto('/admin/jobs/' + job.id + '/review');
  await expect(approval).toBeEnabled();
  changed = statusChange(reviewPage);
  await approval.click();
  await reviewPage.getByRole('button', { name: 'Xác nhận' }).click();
  expect((await changed).status()).toBe(200);
  expect((await api('GET', '/public/jobs/' + job.id)).status).toBe(200);
  await reviewPage.close();

});

test('Pilot auto-approves a tracked first draft and Admin sees the recorded decision', async ({ page, browser }) => {
  test.skip(process.env.E2E_POST_REVIEW_PILOT !== '1', 'Requires a completed Shadow run and isolated pilot toggle.');
  const company = (await ok('POST', '/auth/login', null, account('company'))).token;
  const title = 'Backend Engineering Intern ' + Date.now().toString(36);
  const draft = await ok('POST', '/jobs', company, {
    title, description: 'Build Java HTTP services with a mentor and participate in code review.',
    requirements: 'Java and Git fundamentals', location: 'Hà Nội', jobType: 'INTERNSHIP',
    workingModel: 'HYBRID', deadline: deadline(), status: 'DRAFT', skills: [{ skillName: 'java' }],
  });
  await signIn(page, 'company', '/recruiter/dashboard');
  await page.goto('/recruiter/jobs/' + draft.id + '/edit');
  const submit = page.waitForResponse((response) => response.url().endsWith('/jobs/' + draft.id + '/status'));
  await page.getByRole('button', { name: 'Gửi duyệt', exact: true }).click();
  const response = await submit;
  expect(response.status()).toBe(200);
  const { data: active } = await response.json();
  expect(active.status).toBe('ACTIVE');
  expect(active.moderation).toEqual(expect.objectContaining({ actor: 'SYSTEM', reason: 'AUTO_APPROVED_V1' }));
  expect((await api('GET', '/public/jobs/' + draft.id)).status).toBe(200);
  const retry = await api('PATCH', '/jobs/' + draft.id + '/status', company, {
    status: 'PENDING_APPROVAL', expectedModerationEventId: draft.moderation.eventId,
  });
  expect(retry.status).toBe(409);
  const adminPage = await browser.newPage();
  try {
    await signIn(adminPage, 'admin', '/admin/dashboard');
    await adminPage.goto('/admin/jobs/' + draft.id);
    await expect(adminPage.getByText(/Hệ thống tự động duyệt/)).toBeVisible();
    await capture(adminPage, 'after-admin-moderation.png');
  } finally {
    await adminPage.close();
  }
});
