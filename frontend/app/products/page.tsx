'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiSend, listToCsv } from '../../lib/api';
import type { ProductProfile } from '../../lib/types';

const EMPTY = {
  name: '',
  description: '',
  targetCustomer: '',
  useCases: '',
  problemsSolved: '',
  keyBenefits: '',
  differentiators: '',
  features: '',
  caseStudies: '',
  valueProposition: '',
  preferredCta: '',
  brandVoice: '',
  emailTone: '',
};

export default function ProductsPage() {
  const [products, setProducts] = useState<ProductProfile[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (): Promise<void> => {
    try {
      const data = await apiGet<{ products: ProductProfile[] }>('/api/products');
      setProducts(data.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const update = (key: keyof typeof EMPTY, value: string): void => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        targetCustomer: form.targetCustomer.trim() || null,
        useCases: listToCsv(form.useCases.split(',')),
        problemsSolved: listToCsv(form.problemsSolved.split(',')),
        keyBenefits: listToCsv(form.keyBenefits.split(',')),
        differentiators: listToCsv(form.differentiators.split(',')),
        features: listToCsv(form.features.split(',')),
        caseStudies: listToCsv(form.caseStudies.split(',')),
        valueProposition: form.valueProposition.trim() || null,
        preferredCta: form.preferredCta.trim() || null,
        brandVoice: form.brandVoice.trim() || null,
        emailTone: form.emailTone.trim() || null,
      };
      if (editingId) {
        await apiSend('/api/products/' + editingId, 'PATCH', payload);
      } else {
        await apiSend('/api/products', 'POST', payload);
      }
      setForm(EMPTY);
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (product: ProductProfile): void => {
    setEditingId(product.id);
    setForm({
      name: product.name,
      description: product.description ?? '',
      targetCustomer: product.targetCustomer ?? '',
      useCases: product.useCases.join(', '),
      problemsSolved: product.problemsSolved.join(', '),
      keyBenefits: product.keyBenefits.join(', '),
      differentiators: product.differentiators.join(', '),
      features: product.features.join(', '),
      caseStudies: product.caseStudies.join(', '),
      valueProposition: product.valueProposition ?? '',
      preferredCta: product.preferredCta ?? '',
      brandVoice: product.brandVoice ?? '',
      emailTone: product.emailTone ?? '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const remove = async (id: string): Promise<void> => {
    setBusy(true);
    try {
      await apiSend('/api/products/' + id, 'DELETE');
      if (editingId === id) {
        setEditingId(null);
        setForm(EMPTY);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof typeof EMPTY, label: string, placeholder: string): React.ReactNode => (
    <div className={key === 'description' || key === 'valueProposition' ? 'md:col-span-2' : ''}>
      <label className="label">{label}</label>
      <textarea
        className="input h-20"
        placeholder={placeholder}
        value={form[key]}
        onChange={(event) => update(key, event.target.value)}
      />
    </div>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">Product and value proposition</h1>
        <p className="mt-1 text-sm text-ink-500">
          What you are selling. The research and outreach engines use this to judge relevance, so it has to be real - no invented case
          studies or capabilities.
        </p>
      </div>

      {error ? <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div> : null}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{editingId ? 'Edit product profile' : 'New product profile'}</h2>
        </div>
        <div className="grid gap-4 px-5 py-4 md:grid-cols-2">
          <div>
            <label className="label">Product name</label>
            <input className="input" placeholder="OpenGTM" value={form.name} onChange={(e) => update('name', e.target.value)} />
          </div>
          <div>
            <label className="label">Target customer</label>
            <input className="input" placeholder="B2B SaaS sales teams" value={form.targetCustomer} onChange={(e) => update('targetCustomer', e.target.value)} />
          </div>
          {field('description', 'Product description', 'What it does and for whom')}
          {field('useCases', 'Main use cases (comma separated)', 'lead sourcing, CRM hygiene')}
          {field('problemsSolved', 'Problems solved (comma separated)', 'inconsistent pipeline data')}
          {field('keyBenefits', 'Key benefits (comma separated)', 'faster list building, evidence on every field')}
          {field('differentiators', 'Differentiators (comma separated)', 'field level provenance')}
          {field('features', 'Features (comma separated)', 'waterfall enrichment, verification ladder')}
          {field('caseStudies', 'Case studies (comma separated, only if real)', 'Customer X reduced ...')}
          {field('valueProposition', 'Value proposition', 'One sentence on why it matters')}
          {field('preferredCta', 'Preferred call to action', 'Worth a 15 minute look?')}
          {field('brandVoice', 'Brand voice', 'direct, technical, no jargon')}
          {field('emailTone', 'Email tone', 'concise and professional')}
        </div>
        <div className="flex justify-end gap-2 border-t border-ink-100 px-5 py-3">
          {editingId ? (
            <button
              className="btn-secondary"
              onClick={() => {
                setEditingId(null);
                setForm(EMPTY);
              }}
            >
              Cancel
            </button>
          ) : null}
          <button className="btn-primary" onClick={submit} disabled={busy || form.name.trim() === ''}>
            {busy ? 'Saving...' : editingId ? 'Save changes' : 'Save product profile'}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h2 className="card-title">Saved product profiles</h2></div>
        {products.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-400">
            No product profile yet. Outreach drafts cannot be personalised without one.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Product</th><th>Target customer</th><th>Value proposition</th><th>CTA</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.id}>
                    <td className="text-xs font-medium text-ink-900">{product.name}</td>
                    <td className="text-xs text-ink-600">{product.targetCustomer ?? '-'}</td>
                    <td className="text-xs text-ink-600">{product.valueProposition ?? '-'}</td>
                    <td className="text-xs text-ink-600">{product.preferredCta ?? '-'}</td>
                    <td>
                      <div className="flex gap-2">
                        <button className="btn-secondary" onClick={() => startEdit(product)}>Edit</button>
                        <button className="btn-danger" onClick={() => remove(product.id)} disabled={busy}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
