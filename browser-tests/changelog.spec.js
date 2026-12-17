import { test, expect } from 'playwright/test';

test('settings menu opens the changelog and restores focus on close', async ({ page }) => {
  await page.goto('/');
  const menu = page.locator('#settings-menu > summary');
  await menu.click();
  await page.getByRole('button', { name: 'Ändringslogg' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ändringslogg' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('time').first()).toHaveAttribute('datetime', '2026-12-06');
  await expect(dialog.getByText('Laguppställningen kan visas', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Stäng' }).click();
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
  await menu.press('Enter');
  await page.getByRole('button', { name: 'Ändringslogg' }).press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
});

