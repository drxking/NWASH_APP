/* eslint no-void: ["error", { "allowAsStatement": true }] */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  BackHandler,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  Cloud,
  FileText,
  MapPin,
  Mic,
  Play,
  Square,
  X,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react-native';
import Sound from 'react-native-nitro-sound';
import { formatTime } from './audio';
import { ApiError, Session } from '../api/auth';
import {
  getServerIssue,
  listServerIssues,
  ServerAttachment,
  serverMediaSource,
  ServerIssue,
  ServerIssuePage,
} from '../api/serverIssues';
import { message } from '../auth/components';
import { useRetryDelay } from '../auth/useRetryDelay';
import { colors } from '../theme';
import AnalysisPanel from './AnalysisPanel';
import { issueName } from './model';

const recordDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
const recordTime = (value: string) =>
  new Date(value).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

function Control({
  label,
  icon: Icon,
  text,
  disabled = false,
  onPress,
}: {
  label: string;
  icon: LucideIcon;
  text?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.control,
        text && styles.textControl,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Icon size={18} strokeWidth={1.7} color={colors.text} />
      {text ? <Text style={styles.controlText}>{text}</Text> : null}
    </Pressable>
  );
}

function RemoteMedia({
  session,
  issue,
  attachment,
}: {
  session: Session;
  issue: ServerIssue;
  attachment: ServerAttachment;
}) {
  const latest = useRef(session);
  latest.current = session;
  const [source, setSource] = useState<Awaited<
    ReturnType<typeof serverMediaSource>
  > | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    let alive = true;
    const audio = attachment.kind === 'audio';
    setError('');
    setLoading(true);
    setSource(null);
    if (audio)
      Sound.addPlaybackEndListener(() => {
        if (alive) setPlaying(false);
      });
    serverMediaSource(latest.current, issue.id, attachment.id)
      .then(async remote => {
        if (!alive) return;
        if (audio) {
          await Sound.startPlayer(remote.uri, remote.headers);
          if (!alive) {
            await Sound.stopPlayer();
            return;
          }
          setPlaying(true);
          setLoading(false);
        } else setSource(remote);
      })
      .catch(() => {
        if (alive) {
          setError(
            'Could not open this attachment. Check your connection and try again.',
          );
          setLoading(false);
        }
      });
    return () => {
      alive = false;
      if (audio) {
        Sound.removePlaybackEndListener();
        void Sound.stopPlayer().catch(() => {});
      }
    };
  }, [issue.id, attachment.id, attachment.kind, attempt]);
  return (
    <View style={styles.media}>
      {loading ? (
        <ActivityIndicator
          accessibilityLabel="Loading server attachment"
          color={colors.accent}
        />
      ) : null}
      {source && attachment.kind === 'photo' ? (
        <Image
          accessibilityLabel="Server photo"
          source={{ ...source, cache: 'reload' }}
          resizeMode="contain"
          style={styles.photo}
          onLoad={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setError(
              'Could not open this photo. Check your connection and try again.',
            );
          }}
        />
      ) : null}
      {error ? (
        <>
          <Text accessibilityRole="alert" style={styles.hint}>
            {error}
          </Text>
          <Control
            label="Retry attachment"
            icon={RefreshCw}
            text="Try again"
            onPress={() => setAttempt(value => value + 1)}
          />
        </>
      ) : attachment.kind === 'audio' && !loading ? (
        <View style={styles.audioPlayer}>
          <Control
            label={playing ? 'Stop recording' : 'Play recording again'}
            icon={playing ? Square : Play}
            onPress={() => {
              if (!playing) setAttempt(value => value + 1);
              else
                void Sound.stopPlayer()
                  .then(() => setPlaying(false))
                  .catch(() => {
                    setError(
                      'Could not stop playback. Close the attachment and try again.',
                    );
                  });
            }}
          />
          <View style={styles.grow}>
            <Text style={styles.attachmentName}>
              {playing ? 'Playing recording' : 'Play again'}
            </Text>
            {attachment.durationMs ? (
              <Text style={styles.caption}>
                {formatTime(attachment.durationMs)}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export default function ServerRecords({
  session,
  onAuthenticate,
}: {
  session: Session;
  onAuthenticate?: () => void;
}) {
  const latest = useRef(session);
  latest.current = session;
  const retry = useRetryDelay();
  const retryRef = useRef(retry);
  retryRef.current = retry;
  const request = useRef<AbortController | null>(null);
  const retryAction = useRef<() => void>(() => {});
  const [page, setPage] = useState<ServerIssuePage | null>(null);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [selected, setSelected] = useState<ServerIssue | null>(null);
  const [attachment, setAttachment] = useState<ServerAttachment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [needsLogin, setNeedsLogin] = useState(false);

  const run = useCallback(
    async (action: (signal: AbortSignal) => Promise<void>): Promise<void> => {
      if (request.current || retryRef.current.remaining) return;
      const controller = new AbortController();
      request.current = controller;
      retryAction.current = () => {
        void run(action);
      };
      setLoading(true);
      setError('');
      setAttachment(null);
      try {
        await action(controller.signal);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(message(failure));
          if (failure instanceof ApiError) {
            setNeedsLogin(failure.status === 401);
            if (failure.retryAt) retryRef.current.deferUntil(failure.retryAt);
          }
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
        if (request.current === controller) request.current = null;
      }
    },
    [],
  );

  const loadPage = useCallback(
    (cursor: string | null, index: number, trail: (string | null)[]) => {
      void run(async signal => {
        const result = await listServerIssues(latest.current, cursor, signal);
        if (signal.aborted) return;
        setPage(result);
        setPageIndex(index);
        setCursors(trail);
        setSelected(null);
      });
    },
    [run],
  );

  useEffect(() => {
    loadPage(null, 0, [null]);
    const state = AppState.addEventListener('change', value => {
      if (value !== 'active') setAttachment(null);
    });
    return () => {
      state.remove();
      request.current?.abort();
      request.current = null;
    };
  }, [loadPage]);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (loading || !selected) return false;
      if (attachment) setAttachment(null);
      else setSelected(null);
      return true;
    });
    return () => back.remove();
  }, [attachment, selected, loading]);

  const blocked = loading || retry.remaining > 0;
  const notice = (
    <>
      {error ? (
        <View style={styles.errorPanel}>
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
          {page ? (
            <Text style={styles.caption}>Showing the last loaded page.</Text>
          ) : null}
          <Control
            label="Retry server records"
            icon={RefreshCw}
            text="Try again"
            disabled={blocked}
            onPress={() => retryAction.current()}
          />
          {needsLogin && onAuthenticate ? (
            <Control
              label="Sign in to view server records"
              icon={ArrowLeft}
              text="Sign in"
              onPress={onAuthenticate}
            />
          ) : null}
        </View>
      ) : null}
      {retry.remaining ? (
        <Text accessibilityLiveRegion="polite" style={styles.hint}>
          Try again in {retry.remaining}s.
        </Text>
      ) : null}
    </>
  );

  if (selected) {
    const photos = selected.attachments.filter(item => item.kind === 'photo');
    const recordings = selected.attachments.filter(
      item => item.kind === 'audio',
    );
    const attachmentIndex = attachment
      ? (attachment.kind === 'photo' ? photos : recordings).findIndex(
          item => item.id === attachment.id,
        ) + 1
      : 0;
    const viewer = attachment ? (
      <View style={styles.viewer}>
        <View style={styles.viewerHeading}>
          <Text style={styles.attachmentName}>
            {attachment.kind === 'photo' ? 'Photo ' : 'Recording '}
            {attachmentIndex}
          </Text>
          <Control
            label="Close attachment"
            icon={X}
            onPress={() => setAttachment(null)}
          />
        </View>
        <RemoteMedia
          key={attachment.id}
          session={session}
          issue={selected}
          attachment={attachment}
        />
      </View>
    ) : null;
    return (
      <ScrollView
        contentContainerStyle={styles.page}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.detailNavigation}>
          <Control
            label="Back to server records"
            icon={ArrowLeft}
            text="Records"
            disabled={loading}
            onPress={() => {
              setSelected(null);
              setAttachment(null);
              setError('');
            }}
          />
          <View style={styles.onlineLabel}>
            <Cloud size={13} color={colors.secondary} />
            <Text style={styles.caption}>Online only</Text>
          </View>
        </View>
        <Text accessibilityRole="header" style={styles.detailTitle}>
          Record details
        </Text>
        <Text style={styles.detailTime}>
          {recordDate(selected.clientCreatedAt)} ·{' '}
          {recordTime(selected.clientCreatedAt)}
        </Text>
        {notice}
        <AnalysisPanel
          key={session.user.id + selected.id}
          session={session}
          issueId={selected.id}
          initial={selected.analysis}
          attachments={selected.attachments}
        />
        {photos.length ? (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              Images
            </Text>
            {photos.map((photo, index) => (
              <View key={photo.id} style={styles.viewer}>
                <Text style={styles.photoCaption}>Photo {index + 1}</Text>
                <RemoteMedia
                  session={session}
                  issue={selected}
                  attachment={photo}
                />
              </View>
            ))}
          </View>
        ) : null}
        {recordings.length ? (
          <View style={styles.section}>
            <View style={styles.sectionHeading}>
              <Text style={styles.sectionTitle}>Recordings</Text>
              <Text style={styles.caption}>{recordings.length}</Text>
            </View>
            {recordings.map((item, index) => (
              <View key={item.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={'Play server recording ' + (index + 1)}
                  accessibilityState={{
                    selected: attachment?.id === item.id,
                    disabled: loading,
                  }}
                  disabled={loading}
                  onPress={() => setAttachment(item)}
                  style={({ pressed }) => [
                    styles.recordingRow,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.playIcon}>
                    <Play size={17} color={colors.text} strokeWidth={1.6} />
                  </View>
                  <Text style={[styles.attachmentName, styles.grow]}>
                    Recording {index + 1}
                  </Text>
                  {item.durationMs ? (
                    <Text style={styles.caption}>
                      {formatTime(item.durationMs)}
                    </Text>
                  ) : null}
                  <ChevronRight size={16} color={colors.secondary} />
                </Pressable>
                {attachment?.id === item.id ? viewer : null}
              </View>
            ))}
          </View>
        ) : null}
        {selected.description ? (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              Description
            </Text>
            <Text selectable style={styles.description}>
              {selected.description}
            </Text>
          </View>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <FlatList
      data={page?.issues || []}
      keyExtractor={item => item.id}
      contentContainerStyle={styles.page}
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={
        <View style={styles.listHeader}>
          <View style={styles.headingRow}>
            <View style={styles.grow}>
              <Text accessibilityRole="header" style={styles.title}>
                Server records
              </Text>
              <Text style={styles.subtitle}>
                Your uploaded issues. Online only.
              </Text>
            </View>
            <Control
              label="Refresh server records"
              icon={RefreshCw}
              disabled={blocked}
              onPress={() => loadPage(null, 0, [null])}
            />
          </View>
          {notice}
          {loading ? (
            <View style={styles.loading}>
              <ActivityIndicator
                accessibilityLabel="Loading server records"
                color={colors.accent}
              />
              <Text accessibilityLiveRegion="polite" style={styles.caption}>
                Loading records…
              </Text>
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        !loading && !error ? (
          <View style={styles.empty}>
            <Cloud size={30} color={colors.secondary} strokeWidth={1.25} />
            <Text style={styles.emptyTitle}>No uploaded records yet</Text>
            <Text style={styles.emptyText}>
              Issues appear here after they upload. Your local records are in On
              this phone.
            </Text>
          </View>
        ) : undefined
      }
      renderItem={({ item }) => {
        const photoCount = item.attachments.filter(
          file => file.kind === 'photo',
        ).length;
        const audioCount = item.attachments.filter(
          file => file.kind === 'audio',
        ).length;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View record"
            accessibilityHint={issueName(item.clientCreatedAt)}
            accessibilityState={{ disabled: blocked }}
            disabled={blocked}
            onPress={() => {
              void run(async signal => {
                const result = await getServerIssue(
                  latest.current,
                  item.id,
                  signal,
                );
                if (!signal.aborted) setSelected(result);
              });
            }}
            style={({ pressed }) => [styles.record, pressed && styles.pressed]}
          >
            <View style={styles.grow}>
              <Text style={styles.recordTitle}>
                {recordDate(item.clientCreatedAt)}
              </Text>
              {item.description || item.analysis?.result?.descriptionSummary ? (
                <Text numberOfLines={2} style={styles.recordDescription}>
                  {item.analysis?.result?.descriptionSummary ||
                    item.description}
                </Text>
              ) : null}
              <View style={styles.recordMeta}>
                <Text style={styles.recordTime}>
                  {recordTime(item.clientCreatedAt)}
                </Text>
                {photoCount ? (
                  <View
                    accessibilityLabel={
                      photoCount + (photoCount === 1 ? ' photo' : ' photos')
                    }
                    style={styles.metaItem}
                  >
                    <Camera
                      size={12}
                      color={colors.secondary}
                      strokeWidth={1.7}
                    />
                    <Text style={styles.caption}>{photoCount}</Text>
                  </View>
                ) : null}
                {audioCount ? (
                  <View
                    accessibilityLabel={
                      audioCount +
                      (audioCount === 1 ? ' recording' : ' recordings')
                    }
                    style={styles.metaItem}
                  >
                    <Mic size={12} color={colors.secondary} strokeWidth={1.7} />
                    <Text style={styles.caption}>{audioCount}</Text>
                  </View>
                ) : null}
                {item.locationStatus === 'captured' ? (
                  <MapPin
                    accessibilityLabel="Location saved"
                    size={12}
                    color={colors.secondary}
                  />
                ) : null}
                {!item.description && !item.attachments.length ? (
                  <View style={styles.metaItem}>
                    <FileText size={12} color={colors.secondary} />
                    <Text style={styles.caption}>Text record</Text>
                  </View>
                ) : null}
              </View>
            </View>
            <ChevronRight
              size={17}
              color={colors.secondary}
              strokeWidth={1.6}
            />
          </Pressable>
        );
      }}
      ListFooterComponent={
        page && page.issues.length ? (
          <View style={styles.pagination}>
            <Control
              label="Previous page"
              icon={ChevronLeft}
              disabled={blocked || pageIndex === 0}
              onPress={() =>
                loadPage(cursors[pageIndex - 1], pageIndex - 1, cursors)
              }
            />
            <View style={styles.pageSummary}>
              <Text accessibilityLiveRegion="polite" style={styles.pageNumber}>
                Page {pageIndex + 1}
              </Text>
              <Text style={styles.caption}>
                {page.issues.length}{' '}
                {page.issues.length === 1 ? 'record' : 'records'} on this page
              </Text>
            </View>
            <Control
              label="Next page"
              icon={ChevronRight}
              disabled={blocked || !page.nextCursor}
              onPress={() => {
                if (page.nextCursor)
                  loadPage(page.nextCursor, pageIndex + 1, [
                    ...cursors.slice(0, pageIndex + 1),
                    page.nextCursor,
                  ]);
              }}
            />
          </View>
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  page: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 32,
    maxWidth: 520,
    width: '100%',
    alignSelf: 'center',
  },
  grow: { flex: 1, minWidth: 0 },
  control: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textControl: {
    flexDirection: 'row',
    gap: 8,
    alignSelf: 'flex-start',
    paddingRight: 12,
  },
  controlText: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 12,
    color: colors.text,
  },
  pressed: { opacity: 0.5 },
  disabled: { opacity: 0.28 },
  listHeader: { paddingTop: 18, paddingBottom: 14 },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  title: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 34,
    lineHeight: 44,
    letterSpacing: -0.8,
    color: colors.text,
  },
  subtitle: {
    fontFamily: 'Poppins-Regular',
    fontSize: 11,
    lineHeight: 18,
    color: colors.secondary,
    marginTop: 4,
  },
  caption: {
    fontFamily: 'Poppins-Regular',
    fontSize: 11,
    lineHeight: 18,
    color: colors.secondary,
  },
  hint: {
    fontFamily: 'Poppins-Regular',
    fontSize: 12,
    lineHeight: 20,
    color: colors.secondary,
    marginVertical: 8,
  },
  loading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  errorPanel: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 16,
    marginTop: 10,
  },
  error: {
    fontFamily: 'Poppins-Regular',
    fontSize: 13,
    lineHeight: 21,
    color: colors.text,
    marginBottom: 4,
  },
  empty: {
    alignItems: 'center',
    paddingVertical: 64,
    paddingHorizontal: 24,
    gap: 12,
  },
  emptyTitle: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 16,
    color: colors.text,
    textAlign: 'center',
    marginTop: 8,
  },
  emptyText: {
    fontFamily: 'Poppins-Regular',
    fontSize: 12,
    lineHeight: 21,
    color: colors.secondary,
    textAlign: 'center',
    maxWidth: 260,
  },
  record: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    padding: 20,
    marginBottom: 12,
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.soft,
    minHeight: 128,
  },
  recordTitle: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 20,
    lineHeight: 30,
    letterSpacing: -0.5,
    color: colors.text,
  },
  recordDescription: {
    fontFamily: 'Poppins-Regular',
    fontSize: 13,
    lineHeight: 21,
    color: colors.secondary,
    marginTop: 3,
  },
  recordMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 16,
    rowGap: 4,
    marginTop: 9,
  },
  recordTime: {
    fontFamily: 'Poppins-Regular',
    fontSize: 10,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
    color: colors.secondary,
  },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  pagination: {
    paddingTop: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  pageSummary: { alignItems: 'center', flex: 1 },
  pageNumber: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 12,
    lineHeight: 20,
    color: colors.text,
  },
  detailNavigation: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  onlineLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailTitle: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 38,
    lineHeight: 48,
    letterSpacing: -0.7,
    color: colors.text,
  },
  detailTime: {
    fontFamily: 'Poppins-Regular',
    fontSize: 12,
    lineHeight: 20,
    color: colors.secondary,
    marginTop: 4,
  },
  section: { marginTop: 32 },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  sectionTitle: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 24,
    lineHeight: 34,
    letterSpacing: -0.5,
    color: colors.text,
  },
  description: {
    fontFamily: 'Poppins-Regular',
    fontSize: 15,
    lineHeight: 26,
    color: colors.text,
    marginTop: 10,
  },
  photoCaption: {
    fontFamily: 'Poppins-Medium',
    fontSize: 12,
    lineHeight: 20,
    color: colors.secondary,
    padding: 12,
  },
  recordingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.muted,
  },
  playIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachmentName: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 12,
    lineHeight: 20,
    color: colors.text,
  },
  viewer: {
    marginTop: 14,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  viewerHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 14,
    paddingRight: 4,
  },
  media: { paddingHorizontal: 12, paddingBottom: 12 },
  photo: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 8,
    backgroundColor: colors.soft,
  },
  audioPlayer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.soft,
    borderRadius: 12,
    padding: 8,
  },
});
