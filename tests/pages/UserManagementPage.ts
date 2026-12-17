import { expect } from '@playwright/test';
import { AppShell } from './AppShell';

// Kept for the smoke test; richer user flows live in UsersPage.
export class UserManagementPage extends AppShell {
  async openUserManagement() {
    await this.open();
    await this.page.getByRole('button', { name: 'Manage user list' }).click();
    await expect(this.page).toHaveURL(/\/settings\/users/);
  }

  async expectLoaded() {
    await expect(this.page.getByText('User management — assign one or more roles per user', { exact: false })).toBeVisible();
  }
}
