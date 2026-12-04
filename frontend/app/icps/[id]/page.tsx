'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiGet, apiSend } from '../../../lib/api';
import type { IcpProfile } from '../../../lib/types';
import { EMPTY_FORM, IcpFormFields, formFromIcp, payloadFromForm, type IcpFormState } from '../../../components/IcpForm';

export default function IcpDetailPage() {
  const params = useParams<{ id: string }>();
  const icpId = String(params?.id ?? '');
  const router = useRouter();
  const [icp, setIcp] = useState<IcpProfile | null>(null);
  const [form, setForm] = useState<IcpFormState>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = async (): Promise<void> => {
    try {
      const data = await apiGet<{ icp: IcpProfile }>('/api/icps/' + icpId);
      setIcp(data.icp);
      setForm(formFromIcp(data.icp));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [icpId]);

  const update = (key: keyof IcpFormState, value: string | string[]): void => {
    setForm((current) => ({ ...current, [key]: value }) as IcpFormState);
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const data = await apiSend<{ icp: IcpProfile }>('/api/icps/' + icpId, 'PATCH', payloadFromForm(form));
      setIcp(data.icp);
      setForm(formFromIcp(data.icp));
      setMessage('Saved. The profile now reads "' + data.icp.name + '".');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await apiSend('/api/icps/' + icpId, 'DELETE');
      router.push('/icps');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  if (loading) {
    return <p className="px-6 py-6 text-sm text-ink-400">Loading the profile...</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <Link href="/icps" className="text-xs text-ink-500 underline hover:text-ink-800">Back to the profiles</Link>
          <h1 className="mt-1 text-xl font-semibold text-ink-900">Edit the profile</h1>
          <p className="mt-1 text-sm text-ink-500">
            {icp ? 'Changes are written to this profile, not to a new one.' : 'The profile could not be loaded.'}
          </p>
        </div>
        <button className="btn-danger" onClick={remove} disabled={busy}>Delete profile</button>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}
      {message ? <div className="rounded-md border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{message}</div> : null}

      <div className="card">
        <div className="card-header"><h2 className="card-title">{icp?.name ?? 'Profile'}</h2></div>
        <div className="space-y-6 px-5 py-4">
          <IcpFormFields form={form} onChange={update} />

          <div className="flex justify-end gap-2">
            <Link href="/icps" className="btn-secondary">Cancel</Link>
            <button className="btn-primary" onClick={save} disabled={busy || form.name.trim() === ''}>
              {busy ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
