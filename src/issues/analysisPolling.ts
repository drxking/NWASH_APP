/* eslint no-void: ["error", { "allowAsStatement": true }] */
import { Analysis, analysisFinished } from './analysis';

// One serial loop per visible record. Cancellation also rejects late responses.
export function startAnalysisPolling(options: {
  fetch: (signal: AbortSignal) => Promise<Analysis | null>;
  reachable: (signal: AbortSignal) => Promise<boolean>;
  update: (analysis: Analysis | null) => void;
  error: (error: unknown) => void;
  ended: () => void;
  maxDuration?: number;
}) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let retryAt = 0;
  const end = () => {
    controller.abort();
    clearTimeout(timer);
    clearTimeout(deadline);
  };
  const deadline = setTimeout(() => {
    end();
    options.ended();
  }, options.maxDuration ?? 5 * 60 * 1000);
  async function tick() {
    try {
      if (await options.reachable(controller.signal)) {
        if (controller.signal.aborted) return;
        const result = await options.fetch(controller.signal);
        if (controller.signal.aborted) return;
        options.update(result);
        if (!result || analysisFinished(result)) {
          end();
          return;
        }
      } else if (!controller.signal.aborted) {
        options.error(
          new Error(
            'Offline or server unavailable. Analysis refresh is paused.',
          ),
        );
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      options.error(error);
      retryAt = (error as { retryAt?: number }).retryAt || 0;
      if (
        (error as { status?: number }).status === 401 ||
        (error as { status?: number }).status === 403
      ) {
        end();
        return;
      }
    }
    if (!controller.signal.aborted) {
      timer = setTimeout(
        tick,
        Math.max(
          retryAt - Date.now(),
          Math.min(30000, 5000 * 2 ** Math.floor(attempt++ / 3)),
        ),
      );
    }
  }
  void tick();
  return end;
}
