import React from 'react';
import { Text } from 'react-native';
import { Session } from '../api/auth';
import { Action, Page, styles } from './components';

export default function AccountScreen({
  session,
  onBack,
}: {
  session: Session;
  onBack: () => void;
}) {
  return (
    <Page title="Account" transitionKey="account">
      <Text style={styles.label}>Name</Text>
      <Text style={styles.tt}>{session.user.fullName || 'Your account'}</Text>
      <Text style={styles.label}>Phone number</Text>
      <Text style={styles.tt}>{session.user.phoneNumber || 'Unavailable'}</Text>
      <Text style={styles.label}>Address</Text>
      <Text style={styles.tt}>{session.user.address || 'Unavailable'}</Text>
      <Action label="Back to workspace" secondary onPress={onBack} />
    </Page>
  );
}
