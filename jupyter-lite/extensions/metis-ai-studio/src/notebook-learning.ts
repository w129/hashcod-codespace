export const learningModes = ['Chat', 'Planner', 'Coder', 'Reviewer', 'Tester'] as const;
export type LearningMode = typeof learningModes[number];

export function notebookSkills(cellType: string | undefined, hasError: boolean, executed: boolean): string[] {
  const skills = ['jupyter mfa', 'notebook'];
  if (cellType === 'code') skills.push('codigo', 'celda de codigo');
  if (cellType === 'markdown') skills.push('markdown', 'documentacion');
  if (cellType === 'raw') skills.push('celda sin formato');
  if (executed) skills.push('ejecucion');
  if (hasError) skills.push('error de ejecucion', 'depuracion');
  return skills;
}

function isMode(value: string): value is LearningMode {
  return learningModes.some(mode => mode === value);
}

async function post(path: string, body: object, signal: AbortSignal): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) {
    const message = typeof data?.error === 'string' ? data.error : 'HTTP ' + response.status;
    if ([404, 409, 422].includes(response.status)) {
      throw new Error(message + ' Revisa que la cuenta tenga una minired publicada con las skills y modos de Metis.');
    }
    throw new Error(message);
  }
  return data;
}

export type Suggestion = { id: string; mode: LearningMode; roles: LearningMode[] };

export async function suggest(skills: string[], signal: AbortSignal): Promise<Suggestion> {
  const data = await post('/api/predecir-rol', { skills_usuario: skills }, signal);
  const role = data.rol_recomendado;
  const id = data.prediction_id;
  if (typeof role !== 'string' || !isMode(role) || typeof id !== 'string' || !id) {
    throw new Error('La minired activa no recomienda un modo de Metis. Usa Chat, Planner, Coder, Reviewer o Tester como roles.');
  }
  const roles: LearningMode[] = [role];
  if (Array.isArray(data.scores)) {
    for (const score of data.scores) {
      if (typeof score?.rol === 'string' && isMode(score.rol) && !roles.includes(score.rol)) roles.push(score.rol);
    }
  }
  return { id, mode: role, roles };
}

export async function teach(id: string, mode: LearningMode, signal: AbortSignal): Promise<void> {
  await post('/api/minired/feedback', { prediction_id: id, rol_correcto: mode }, signal);
}
