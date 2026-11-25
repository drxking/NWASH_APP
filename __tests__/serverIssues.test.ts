import { API_BASE_URL } from '../src/api/auth';
import { authenticatedFetch, validSession } from '../src/api/tokens';
import {
  getServerIssue,
  listServerIssues,
  serverMediaSource,
} from '../src/api/serverIssues';

jest.mock('../src/api/tokens', () => ({
  authenticatedFetch: jest.fn(),
  validSession: jest.fn(),
}));

const session = { accessToken: 'old-token', user: { id: 'owner' } };
const issue = {
  id: 'server-issue',
  clientIssueId: 'phone-issue',
  clientCreatedAt: '2026-11-25T10:00:00Z',
  clientUpdatedAt: '2026-11-25T10:00:00Z',
  receivedAt: '2026-11-25T11:00:00Z',
  description: 'Water leak',
  locationStatus: 'none',
  attachments: [],
};
const respond = (data: object) =>
  jest.mocked(authenticatedFetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => data,
  } as Response);
beforeEach(() => jest.resetAllMocks());

test('requests exactly one bounded page and encodes the opaque cursor', async () => {
  respond({ issues: [issue], nextCursor: 'next' });
  const controller = new AbortController();
  expect(
    await listServerIssues(session, 'opaque+/=', controller.signal),
  ).toEqual({ issues: [issue], nextCursor: 'next' });
  expect(authenticatedFetch).toHaveBeenCalledTimes(1);
  expect(authenticatedFetch).toHaveBeenCalledWith(
    session,
    '/issues?limit=20&cursor=opaque%2B%2F%3D',
    expect.objectContaining({
      method: 'GET',
      signal: expect.anything(),
      headers: expect.objectContaining({ 'Cache-Control': 'no-store' }),
    }),
  );
});

test('rejects malformed pagination, duplicates, oversized pages and invalid record metadata', async () => {
  for (const data of [
    { issues: [issue] },
    { issues: [issue], nextCursor: 'same' },
    { issues: [issue, issue], nextCursor: null },
    { issues: Array(21).fill(issue), nextCursor: null },
    { issues: [{ ...issue, clientCreatedAt: 'bad date' }], nextCursor: null },
    {
      issues: [
        { ...issue, locationStatus: 'captured', location: { latitude: 200 } },
      ],
      nextCursor: null,
    },
  ]) {
    respond(data);
    await expect(listServerIssues(session, 'same')).rejects.toThrow();
  }
});

test('detail verifies the returned record ID', async () => {
  respond({ issue });
  await expect(getServerIssue(session, issue.id)).resolves.toEqual(issue);
  await expect(getServerIssue(session, 'other-issue')).rejects.toThrow(
    'different record',
  );
});

test('maps network, authorization and cooldown errors without trusting server text', async () => {
  jest
    .mocked(authenticatedFetch)
    .mockRejectedValue(new TypeError('network failed'));
  await expect(listServerIssues(session)).rejects.toThrow(
    'Connect to the internet',
  );
  jest
    .mocked(authenticatedFetch)
    .mockResolvedValue({ ok: false, status: 401 } as Response);
  await expect(listServerIssues(session)).rejects.toMatchObject({
    status: 401,
  });
  jest
    .mocked(authenticatedFetch)
    .mockResolvedValue({
      ok: false,
      status: 429,
      headers: { get: () => '60' },
    } as unknown as Response);
  await expect(listServerIssues(session)).rejects.toMatchObject({
    status: 429,
    retryAt: expect.any(Number),
  });
});

test('unmount cancellation aborts the fetch and a stalled request times out', async () => {
  jest.useFakeTimers();
  try {
    let signal!: AbortSignal;
    jest
      .mocked(authenticatedFetch)
      .mockImplementation(async (_session, _path, init) => {
        signal = init!.signal as AbortSignal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
      });
    const controller = new AbortController();
    const cancelled = listServerIssues(session, null, controller.signal);
    controller.abort();
    expect(signal.aborted).toBe(true);
    await expect(cancelled).rejects.toThrow();
    const stalled = listServerIssues(session);
    jest.advanceTimersByTime(15000);
    await expect(stalled).rejects.toThrow('timed out');
  } finally {
    jest.useRealTimers();
  }
});

test('media uses the current bearer token and a constructed same-server URL', async () => {
  jest
    .mocked(validSession)
    .mockResolvedValue({ ...session, accessToken: 'fresh-token' });
  expect(await serverMediaSource(session, issue.id, 'photo-1')).toEqual({
    uri: `${API_BASE_URL}/issues/server-issue/attachments/photo-1/content`,
    headers: {
      Authorization: 'Bearer fresh-token',
      'Cache-Control': 'no-store',
    },
  });
  await expect(
    serverMediaSource(session, 'https://external.example', 'photo-1'),
  ).rejects.toThrow('Invalid server attachment');
  expect(authenticatedFetch).not.toHaveBeenCalled();
});
