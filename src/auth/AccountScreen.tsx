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
      {session.user.approvalStatus && session.user.approvalStatus !== 'approved' ? (
        <>
          <Text style={styles.label}>Upload access</Text>
          <Text style={styles.tt}>
            {session.user.approvalStatus === 'pending'
              ? 'Waiting for administrator approval'
              : 'Not approved — contact an administrator'}
          </Text>
        </>
      ) : null}
      <Action label="Back to workspace" secondary onPress={onBack} />
    </Page>
  );
}
