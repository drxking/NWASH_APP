export type Condition = {
  status:
    | 'excellent'
    | 'good'
    | 'needs_attention'
    | 'poor'
    | 'critical'
    | 'unknown';
  observations: string[];
};
export type AnalysisResult = {
  descriptionSummary: string | null;
  audioSummary: string | null;
  overallSummary: string;
  photos: {
    attachmentId: string;
    tapVisible: boolean | null;
    tapCondition: Condition;
    sanitaryCondition: Condition;
    limitations: string[];
  }[];
  transcripts: { attachmentId: string; text: string }[];
  recommendations: string[];
  limitations: string[];
  errors: { attachmentId: string; code: string }[];
  waterSafety: string;
};
export type Analysis = {
  status: 'pending' | 'processing' | 'completed' | 'partial' | 'failed';
  error: string | null;
  analyzedAt: string | null;
  result: AnalysisResult | null;
};
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];
const text = (value: unknown) => (typeof value === 'string' ? value : null);
const condition = (value: any): Condition => ({
  status: [
    'excellent',
    'good',
    'needs_attention',
    'poor',
    'critical',
    'unknown',
  ].includes(value?.status)
    ? value.status
    : 'unknown',
  observations: strings(value?.observations),
});
// Older records and incomplete worker results remain readable. Missing findings
// are unknown; no summary or successful condition is inferred on the phone.
export function parseAnalysis(value: any): Analysis | null {
  if (
    !value ||
    !['pending', 'processing', 'completed', 'partial', 'failed'].includes(
      value.status,
    )
  )
    return null;
  const r = value.result;
  return {
    status: value.status,
    error: text(value.error),
    analyzedAt: text(value.analyzedAt),
    result:
      r && typeof r === 'object' && !Array.isArray(r)
        ? {
            descriptionSummary: text(r.descriptionSummary),
            audioSummary: text(r.audioSummary),
            overallSummary: text(r.overallSummary) || '',
            photos: (Array.isArray(r.photos) ? r.photos : [])
              .filter((p: any) => typeof p?.attachmentId === 'string')
              .map((p: any) => ({
                attachmentId: p.attachmentId,
                tapVisible:
                  typeof p.tapVisible === 'boolean' ? p.tapVisible : null,
                tapCondition: condition(p.tapCondition),
                sanitaryCondition: condition(p.sanitaryCondition),
                limitations: strings(p.limitations),
              })),
            transcripts: (Array.isArray(r.transcripts)
              ? r.transcripts
              : []
            ).filter(
              (t: any) =>
                typeof t?.attachmentId === 'string' &&
                typeof t.text === 'string',
            ),
            recommendations: strings(r.recommendations),
            limitations: strings(r.limitations),
            errors: (Array.isArray(r.errors) ? r.errors : []).filter(
              (e: any) =>
                typeof e?.attachmentId === 'string' &&
                typeof e.code === 'string',
            ),
            waterSafety: text(r.waterSafety) || '',
          }
        : null,
  };
}
export const analysisFinished = (analysis: Analysis | null | undefined) =>
  !!analysis && ['completed', 'partial', 'failed'].includes(analysis.status);
export function processingError(code: string) {
  if (/size|large|limit/i.test(code))
    return 'This attachment exceeds the processing limit.';
  if (/transcri|audio/i.test(code))
    return 'This voice note could not be transcribed.';
  if (/image|photo|vision/i.test(code))
    return 'This photo could not be assessed.';
  return 'Some evidence could not be processed. The original evidence is preserved.';
}
