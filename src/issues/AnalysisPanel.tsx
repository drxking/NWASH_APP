import React, { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { Session } from '../api/auth';
import { getServerIssue } from '../api/serverIssues';
import { accountIsActive, onAccountChange } from '../api/tokens';
import { colors } from '../theme';
import { Analysis, parseAnalysis } from './analysis';
import { cacheAnalysis, readAnalysis } from './analysisCache';
import { startAnalysisPolling } from './analysisPolling';
import { serverReachable } from './autoUpload';

type Evidence = { id: string; kind: 'photo' | 'audio'; sizeBytes?: number };
const stages = [
  'excellent',
  'good',
  'needs_attention',
  'poor',
  'critical',
] as const;
function ConditionView({
  label,
  statuses,
}: {
  label: string;
  statuses: string[];
}) {
  // Use the most concerning assessed photo. Missing evidence has no rating.
  const index = statuses.reduce(
    (worst, status) =>
      Math.max(
        worst,
        stages.findIndex(stage => stage === status),
      ),
    -1,
  );
  const labels = ['Excellent', 'Good', 'Fair', 'Poor', 'Critical'];
  const value = index < 0 ? 'Not assessed' : labels[index];
  return (
    <View style={styles.condition}>
      <Text accessibilityRole="header" style={styles.conditionLabel}>
        {label}
      </Text>
      <Text style={styles.conditionValue}>{value}</Text>
      <View
        accessible
        accessibilityLabel={
          label + ': ' + value + (index < 0 ? '' : ', ' + (index + 1) + ' / 5')
        }
        style={styles.scale}
      >
        {stages.map((stage, step) => (
          <View
            key={stage}
            style={[styles.segment, step === index && styles.activeSegment]}
          />
        ))}
      </View>
      <View style={styles.scaleLabels}>
        <Text style={styles.scaleLabel}>{labels[0]}</Text>
        <Text style={styles.scaleLabel}>{labels[4]}</Text>
      </View>
    </View>
  );
}
function Section({
  title,
  text,
  empty,
}: {
  title: string;
  text?: string | null;
  empty: string;
}) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      <Text selectable style={[styles.text, !text && styles.placeholder]}>
        {text || empty}
      </Text>
    </View>
  );
}
export function AnalysisContent({
  analysis,
  attachments,
}: {
  analysis: Analysis | null;
  attachments: Evidence[];
}) {
  const result = analysis?.result;
  const photoIds = new Set(
    attachments.filter(a => a.kind === 'photo').map(a => a.id),
  );
  const photos =
    result?.photos.filter(photo => photoIds.has(photo.attachmentId)) || [];
  const empty =
    analysis?.status === 'pending' || analysis?.status === 'processing'
      ? 'Summary is being prepared…'
      : 'No summary available.';
  return (
    <>
      <View style={styles.conditions}>
        <ConditionView
          label="Tap condition"
          statuses={photos.map(p => p.tapCondition.status)}
        />
        <ConditionView
          label="Sanitary condition"
          statuses={photos.map(p => p.sanitaryCondition.status)}
        />
      </View>
      <Section
        title="Description summary"
        text={result?.descriptionSummary}
        empty={empty}
      />
      <Section
        title="Audio summary"
        text={result?.audioSummary}
        empty={empty}
      />
    </>
  );
}
export default function AnalysisPanel({
  session,
  issueId,
  initial,
  attachments,
  onUpdate,
}: {
  session: Session;
  issueId: string;
  initial?: Analysis | null;
  attachments: Evidence[];
  onUpdate?: (analysis: Analysis | null) => Promise<void>;
}) {
  const [analysis, setAnalysis] = useState(() => parseAnalysis(initial));
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const latest = useRef({ session, onUpdate });
  latest.current = { session, onUpdate };
  useEffect(() => {
    let alive = true;
    let stop = () => {};
    const owner = session.user.id;
    setAnalysis(parseAnalysis(initial));
    const eligible = () =>
      alive &&
      accountIsActive(owner) &&
      AppState.currentState !== 'background' &&
      AppState.currentState !== 'inactive';
    const begin = () => {
      stop();
      if (!eligible()) return;
      stop = startAnalysisPolling({
        reachable: serverReachable,
        fetch: async signal =>
          (await getServerIssue(latest.current.session, issueId, signal))
            .analysis || null,
        update: value => {
          if (!eligible()) return;
          setAnalysis(value);
          setError('');
          cacheAnalysis(owner, issueId, value).catch(() => {
            if (alive) setError('Could not cache analysis on this phone.');
          });
          latest.current.onUpdate?.(value).catch(() => {
            if (alive) setError('Could not save analysis on this phone.');
          });
        },
        error: failure => {
          if (eligible())
            setError(
              failure instanceof Error
                ? failure.message
                : 'Could not refresh analysis.',
            );
        },
        ended: () => {
          if (alive)
            setError(
              'Automatic refresh paused after five minutes. Refresh to check again.',
            );
        },
      });
    };
    readAnalysis(owner, issueId).then(cached => {
      if (!eligible()) return;
      if (cached && !initial) setAnalysis(cached);
      begin();
    });
    const state = AppState.addEventListener('change', value => {
      if (value === 'active') begin();
      else stop();
    });
    const unsubscribe = onAccountChange(() => {
      stop();
      setAnalysis(null);
    });
    return () => {
      alive = false;
      stop();
      state.remove();
      unsubscribe();
    };
    // Identity and refresh define a session; worker updates must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.user.id, issueId, revision]);
  return (
    <View style={styles.panel}>
      <AnalysisContent analysis={analysis} attachments={attachments} />
      {error ? (
        <Text accessibilityRole="alert" style={styles.text}>
          {error}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Refresh analysis"
        onPress={() => setRevision(v => v + 1)}
        style={styles.refresh}
      >
        <Text style={styles.refreshText}>Refresh analysis</Text>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  panel: { marginTop: 28, gap: 28 },
  conditions: { gap: 12 },
  condition: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 22,
  },
  conditionLabel: {
    fontFamily: 'Poppins-Medium',
    color: colors.secondary,
    fontSize: 14,
    lineHeight: 22,
  },
  conditionValue: {
    fontFamily: 'Poppins-SemiBold',
    color: colors.text,
    fontSize: 30,
    lineHeight: 44,
    letterSpacing: -0.7,
    marginTop: 8,
  },
  scale: { flexDirection: 'row', gap: 5, marginTop: 18 },
  segment: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.soft,
  },
  activeSegment: { backgroundColor: colors.accent },
  scaleLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  scaleLabel: {
    fontFamily: 'Poppins-Regular',
    fontSize: 10,
    lineHeight: 18,
    color: colors.secondary,
  },
  section: { gap: 10 },
  heading: {
    fontFamily: 'Poppins-SemiBold',
    color: colors.text,
    fontSize: 24,
    lineHeight: 34,
    letterSpacing: -0.5,
  },
  text: {
    fontFamily: 'Poppins-Regular',
    color: colors.text,
    lineHeight: 26,
    fontSize: 15,
  },
  placeholder: { color: colors.secondary },
  refresh: {
    alignSelf: 'flex-start',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.muted,
    minHeight: 44,
  },
  refreshText: {
    fontFamily: 'Poppins-Medium',
    color: colors.text,
    fontSize: 12,
    lineHeight: 20,
  },
});
