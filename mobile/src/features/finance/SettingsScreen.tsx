import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { supabase } from '../../lib/supabase';
import { useDeviceLock } from '../auth/PrivacyGate';
import { useFinance } from '../connect/FinanceProvider';
import { useSyncSummary } from '../sync/use-sync-summary';
import { BrandMark, Icon } from '../../components/Brand';
import { IconTile, ListRow } from '../../components/ListRow';
import { spacing } from '../../theme/styles';
import { Action, Card, AppText, Screen, ChoiceList, Toggle, ErrorState } from '../../components/ui';

export function SettingsScreen() {
  const { styles, colors, preference, setPreference, saveFailed } = useTheme();
  const sync = useSyncSummary();
  const [choosing, setChoosing] = useState(false);
  const lock = useDeviceLock();
  const { store, email } = useFinance();
  const [reviewCache, setReviewCache] = useState(false);
  const [cache, setCache] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    if (!supabase || signingOut) return;

    setSigningOut(true);
    setFailed(false);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch {
      setFailed(true);
    } finally {
      setSigningOut(false);
    }
  }

  function clearCache() {
    setReviewCache(false);
    setCache('Clearing…');
    void store?.clearCache().then(() => setCache('Local cache cleared.'))
      .catch(() => setCache('Could not clear all copies. Try again.'));
  }

  return <Screen core title="Settings">
    <View style={styles.brandedHeading}>
      <BrandMark size={50} />
      <View style={styles.heading}>
        <AppText variant="sectionTitle">Finly</AppText>
        <AppText variant="muted">{email || 'Personal workspace'}</AppText>
      </View>
    </View>
    <View>
      <AppText accessibilityRole="header" variant="sectionTitle">Account &amp; sync</AppText>
      <ListRow icon="sync" title="Connections &amp; sync" href="/sync-status" divider
        subtitle={sync.healthy ? sync.detail : sync.title} />
      <ListRow icon="calendar" title="Recurring payments" subtitle="Bills and subscriptions" href="/recurring" divider />
      <ListRow icon="target" title="Manage Categories" subtitle="Create, rename and archive categories" href="/categories" />
    </View>
    <View>
      <AppText accessibilityRole="header" variant="sectionTitle">Appearance</AppText>
      <ListRow icon="theme" title="Theme" subtitle="App appearance" expanded={choosing}
        value={preference[0].toUpperCase() + preference.slice(1)} onPress={() => setChoosing(!choosing)} />
      {choosing && <ChoiceList label="Choose appearance" selected={preference} onSelect={setPreference}
        options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />}
      {saveFailed && <ErrorState>Theme changed for this session. Select it again to retry saving.</ErrorState>}
    </View>
    <View>
      <AppText accessibilityRole="header" variant="sectionTitle">Privacy &amp; data</AppText>
      <View style={[styles.row, { paddingVertical: spacing.sm }]}>
        <IconTile name="face" />
        <View style={styles.rowLabel}>
          <AppText variant="rowTitle">Face ID</AppText>
          <AppText variant="muted">Require on launch and return</AppText>
        </View>
        <Toggle accessibilityLabel="Face ID" accessibilityHint="Use Face ID or device passcode to unlock Finly"
          value={lock.enabled} disabled={lock.busy} onValueChange={lock.toggle} />
      </View>
      {lock.error && <ErrorState>{lock.error}</ErrorState>}
      <ListRow icon="download" title="Export data" subtitle="CSV or JSON archive" href="/export" divider />
      <ListRow icon="eye" title="Clear local cache" subtitle="Remove offline copies on this phone" divider
        disabled={!store || cache === 'Clearing…'} expanded={reviewCache} onPress={() => setReviewCache(!reviewCache)} />
      {reviewCache && <Card>
        <AppText>Clear offline copies on this phone? Your connected data stays in Supabase. You’ll need a connection to load it again.</AppText>
        <Action label="Clear offline copies" disabled={!store} onPress={clearCache} />
        <Action label="Cancel" onPress={() => setReviewCache(false)} />
      </Card>}
      {cache && <Text accessibilityRole="alert" style={styles.muted}>{cache}</Text>}
      <ListRow icon="trash" title="Delete financial data" subtitle="Permanent action" href="/delete-data" />
    </View>
    <Pressable accessibilityRole="button" disabled={signingOut} onPress={signOut} style={styles.row}>
      <Icon name="logout" color={colors.textMuted} />
      <Text style={[styles.rowTitle, { color: colors.textMuted }]}>{signingOut ? 'Signing out…' : 'Sign out'}</Text>
    </Pressable>
    {failed && <ErrorState>Could not sign out. Try again.</ErrorState>}
  </Screen>;
}
