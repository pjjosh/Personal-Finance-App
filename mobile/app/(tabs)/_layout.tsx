import { Tabs } from 'expo-router';
import { Text, View } from 'react-native';

import { Icon, type IconName } from '../../src/components/Brand';
import { radius, typography } from '../../src/theme/styles';
import { useTheme } from '../../src/theme/ThemeProvider';

const tabs = [
  { name: 'index', title: 'Home', icon: 'home' },
  { name: 'transactions', title: 'Activity', icon: 'activity' },
  { name: 'budget', title: 'Budget', icon: 'budget' },
  { name: 'accounts', title: 'Accounts', icon: 'accounts' },
  { name: 'settings', title: 'Settings', icon: 'settings' },
] satisfies { name: string; title: string; icon: IconName }[];

export default function TabLayout() {
  const { colors } = useTheme();
  return <Tabs screenOptions={{
    headerShown: false,
    tabBarActiveTintColor: colors.primary,
    tabBarInactiveTintColor: colors.textMuted,
    tabBarStyle: { borderTopColor: colors.border, backgroundColor: colors.navigation },
    tabBarLabel: ({ children, color, focused }) => (
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}
        style={{ fontSize: typography.caption, fontWeight: focused ? '700' : '500', textAlign: 'center', color }}>
        {children}
      </Text>
    ),
  }}>
    {tabs.map(({ name, title, icon }) => (
      <Tabs.Screen key={name} name={name} options={{
        title, tabBarAccessibilityLabel: title, tabBarButtonTestID: 'tab-' + name,
        tabBarIcon: ({ focused }) => (
          <View style={{ alignItems: 'center', justifyContent: 'center', width: 40, height: 28,
            borderRadius: radius.control, backgroundColor: focused ? colors.primarySoft : colors.navigation }}>
            <Icon name={icon} color={focused ? colors.primary : colors.textMuted} />
          </View>
        ),
      }} />
    ))}
  </Tabs>;
}
