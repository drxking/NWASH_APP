import FS from 'react-native-fs';
import { Analysis, parseAnalysis } from './analysis';
const path = (owner: string, id: string) =>
  `${FS.DocumentDirectoryPath}/analysis-v1/${encodeURIComponent(
    owner,
  )}/${encodeURIComponent(id)}.json`;
export async function readAnalysis(owner: string, id: string) {
  try {
    const data = JSON.parse(await FS.readFile(path(owner, id), 'utf8'));
    return data.owner === owner && data.id === id
      ? parseAnalysis(data.analysis)
      : null;
  } catch {
    return null;
  }
}
export async function cacheAnalysis(
  owner: string,
  id: string,
  analysis: Analysis | null,
) {
  const file = path(owner, id);
  await FS.mkdir(file.slice(0, file.lastIndexOf('/')), {
    NSURLIsExcludedFromBackupKey: true,
  });
  await FS.writeFile(file, JSON.stringify({ owner, id, analysis }), 'utf8');
}
