import { userEvent } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';

test('opens on Home and switches screens using the five tabs', async () => {
  await renderRouter('./app');
  const user = userEvent.setup();

  expect(screen).toHavePathname('/');
  expect(screen.getByRole('header', { name: 'Home' })).toBeVisible();

  const destinations = [
    { tab: 'transactions', path: '/transactions', heading: 'Transactions' },
    { tab: 'budget', path: '/budget', heading: 'Budget' },
    { tab: 'accounts', path: '/accounts', heading: 'Accounts' },
    { tab: 'settings', path: '/settings', heading: 'Settings' },
    { tab: 'index', path: '/', heading: 'Home' },
  ];

  for (const { tab, path, heading } of destinations) {
    await user.press(screen.getByTestId(`tab-${tab}`));
    expect(screen).toHavePathname(path);
    expect(screen.getByRole('header', { name: heading })).toBeVisible();
  }
});
