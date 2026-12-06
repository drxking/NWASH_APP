import React, { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { Session } from '../api/auth';
import { getServerIssue } from '../api/serverIssues';
import { accountIsActive, onAccountChange } from '../api/tokens';
import { colors } from '../theme';
import {
  Analysis,
  Condition,
  parseAnalysis,
  processingError,
} from './analysis';
import { cacheAnalysis, readAnalysis } from './analysisCache';
import { startAnalysisPolling } from './analysisPolling';
import { serverReachable } from './autoUpload';

type Evidence = { id: string; kind: 'photo' | 'audio'; sizeBytes?: number };
function Section({ title, text }: { title: string; text?: string | null }) {
  return (
    <View style={styles.section}>
      <Text style={styles.heading}>{title}</Text>
      <Text selectable style={styles.text}>
        {text || 'Not available yet.'}
      </Text>
    </View>
  );
}
function ConditionView({ label, value }: { label: string; value: Condition }) {
  const labels = {
    good: 'Good',
    needs_attention: 'Needs attention',
    poor: 'Poor',
    unknown: 'Unknown',
  };
  return (
    <Section
      title={label}
      text={[labels[value.status], ...value.observations].join('\n')}
    />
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
  return (
    <>
      <Text style={styles.heading}>
        AI processing: {analysis?.status || 'Not available'}
      </Text>
      {analysis?.analyzedAt ? (
        <Text style={styles.text}>Analyzed: {analysis.analyzedAt}</Text>
      ) : null}
      {analysis?.error ? (
        <Text style={styles.text}>
          Processing error: {processingError(analysis.error)}
        </Text>
      ) : null}
      <Section title="Description Summary" text={result?.descriptionSummary} />
      <Section title="Audio Summary" text={result?.audioSummary} />
      <Section title="Combined Summary" text={result?.overallSummary} />
      <Section
        title="Recommended Actions"
        text={result?.recommendations.join('\n')}
      />
      {attachments
        .filter(a => a.kind === 'photo')
        .map((a, index) => {
          const finding = result?.photos.find(p => p.attachmentId === a.id);
          return (
            <View key={a.id} style={styles.evidence}>
              <Text style={styles.heading}>Photo {index + 1} findings</Text>
              <Text style={styles.text}>
                Tap visible:{' '}
                {finding?.tapVisible === true
                  ? 'Yes'
                  : finding?.tapVisible === false
                  ? 'No'
                  : 'Unknown'}
              </Text>
              <ConditionView
                label="Tap condition"
                value={
                  finding?.tapCondition || {
                    status: 'unknown',
                    observations: [],
                  }
                }
              />
              <ConditionView
                label="Sanitary condition"
                value={
                  finding?.sanitaryCondition || {
                    status: 'unknown',
                    observations: [],
                  }
                }
              />
              {finding?.limitations.length ? (
                <Section
                  title="Photo limitations"
                  text={finding.limitations.join('\n')}
                />
              ) : null}
              {result?.errors
                .filter(e => e.attachmentId === a.id)
                .map((e, i) => (
                  <Text key={i} style={styles.text}>
                    {processingError(e.code)}
                  </Text>
                ))}
            </View>
          );
        })}
      {attachments
        .filter(a => a.kind === 'audio')
        .map((a, index) => (
          <View key={a.id} style={styles.evidence}>
            <Section
              title={`Recording ${index + 1} transcript`}
              text={
                result?.transcripts.find(t => t.attachmentId === a.id)?.text
              }
            />
            {(a.sizeBytes || 0) > 25000000 ? (
              <Text style={styles.text}>
                Audio above 25,000,000 bytes cannot be transcribed. The
                recording is preserved.
              </Text>
            ) : null}
            {result?.errors
              .filter(e => e.attachmentId === a.id)
              .map((e, i) => (
                <Text key={i} style={styles.text}>
                  {processingError(e.code)}
                </Text>
              ))}
          </View>
        ))}
      {result?.errors
        .filter(e => !attachments.some(a => a.id === e.attachmentId))
        .map((e, i) => (
          <Section
            key={i}
            title="Processing error"
            text={processingError(e.code)}
          />
        ))}
      <Section title="Limitations" text={result?.limitations.join('\n')} />
      <Section
        title="Water safety"
        text={
          result?.waterSafety
            ? `Backend advisory (unverified): ${result.waterSafety}`
            : null
        }
      />
      <Text style={styles.text}>
        AI observations cannot establish that water is safe to drink. Water
        quality testing is required.
      </Text>
      {analysis?.status === 'partial' || analysis?.status === 'failed' ? (
        <Text style={styles.text}>
          Some analysis is unavailable. Your original evidence is preserved.
        </Text>
      ) : null}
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
        <Text style={styles.heading}>Refresh analysis</Text>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  panel: {
    marginVertical: 20,
    padding: 16,
    borderRadius: 18,
    backgroundColor: colors.soft,
    gap: 12,
  },
  section: { gap: 5 },
  evidence: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.secondary,
    paddingTop: 12,
    gap: 8,
  },
  heading: { fontFamily: 'Poppins-Medium', color: colors.text, fontSize: 14 },
  text: {
    fontFamily: 'Poppins-Regular',
    color: colors.secondary,
    lineHeight: 22,
    fontSize: 13,
  },
  refresh: { paddingVertical: 12 },
});
