import { router } from 'expo-router';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { ListRow } from '../../components/ListRow';
import { Action, Card, LoadingState, Screen } from '../../components/ui';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { useConnectedData } from './use-connected-data';

const readMode = async (mode: ConnectionMode) => mode;

export function ConnectScreen() {
  const { styles } = useTheme();
  const { state, failed, reload } = useConnectedData(['link'], readMode);
  return (
    <Screen title="Connect an institution" detail>
      <Card>
        {failed ? <>
          <Text accessibilityRole="alert" style={styles.error}>Could not check your connections.</Text>
          <Action label="Retry" onPress={reload} />
        </> : !state ? <LoadingState label="Checking connections…" />
          : state.review ? <Text style={styles.error}>This connection needs review. Check the Plaid Dashboard before retrying.</Text>
            : state.busy ? <Text style={styles.body}>A connection is in progress. Check its status on your Mac.</Text>
              : <>
                <ListRow icon="bank" title="Finish on your Mac"
                  subtitle="Run the command from the project folder, then authorize in your browser. Add --hosted for your hosted project." />
                {state.mode === 'sandbox' && <Text style={styles.muted}>Use Sandbox test credentials only.</Text>}
                {state.linked && <>
                  <Text style={styles.body}>Renew access to an existing connection</Text>
                  <Text selectable style={[styles.rowTitle, styles.softPanel]}>node scripts/link.mjs reauth</Text>
                </>}
                {state.enabled && <>
                  <Text style={styles.body}>Connect a new institution</Text>
                  <Text selectable style={[styles.rowTitle, styles.softPanel]}>node scripts/link.mjs connect</Text>
                  {state.mode === 'sandbox' && <>
                    <Text style={styles.body}>Connect a retirement or brokerage account in Sandbox</Text>
                    <Text selectable style={[styles.rowTitle, styles.softPanel]}>node scripts/link.mjs connect --investments</Text>
                  </>}
                </>}
                {!state.enabled && !state.linked && <Text style={styles.muted}>New connections are disabled.</Text>}
              </>}
        <Action label="Return to Accounts" emphasis onPress={() => router.replace('/accounts')} />
      </Card>
    </Screen>
  );
}
