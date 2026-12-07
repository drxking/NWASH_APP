import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Image, Text } from 'react-native';
import Sound from 'react-native-nitro-sound';
import ServerRecords from '../src/issues/ServerRecords';
import {
  getServerIssue,
  listServerIssues,
  serverMediaSource,
  ServerIssue,
} from '../src/api/serverIssues';
import { ApiError } from '../src/api/auth';
import { copyMedia, saveIssue } from '../src/issues/storage';

jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/docs',
  readFile: jest.fn(async () => {
    throw new Error('missing');
  }),
  mkdir: jest.fn(),
  writeFile: jest.fn(),
}));
jest.mock('../src/api/serverIssues', () => ({
  listServerIssues: jest.fn(),
  getServerIssue: jest.fn(),
  serverMediaSource: jest.fn(),
}));
jest.mock('../src/issues/storage', () => ({
  saveIssue: jest.fn(),
  copyMedia: jest.fn(),
}));
jest.mock('lucide-react-native', () =>
  Object.fromEntries(
    [
      'ArrowLeft',
      'Camera',
      'ChevronLeft',
      'ChevronRight',
      'Cloud',
      'FileText',
      'MapPin',
      'Mic',
      'Play',
      'RefreshCw',
      'Square',
      'X',
    ].map(name => [name, () => null]),
  ),
);
jest.mock('react-native-nitro-sound', () => ({
  startPlayer: jest.fn(async () => ''),
  stopPlayer: jest.fn(async () => ''),
  addPlaybackEndListener: jest.fn(),
  removePlaybackEndListener: jest.fn(),
}));
const session = { accessToken: 'token', user: { id: 'owner' } };
const first: ServerIssue = {
  id: 'first',
  clientIssueId: 'phone-first',
  clientCreatedAt: '2026-11-25T10:00:00Z',
  clientUpdatedAt: '2026-11-25T10:00:00Z',
  receivedAt: '2026-11-25T11:00:00Z',
  description: 'First server record',
  locationStatus: 'none',
  attachments: [
    {
      id: 'photo',
      clientAttachmentId: 'phone-photo',
      kind: 'photo',
      mimeType: 'image/jpeg',
      sizeBytes: 100,
      createdAt: '2026-11-25T10:00:00Z',
    },
    {
      id: 'audio',
      clientAttachmentId: 'phone-audio',
      kind: 'audio',
      mimeType: 'audio/mp4',
      sizeBytes: 100,
      createdAt: '2026-11-25T10:00:00Z',
    },
  ],
};
const second = { ...first, id: 'second', description: 'Second server record' };
let tree: Renderer.ReactTestRenderer;
const onAuthenticate = jest.fn();
const button = (label: string) =>
  tree.root.findAll(
    node =>
      node.props.accessibilityLabel === label &&
      typeof node.props.onPress === 'function',
  )[0];
const press = async (label: string) => {
  await act(async () => button(label).props.onPress());
};
const content = () =>
  tree.root
    .findAllByType(Text)
    .flatMap(node => [node.props.children].flat(Infinity))
    .filter(value => typeof value === 'string' || typeof value === 'number')
    .join(' ');
beforeEach(async () => {
  jest.clearAllMocks();
  jest.mocked(listServerIssues).mockReset();
  jest
    .mocked(listServerIssues)
    .mockResolvedValue({ issues: [first], nextCursor: 'page-two' });
  jest.mocked(getServerIssue).mockResolvedValue(first);
  jest.mocked(serverMediaSource).mockResolvedValue({
    uri: 'https://api.example/photo',
    headers: { Authorization: 'Bearer fresh', 'Cache-Control': 'no-store' },
  });
  await act(async () => {
    tree = Renderer.create(
      <ServerRecords session={session} onAuthenticate={onAuthenticate} />,
    );
  });
});
afterEach(async () => {
  await act(async () => tree.unmount());
});

