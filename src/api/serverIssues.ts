import {
  API_BASE_URL,
  ApiError,
  Session,
  requireSecureApi,
  retryAfter,
} from './auth';
import { authenticatedFetch, validSession } from './tokens';
import { Analysis, parseAnalysis } from '../issues/analysis';
import { CaptureLocation } from '../issues/model';

export type ServerAttachment = {
  id: string;
  clientAttachmentId: string;
  kind: 'photo' | 'audio';
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  durationMs?: number | null;
};
export type ServerIssue = {
  id: string;
  analysis?: Analysis | null;
  clientIssueId: string;
  clientCreatedAt: string;
  clientUpdatedAt: string;
  receivedAt: string;
  description: string;
  locationStatus: 'none' | 'pending' | 'captured' | 'unavailable';
  location?: CaptureLocation | null;
  attachments: ServerAttachment[];
};
export type ServerIssuePage = {
  issues: ServerIssue[];
  nextCursor: string | null;
};

const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const timestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

function parseIssue(value: any): ServerIssue {
  if (
    !value ||
    !identifier(value.id) ||
    !identifier(value.clientIssueId) ||
    !timestamp(value.clientCreatedAt) ||
    !timestamp(value.clientUpdatedAt) ||
    !timestamp(value.receivedAt) ||
    typeof value.description !== 'string' ||
    value.description.length > 10000 ||
    !['none', 'pending', 'captured', 'unavailable'].includes(
      value.locationStatus,
    ) ||
    !Array.isArray(value.attachments) ||
    value.attachments.length > 30 ||
    !value.attachments.every(
      (item: any) =>
        item &&
        identifier(item.id) &&
        identifier(item.clientAttachmentId) &&
        ['photo', 'audio'].includes(item.kind) &&
        typeof item.mimeType === 'string' &&
        Number.isSafeInteger(item.sizeBytes) &&
        item.sizeBytes > 0 &&
        timestamp(item.createdAt) &&
        (item.durationMs == null ||
          (Number.isFinite(item.durationMs) && item.durationMs >= 0)),
    ) ||
    new Set(value.attachments.map((item: ServerAttachment) => item.id)).size !==
      value.attachments.length
  )
    throw new ApiError(
      'The server returned an invalid record. Please try again.',
    );
  if (value.locationStatus === 'captured') {
    const location = value.location;
    if (
      !location ||
      !Number.isFinite(location.latitude) ||
      Math.abs(location.latitude) > 90 ||
      !Number.isFinite(location.longitude) ||
      Math.abs(location.longitude) > 180 ||
      !Number.isFinite(location.accuracy) ||
      location.accuracy < 0 ||
      !Number.isFinite(location.timestamp)
    )
      throw new ApiError('The server returned an invalid record location.');
  }
  return value.analysis === undefined
    ? value
    : { ...value, analysis: parseAnalysis(value.analysis) };
}

async function read(session: Session, path: string, signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 15000);
  try {
    const response = await authenticatedFetch(session, path, {
      method: 'GET',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-store' },
      signal: controller.signal,
    });
    if (!response.ok) {
      const messages: Record<number, string> = {
        401: 'Please sign in again to view server records.',
        403: 'Server access is unavailable for this device. Contact support.',
        404: 'Server records are unavailable. The record or service could not be found.',
        429: 'Too many requests. Wait before trying again.',
      };
      throw new ApiError(
        messages[response.status] ||
          'Could not load server records. Please try again.',
        response.status,
        response.status === 429
          ? retryAfter(response.headers.get('Retry-After'))
          : undefined,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new ApiError(
        'The server returned an invalid response. Please try again.',
      );
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      controller.signal.aborted
        ? 'The request timed out. Please try again.'
        : 'Cannot reach the server. Connect to the internet or use On this phone for local records.',
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function listServerIssues(
  session: Session,
  cursor: string | null = null,
  signal?: AbortSignal,
): Promise<ServerIssuePage> {
  const data = await read(
    session,
    `/issues?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    signal,
  );
  if (
    !data ||
    !Array.isArray(data.issues) ||
    data.issues.length > 20 ||
    (data.nextCursor !== null &&
      (typeof data.nextCursor !== 'string' ||
        !data.nextCursor ||
        data.nextCursor.length > 4096)) ||
    (cursor !== null && data.nextCursor === cursor)
  )
    throw new ApiError('The server returned an invalid records page.');
  const issues = data.issues.map(parseIssue);
  if (
    new Set(issues.map((item: ServerIssue) => item.id)).size !== issues.length
  )
    throw new ApiError('The server returned duplicate records.');
  return { issues, nextCursor: data.nextCursor };
}

export async function getServerIssue(
  session: Session,
  id: string,
  signal?: AbortSignal,
): Promise<ServerIssue> {
  if (!identifier(id)) throw new ApiError('Invalid server record.');
  const data = await read(session, `/issues/${id}`, signal);
  const issue = parseIssue(data?.issue);
  if (issue.id !== id)
    throw new ApiError('The server returned a different record.');
  return issue;
}

// Native players/images stream on demand. No issue manifests or media are copied
// into the local workspace. Construct the path here so server-provided URLs can
// never send a bearer token to another host.
export async function serverMediaSource(
  session: Session,
  issueId: string,
  attachmentId: string,
) {
  requireSecureApi();
  if (!identifier(issueId) || !identifier(attachmentId))
    throw new ApiError('Invalid server attachment.');
  const live = await validSession(session);
  return {
    uri: `${API_BASE_URL}/issues/${issueId}/attachments/${attachmentId}/content`,
    headers: {
      Authorization: `Bearer ${live.accessToken}`,
      'Cache-Control': 'no-store',
    },
  };
}
