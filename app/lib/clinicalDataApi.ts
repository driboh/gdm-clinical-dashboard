import type { AppData, Visit, Patient, Medication } from "./data";

export type VisitWrite = {
  visit: Visit;
  patient: Patient;
  previousPatient: Patient;
  medications: Medication[];
  previousMedications: Medication[];
};

export class ClinicalRequestError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("Clinical database request failed.");
    this.status = status;
  }
}

type ServerState = { state: AppData | null; drafts: Record<string, unknown>; updatedAt: string | null };
async function request<T>(options?: RequestInit): Promise<T> {
  const response = await fetch("/api/clinical-data", {
    signal: AbortSignal.timeout(options?.method === "PUT" ? 25000 : 12000),
    ...options,
    headers: { "content-type": "application/json", ...(options?.headers || {}) },
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({ error: "Invalid server response" }));
  if (!response.ok) throw new ClinicalRequestError(response.status);
  if (!payload || (options?.method ? payload.ok !== true : !("state" in payload))) {
    throw new Error("Invalid server response");
  }
  return payload as T;
}

export const clinicalDataApi = {
  finalize: async (write: VisitWrite, checkOnly = false) => {
    const result = await request<{ok: true; persisted: boolean; visit?: Visit}>({
      method: "POST",
      signal: AbortSignal.timeout(checkOnly ? 6000 : 15000),
      body: JSON.stringify({ write, checkOnly }),
    });
    if (result.persisted === false && checkOnly) return null;
    if (result.persisted !== true || result.visit?.id !== write.visit.id ||
        result.visit.version !== write.visit.version || result.visit.finalizedAt !== write.visit.finalizedAt) {
      throw new Error("Unconfirmed visit");
    }
    return result.visit;
  },
  load: () => request<ServerState>(),
  save: (state: AppData) => request<{ ok: true; persisted: true }>({
    method: "PUT",
    body: JSON.stringify({
      state: {
        ...state,
        // These records have dedicated server tables. Never persist plaintext
        // portal tokens or duplicate authoritative portal/audit data here.
        portalAccess: [],
        patientSubmissions: [],
        auditEvents: [],
        readings: state.readings.filter((row) => row.source !== "Patient Portal"),
      },
    }),
  }),
  saveDraft: (patientId: string, draft: unknown) => request<{ ok: true }>({ method: "PATCH", body: JSON.stringify({ action: "save-draft", patientId, draft }) }),
  deleteDraft: (patientId: string) => request<{ ok: true }>({ method: "PATCH", body: JSON.stringify({ action: "delete-draft", patientId }) }),
};