test('loads one page only, replaces it on Next, and fetches Previous on demand', async () => {
  expect(listServerIssues).toHaveBeenCalledTimes(1);
  expect(serverMediaSource).not.toHaveBeenCalled();
  jest
    .mocked(listServerIssues)
    .mockResolvedValueOnce({ issues: [second], nextCursor: null });
  await press('Next page');
  expect(listServerIssues).toHaveBeenLastCalledWith(
    session,
    'page-two',
    expect.anything(),
  );
  expect(content()).toContain('Second server record');
  expect(content()).not.toContain('First server record');
  expect(button('Next page').props.disabled).toBe(true);
  await press('Previous page');
  expect(listServerIssues).toHaveBeenLastCalledWith(
    session,
    null,
    expect.anything(),
  );
  expect(content()).toContain('First server record');
  expect(saveIssue).not.toHaveBeenCalled();
  expect(copyMedia).not.toHaveBeenCalled();
});

test('a failed page keeps the current page and retries the failed navigation', async () => {
  jest
    .mocked(listServerIssues)
    .mockRejectedValueOnce(new Error('Connect to the internet.'));
  await press('Next page');
  expect(content()).toContain('First server record');
  expect(content()).toContain('Connect to the internet.');
  jest
    .mocked(listServerIssues)
    .mockResolvedValueOnce({ issues: [second], nextCursor: null });
  await press('Retry server records');
  expect(listServerIssues).toHaveBeenLastCalledWith(
    session,
    'page-two',
    expect.anything(),
  );
  expect(content()).toContain('Second server record');
});

test('details show images, recordings and original description after AI details', async () => {
  expect(getServerIssue).not.toHaveBeenCalled();
  expect(serverMediaSource).not.toHaveBeenCalled();
  await press('View record');
  expect(getServerIssue).toHaveBeenCalledWith(
    session,
    first.id,
    expect.anything(),
  );
  const text = content();
  expect(text).toContain('Record details');
  expect(text).toContain('Tap condition');
  expect(text).toContain('Sanitary condition');
  expect(text.indexOf('Audio summary')).toBeLessThan(text.indexOf('Images'));
  expect(text.indexOf('Images')).toBeLessThan(text.indexOf('Recordings'));
  expect(text.indexOf('Recordings')).toBeLessThan(
    text.indexOf('First server record'),
  );
  expect(serverMediaSource).toHaveBeenCalledTimes(1);
  expect(serverMediaSource).toHaveBeenCalledWith(session, first.id, 'photo');
  expect(tree.root.findByType(Image).props.source).toMatchObject({
    headers: { Authorization: 'Bearer fresh' },
    cache: 'reload',
  });
  expect(Sound.startPlayer).not.toHaveBeenCalled();
  await press('Play server recording 1');
  expect(serverMediaSource).toHaveBeenCalledWith(session, first.id, 'audio');
  expect(Sound.startPlayer).toHaveBeenCalledWith(
    'https://api.example/photo',
    expect.objectContaining({ Authorization: 'Bearer fresh' }),
  );
  await press('Close attachment');
  expect(Sound.stopPlayer).toHaveBeenCalled();
  await press('Back to server records');
  expect(content()).toContain('First server record');
  expect(saveIssue).not.toHaveBeenCalled();
  expect(copyMedia).not.toHaveBeenCalled();
});

test('unauthorized requests offer signin while local navigation stays outside the request', async () => {
  jest
    .mocked(listServerIssues)
    .mockRejectedValueOnce(new ApiError('Sign in again.', 401));
  await press('Refresh server records');
  await press('Sign in to view server records');
  expect(onAuthenticate).toHaveBeenCalledTimes(1);
});

test('rate limits disable retry and pagination until the deadline', async () => {
  jest.useFakeTimers();
  try {
    jest
      .mocked(listServerIssues)
      .mockRejectedValueOnce(
        new ApiError('Wait before trying again.', 429, Date.now() + 2000),
      );
    await press('Next page');
    expect(button('Retry server records').props.disabled).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(button('Retry server records').props.disabled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

test('leaving aborts in-flight pagination and does not persist late results', async () => {
  let signal!: AbortSignal;
  let finish!: (value: { issues: ServerIssue[]; nextCursor: null }) => void;
  jest
    .mocked(listServerIssues)
    .mockImplementationOnce(async (_session, _cursor, abort) => {
      signal = abort!;
      return new Promise(resolve => {
        finish = resolve;
      });
    });
  await press('Next page');
  await act(async () => tree.unmount());
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ issues: [second], nextCursor: null }));
  expect(saveIssue).not.toHaveBeenCalled();
});
