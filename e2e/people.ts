import type { Browser, Page } from '@playwright/test';

export const stateOf = (who: string) => `test-results/.signed-in/${who}.json`;

/** Opens the app as someone who signed in during setup. Dialogs that ask "are you sure" are accepted. */
export async function as(browser: Browser, who: string): Promise<Page> {
  const context = await browser.newContext({ storageState: stateOf(who) });
  const page = await context.newPage();
  page.on('dialog', (d) => void d.accept());
  return page;
}

export const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });

/** Follows a link to a PDF, which the browser would open in its own viewer. */
export async function isPdf(page: Page, link: string) {
  const href = await page.getByRole('link', { name: link }).first().getAttribute('href');
  const res = await page.request.get(href!);
  return res.ok() && (await res.body()).subarray(0, 5).toString() === '%PDF-';
}
