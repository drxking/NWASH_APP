import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Text, AppState, AppStateStatus } from 'react-native';
import { AnalysisContent } from '../src/issues/AnalysisPanel';
import AnalysisPanel from '../src/issues/AnalysisPanel';
import { parseAnalysis } from '../src/issues/analysis';
import { startAnalysisPolling } from '../src/issues/analysisPolling';
import { cacheAnalysis, readAnalysis } from '../src/issues/analysisCache';
import { getServerIssue } from '../src/api/serverIssues';
import { accountIsActive, onAccountChange } from '../src/api/tokens';

jest.mock('react-native-fs', () => {
  const files: Record<string, string> = {};
  return {
    DocumentDirectoryPath: '/docs',
    mkdir: jest.fn(),
    writeFile: jest.fn(async (path: string, value: string) => {
      files[path] = value;
    }),
    readFile: jest.fn(async (path: string) => files[path]),
  };
});
jest.mock('../src/api/serverIssues', () => ({ getServerIssue: jest.fn() }));
jest.mock('../src/issues/autoUpload', () => ({
  serverReachable: jest.fn(async () => true),
}));
jest.mock('../src/api/tokens', () => ({
  accountIsActive: jest.fn(() => true),
  onAccountChange: jest.fn(() => () => {}),
}));
const analysis = (status = 'processing', result: object | null = null) =>
  parseAnalysis({ status, result })!;
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.mocked(accountIsActive).mockReturnValue(true);
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

test('missing and intermediate results remain null and malformed conditions become unknown', () => {
  expect(parseAnalysis(null)).toBeNull();
  expect(parseAnalysis({ status: 'invalid' })).toBeNull();
  expect(analysis().result).toBeNull();
  expect(
    analysis('processing', {
      photos: [{ attachmentId: 'p', tapCondition: { status: 'invalid' } }],
    }).result?.photos[0].tapCondition.status,
  ).toBe('unknown');
});

test('renders separate summaries, ID matched evidence, original transcript language, and partial errors', async () => {
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => {
    tree = Renderer.create(
      <AnalysisContent
        analysis={analysis('partial', {
          descriptionSummary: 'Description only',
          audioSummary: 'Audio only',
          overallSummary: 'Combined report',
          photos: [
            {
              attachmentId: 'second',
              tapCondition: {
                status: 'poor',
                observations: ['Second tap broken'],
              },
              sanitaryCondition: {
                status: 'needs_attention',
                observations: ['Second drain dirty'],
              },
            },
            {
              attachmentId: 'unrelated',
              tapCondition: { status: 'good', observations: ['Wrong photo'] },
            },
          ],
          transcripts: [
            { attachmentId: 'voice', text: 'पानी चुहिन्छ' },
            { attachmentId: 'other', text: 'Wrong transcript' },
          ],
          errors: [{ attachmentId: 'second', code: 'vision_failed' }],
          recommendations: ['Repair tap'],
          limitations: ['Visual inspection only'],
          waterSafety: 'Requires testing',
        })}
        attachments={[
          { id: 'first', kind: 'photo' },
          { id: 'second', kind: 'photo' },
          { id: 'voice', kind: 'audio' },
        ]}
      />,
    );
  });
  const text = tree.root
    .findAllByType(Text)
    .map(n => n.props.children)
    .flat()
    .join('\n');
  expect(text).toContain('Description Summary\nDescription only');
  expect(text).toContain('Audio Summary\nAudio only');
  expect(text).toContain('Combined Summary\nCombined report');
  expect(text).toContain('Unknown');
  expect(text).toContain('Second tap broken');
  expect(text).toContain('Sanitary condition');
  expect(text).toContain('पानी चुहिन्छ');
  expect(text).toContain('This photo could not be assessed.');
  expect(text).not.toContain('Wrong photo');
  expect(text).not.toContain('Wrong transcript');
  await act(async () => tree.unmount());
});

