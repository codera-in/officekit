import { expect, test } from '@playwright/test';

// The packaged app sends through a native command; the browser build gets a stub of it here.
async function openFeedback(page, { fail = false, reports = [] } = {}) {
  await page.addInitScript(({ failSend, savedReports }) => {
    window.__sentReports = [];
    window.__myReports = savedReports;
    window.__TAURI__ = {
      core: {
        invoke: async (command, args) => {
          if (command === 'support_ticket_submit') {
            window.__sentReports.push(args);
            if (window.__failSend) throw 'Could not reach OfficeKit support. Nothing was sent and your text is kept here.';
            window.__myReports = [{ ticketId: 'OK-E2E1', title: args.draft.title, kind: args.draft.kind, sentAt: 1_796_000_000, status: 'received', fixedIn: null, removeAfter: null }, ...window.__myReports];
            return 'OK-e2e-1';
          }
          if (command === 'support_ticket_list') return window.__myReports;
          if (command === 'support_ticket_updates') return [];
          // The home screen asks the shell about other things (licence, updates); none matter here.
          (window.__otherCommands ??= []).push(command);
          return null;
        },
      },
    };
    window.__failSend = failSend;
  }, { failSend: fail, savedReports: reports });
  await page.route('http://127.0.0.1:19874/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.locator('#officekit-help-button').click();
  await page.getByRole('menuitem', { name: 'Report a problem…' }).click();
  return page.locator('#support-modal');
}

test('the dialog explains what is sent and shows no more than three buttons', async ({ page }) => {
  const dialog = await openFeedback(page);
  await expect(dialog).toContainText('We tell you here when a fix ships');
  await expect(dialog.getByText('See exactly what is sent')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Open draft' })).toHaveCount(0);
  // Tabs are not counted buttons (AGENTS.md Button Limit).
  expect(await dialog.locator('button:visible:not([role="tab"])').count()).toBeLessThanOrEqual(3);
  await dialog.getByText('See exactly what is sent').click();
  await expect(dialog).toContainText('Never your files');
});

test('testimonial permission is explicit and unchecked by default', async ({ page }) => {
  const dialog = await openFeedback(page);
  await expect(dialog.locator('#ticket-display-name-field')).toBeHidden();
  await dialog.locator('#ticket-type').selectOption('testimonial');
  await expect(dialog.locator('#ticket-display-name-field')).toBeVisible();
  await expect(dialog.getByLabel(/OfficeKit may publish/)).not.toBeChecked();
  await dialog.locator('#ticket-type').selectOption('feature');
  await expect(dialog.locator('#ticket-publication-consent-field')).toBeHidden();
});

test('a report is sent and answered with a reference', async ({ page }) => {
  const dialog = await openFeedback(page);
  await dialog.locator('#ticket-title').fill('Snippets do not expand');
  await dialog.locator('#ticket-desc').fill('I typed the keyword and nothing happened.');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(dialog.locator('#support-status')).toContainText('Sent. Your reference is OK-e2e-1');
  await expect(dialog.locator('#ticket-title')).toHaveValue('');
  const sent = await page.evaluate(() => window.__sentReports);
  expect(JSON.stringify(sent)).not.toMatch(/userAgent|platform|path/i);
});

test('a failed send keeps the text and offers Try again', async ({ page }) => {
  const dialog = await openFeedback(page, { fail: true });
  await dialog.locator('#ticket-title').fill('Keep my report');
  await dialog.locator('#ticket-desc').fill('The failure should not erase this.');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(dialog.locator('#support-status')).toContainText('Nothing was sent');
  await expect(dialog.locator('#ticket-title')).toHaveValue('Keep my report');
  await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();

  await page.evaluate(() => { window.__failSend = false; });
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.locator('#support-status')).toContainText('OK-e2e-1');
  await expect(dialog.locator('#ticket-title')).toHaveValue('');
});

const SAVED = [
  { ticketId: 'OK-7Q4M2XR9DA', title: 'PDF merge stops at the second file', kind: 'bug', sentAt: 1_796_000_000, status: 'received', fixedIn: null, removeAfter: null },
  { ticketId: 'OK-3HD8KPW2NE', title: '<b>Dark</b> reminder window', kind: 'feature', sentAt: 1_795_300_000, status: 'fixed', fixedIn: '1.0.136', removeAfter: 1_797_000_000 },
  { ticketId: 'OK-9XK2TEF6MB', title: '', kind: '', sentAt: null, status: 'received', fixedIn: null, removeAfter: null },
];

test('My reports lists sent reports newest first with their status, loaded on open', async ({ page }) => {
  const dialog = await openFeedback(page, { reports: SAVED });
  await expect(dialog.getByRole('tab', { name: /My reports/ })).toContainText('3');
  await dialog.getByRole('tab', { name: /My reports/ }).click();
  await expect(dialog.getByRole('tab', { name: /My reports/ })).toHaveAttribute('aria-selected', 'true');
  const rows = dialog.locator('#support-reports-list li');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('PDF merge stops at the second file');
  await expect(rows.nth(0)).toContainText('Received');
  await expect(rows.nth(0)).toContainText('OK-7Q4M2XR9DA');
  await expect(rows.nth(1)).toContainText('Fixed in 1.0.136');
  await expect(rows.nth(1)).toContainText('leaves this list on');
  await expect(rows.nth(1).locator('b')).toHaveCount(0);
  await expect(rows.nth(1)).toContainText('<b>Dark</b> reminder window');
  await expect(rows.nth(2)).toContainText('Report OK-9XK2TEF6MB');
  await expect(rows.nth(2)).toContainText('Sent before this list existed');
  await expect(dialog.locator('#ticket-title')).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Send report' })).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  expect(await dialog.locator('button:visible:not([role="tab"])').count()).toBeLessThanOrEqual(3);
  await expect(dialog.getByRole('button', { name: /refresh/i })).toHaveCount(0);
});

test('My reports with nothing sent offers to write a report', async ({ page }) => {
  const dialog = await openFeedback(page);
  await dialog.getByRole('tab', { name: /My reports/ }).click();
  await expect(dialog).toContainText('No reports yet');
  await dialog.getByRole('button', { name: 'Write a report' }).click();
  await expect(dialog.getByRole('tab', { name: 'New report' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.locator('#ticket-title')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Send report' })).toBeVisible();
});

test('a sent report appears in My reports straight away', async ({ page }) => {
  const dialog = await openFeedback(page);
  await dialog.locator('#ticket-title').fill('Snippets do not expand');
  await dialog.locator('#ticket-desc').fill('I typed the keyword and nothing happened.');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(dialog.locator('#support-status')).toContainText('OK-e2e-1');
  await expect(dialog.getByRole('tab', { name: /My reports/ })).toContainText('1');
  await dialog.getByRole('tab', { name: /My reports/ }).click();
  await expect(dialog.locator('#support-reports-list li')).toHaveCount(1);
  await expect(dialog.locator('#support-reports-list li')).toContainText('Snippets do not expand');
});