test.each(['completed', 'partial', 'failed'])(
  'polls pending → processing → %s then stops',
  async status => {
    const update = jest.fn();
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(analysis('pending'))
      .mockResolvedValueOnce(analysis())
      .mockResolvedValue(analysis(status));
    const stop = startAnalysisPolling({
      fetch,
      reachable: async () => true,
      update,
      error: jest.fn(),
      ended: jest.fn(),
    });
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(5000);
    await jest.advanceTimersByTimeAsync(5000);
    await jest.advanceTimersByTimeAsync(60000);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(update.mock.calls.map(c => c[0].status)).toEqual([
      'pending',
      'processing',
      status,
    ]);
    stop();
  },
);

test('serial polling cancels in-flight results and never marks a network error failed', async () => {
  let resolve!: (value: any) => void;
  const fetch = jest.fn(
    () =>
      new Promise<any>(done => {
        resolve = done;
      }),
  );
  const update = jest.fn();
  const stop = startAnalysisPolling({
    fetch,
    reachable: async () => true,
    update,
    error: jest.fn(),
    ended: jest.fn(),
  });
  await flush();
  await jest.advanceTimersByTimeAsync(60000);
  expect(fetch).toHaveBeenCalledTimes(1);
  stop();
  resolve(analysis('completed'));
  await flush();
  expect(update).not.toHaveBeenCalled();
  const error = jest.fn();
  const cancel = startAnalysisPolling({
    fetch: jest.fn().mockRejectedValue(new Error('offline')),
    reachable: async () => true,
    update,
    error,
    ended: jest.fn(),
  });
  await flush();
  expect(error).toHaveBeenCalledTimes(1);
  expect(update).not.toHaveBeenCalled();
  cancel();
});

test('backs off to thirty seconds, pauses issue reads offline, and bounds sessions', async () => {
  const fetch = jest.fn(async () => analysis());
  const ended = jest.fn();
  const reachable = jest.fn(async () => true);
  const stop = startAnalysisPolling({
    fetch,
    reachable,
    update: jest.fn(),
    error: jest.fn(),
    ended,
    maxDuration: 140000,
  });
  await flush();
  await jest.advanceTimersByTimeAsync(105000);
  const count = fetch.mock.calls.length;
  await jest.advanceTimersByTimeAsync(29999);
  expect(fetch).toHaveBeenCalledTimes(count);
  reachable.mockResolvedValue(false);
  await jest.advanceTimersByTimeAsync(1);
  expect(fetch).toHaveBeenCalledTimes(count);
  await jest.advanceTimersByTimeAsync(5000);
  expect(ended).toHaveBeenCalledTimes(1);
  stop();
});

test('cache reads are scoped to both account and server issue UUID', async () => {
  await cacheAnalysis(
    'alice',
    'server-id',
    analysis('completed', { overallSummary: 'Private' }),
  );
  expect(
    (await readAnalysis('alice', 'server-id'))?.result?.overallSummary,
  ).toBe('Private');
  expect(await readAnalysis('bob', 'server-id')).toBeNull();
  expect(await readAnalysis('alice', 'client-id')).toBeNull();
});

test('screen backgrounding, logout, and unmount cancel requests and reject late results', async () => {
  let listener!: (value: AppStateStatus) => void;
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, callback) => {
      listener = callback;
      return { remove: jest.fn() };
    });
  let resolve!: (value: any) => void;
  jest.mocked(getServerIssue).mockImplementation(
    () =>
      new Promise(done => {
        resolve = done;
      }),
  );
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => {
    tree = Renderer.create(
      <AnalysisPanel
        session={{ accessToken: 'token', user: { id: 'alice' } }}
        issueId="server"
        attachments={[]}
      />,
    );
    await flush();
  });
  const signal = jest.mocked(getServerIssue).mock.calls[0][2]!;
  await act(async () => {
    listener('background');
    resolve({
      analysis: analysis('completed', {
        overallSummary: 'Late private result',
      }),
    });
    await flush();
  });
  expect(signal.aborted).toBe(true);
  expect(JSON.stringify(tree.toJSON())).not.toContain('Late private result');
  await act(async () => {
    listener('active');
    await flush();
  });
  await act(async () => {
    jest.mocked(accountIsActive).mockReturnValue(false);
    jest.mocked(onAccountChange).mock.calls[0][0]();
  });
  expect(jest.mocked(getServerIssue).mock.calls[1][2]!.aborted).toBe(true);
  await act(async () => {
    tree.unmount();
  });
  jest.restoreAllMocks();
});
